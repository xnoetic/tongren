import * as THREE from 'three';
import type { AtlasData, MeasureGuide, Meridian, PathAnchor, SceneTheme, Side, Vec3 } from '../types.ts';

const ARROW_SPACING = 0.24;
const ARROW_SPEED = 0.05;
const TRAIL = 14;
const RULER_DRAW_MS = 300;

function toVec(p: Vec3) {
  return new THREE.Vector3(p[0], p[1], p[2]);
}

function cumulative(points: THREE.Vector3[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1]! + points[i]!.distanceTo(points[i - 1]!));
  return out;
}

export function sampleAt(points: THREE.Vector3[], lengths: number[], s: number, outPos: THREE.Vector3, outTan?: THREE.Vector3) {
  const total = lengths[lengths.length - 1]!;
  const clamped = Math.max(0, Math.min(total, s));
  let lo = 0;
  let hi = lengths.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (lengths[mid]! <= clamped) lo = mid;
    else hi = mid;
  }
  const span = lengths[hi]! - lengths[lo]! || 1;
  const t = (clamped - lengths[lo]!) / span;
  outPos.lerpVectors(points[lo]!, points[hi]!, t);
  if (outTan) outTan.subVectors(points[hi]!, points[lo]!).normalize();
}

interface ArrowPath {
  points: THREE.Vector3[];
  lengths: number[];
}

export interface TraceRequest {
  points: THREE.Vector3[];
  lengths: number[];
  from: number;
  to: number;
}

export class GuidesSystem {
  public readonly group = new THREE.Group();
  private reducedMotion: boolean;
  private visible = true;

  private arrowMesh: THREE.InstancedMesh;
  private arrowMaterial: THREE.MeshBasicMaterial;
  private arrowPaths: ArrowPath[] = [];
  private arrowCount = 0;
  private readonly maxArrows = 520;

  private traceHead: THREE.Mesh;
  private traceTrail: THREE.Points;
  private traceTrailPositions: Float32Array;
  private trace: (TraceRequest & { start: number; duration: number }) | null = null;
  private traceHistory: THREE.Vector3[] = [];

  private rulerGroup = new THREE.Group();
  private rulerLine: THREE.Line | null = null;
  private rulerMaterial: THREE.LineDashedMaterial;
  private rulerTickMaterial: THREE.LineBasicMaterial;
  private midlineMaterial: THREE.LineBasicMaterial;
  private rulerStart = 0;
  private rulerTotal = 0;
  public guide: MeasureGuide | null = null;

  private scratch = new THREE.Vector3();
  private scratchTan = new THREE.Vector3();
  private dummy = new THREE.Object3D();
  private cameraPosition = new THREE.Vector3(0, 0, 10);

  constructor(reducedMotion: boolean, initialTheme: SceneTheme = 'dark') {
    this.reducedMotion = reducedMotion;
    this.group.name = 'GuidesSystem';

    const shape = new THREE.Shape();
    shape.moveTo(0, 0.011);
    shape.lineTo(0.0085, -0.006);
    shape.lineTo(0.0042, -0.006);
    shape.lineTo(0, 0.0025);
    shape.lineTo(-0.0042, -0.006);
    shape.lineTo(-0.0085, -0.006);
    shape.closePath();
    const arrowGeometry = new THREE.ShapeGeometry(shape);
    arrowGeometry.rotateX(Math.PI / 2);

    this.arrowMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#050b16'),
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.arrowMesh = new THREE.InstancedMesh(arrowGeometry, this.arrowMaterial, this.maxArrows);
    this.arrowMesh.count = 0;
    this.arrowMesh.renderOrder = 23;
    this.arrowMesh.frustumCulled = false;
    this.group.add(this.arrowMesh);

    this.traceHead = new THREE.Mesh(
      new THREE.SphereGeometry(0.014, 18, 12),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff4d6').multiplyScalar(2.2), transparent: true, depthTest: false, depthWrite: false }),
    );
    this.traceHead.renderOrder = 44;
    this.traceHead.visible = false;
    this.group.add(this.traceHead);

    this.traceTrailPositions = new Float32Array(TRAIL * 3);
    const trailGeometry = new THREE.BufferGeometry();
    trailGeometry.setAttribute('position', new THREE.BufferAttribute(this.traceTrailPositions, 3));
    const fades = new Float32Array(TRAIL);
    for (let i = 0; i < TRAIL; i++) fades[i] = 1 - i / TRAIL;
    trailGeometry.setAttribute('aFade', new THREE.BufferAttribute(fades, 1));
    this.traceTrail = new THREE.Points(
      trailGeometry,
      new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uColor: { value: new THREE.Color('#ffd98a').multiplyScalar(1.7) }, uScale: { value: 650 } },
        vertexShader: `
          attribute float aFade;
          varying float vFade;
          uniform float uScale;
          void main() {
            vFade = aFade;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = clamp(uScale * (0.05 * aFade + 0.012) / max(0.1, -mv.z), 2.0, 28.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          varying float vFade;
          void main() {
            float d = length(gl_PointCoord - 0.5);
            if (d > 0.5) discard;
            gl_FragColor = vec4(uColor, smoothstep(0.5, 0.0, d) * vFade * 0.8);
          }
        `,
      }),
    );
    this.traceTrail.renderOrder = 43;
    this.traceTrail.visible = false;
    this.traceTrail.frustumCulled = false;
    this.group.add(this.traceTrail);

    this.rulerMaterial = new THREE.LineDashedMaterial({
      color: new THREE.Color('#e8c66a').multiplyScalar(1.5),
      dashSize: 0.012,
      gapSize: 0.008,
      transparent: true,
      depthWrite: false,
    });
    this.rulerTickMaterial = new THREE.LineBasicMaterial({ color: new THREE.Color('#ffe2a0').multiplyScalar(1.6), transparent: true, depthWrite: false });
    this.midlineMaterial = new THREE.LineBasicMaterial({ color: '#e8c66a', transparent: true, opacity: 0.48, depthWrite: false });
    this.rulerGroup.renderOrder = 24;
    this.group.add(this.rulerGroup);

    this.setTheme(initialTheme);
  }

  public setTheme(theme: SceneTheme) {
    const isLight = theme === 'light';
    this.arrowMaterial.color.set(isLight ? '#fffdf8' : '#050b16');
    this.rulerMaterial.color.set(isLight ? '#b83227' : '#e8c66a');
    if (!isLight) this.rulerMaterial.color.multiplyScalar(1.5);
    this.rulerTickMaterial.color.set(isLight ? '#b83227' : '#ffe2a0');
    if (!isLight) this.rulerTickMaterial.color.multiplyScalar(1.6);
    this.midlineMaterial.color.set(isLight ? '#9c3b28' : '#e8c66a');
    (this.traceHead.material as THREE.MeshBasicMaterial).color.set(isLight ? '#b83227' : '#fff4d6');
    if (!isLight) (this.traceHead.material as THREE.MeshBasicMaterial).color.multiplyScalar(2.2);
    const trailMat = this.traceTrail.material as THREE.ShaderMaterial;
    trailMat.blending = isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
    (trailMat.uniforms['uColor'] as { value: THREE.Color }).value.set(isLight ? '#c43e21' : '#ffd98a');
    if (!isLight) (trailMat.uniforms['uColor'] as { value: THREE.Color }).value.multiplyScalar(1.7);
    trailMat.needsUpdate = true;
  }

  public setVisible(visible: boolean) {
    this.visible = visible;
    this.arrowMesh.visible = visible;
    this.rulerGroup.visible = visible;
  }

  public setViewportHeight(height: number) {
    ((this.traceTrail.material as THREE.ShaderMaterial).uniforms['uScale'] as { value: number }).value = height * 1.05;
  }

  public setCurrentMeridian(meridian: Meridian | null) {
    this.arrowPaths = [];
    if (meridian) {
      for (const path of meridian.paths) {
        if (path.points.length < 2) continue;
        const points = path.points.map(toVec);
        this.arrowPaths.push({ points, lengths: cumulative(points) });
      }
    }
    this.arrowCount = Math.min(
      this.maxArrows,
      this.arrowPaths.reduce((sum, p) => sum + Math.floor(p.lengths[p.lengths.length - 1]! / ARROW_SPACING), 0),
    );
    this.arrowMesh.count = this.arrowCount;
  }

  public startTrace(request: TraceRequest, durationMs: number) {
    this.trace = { ...request, start: performance.now(), duration: durationMs };
    this.traceHistory = [];
    this.traceHead.visible = true;
    this.traceTrail.visible = true;
  }

  public stopTrace() {
    this.trace = null;
    this.traceHead.visible = false;
    this.traceTrail.visible = false;
  }

  public tracePosition(out: THREE.Vector3): number | null {
    if (!this.trace) return null;
    const t = Math.min(1, (performance.now() - this.trace.start) / this.trace.duration);
    const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    sampleAt(this.trace.points, this.trace.lengths, this.trace.from + (this.trace.to - this.trace.from) * eased, out);
    return t;
  }

  public setGuide(guide: MeasureGuide | null) {
    this.guide = guide;
    this.rulerGroup.clear();
    this.rulerLine?.geometry.dispose();
    this.rulerLine = null;
    if (!guide || guide.points.length < 2) return;

    const points = guide.points.map(toVec);
    const lineGeometry = new THREE.BufferGeometry().setFromPoints(points);
    this.rulerLine = new THREE.Line(lineGeometry, this.rulerMaterial);
    this.rulerLine.computeLineDistances();
    this.rulerLine.renderOrder = 24;
    this.rulerGroup.add(this.rulerLine);

    const tickVerts: number[] = [];
    const dir = new THREE.Vector3().subVectors(points[points.length - 1]!, points[0]!).normalize();
    const across = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).cross(dir).normalize();
    if (across.lengthSq() < 0.5) across.set(0, 1, 0);
    const half = 0.012;
    for (const tick of guide.ticks) {
      const p = toVec(tick);
      tickVerts.push(p.x - across.x * half, p.y - across.y * half, p.z - across.z * half, p.x + across.x * half, p.y + across.y * half, p.z + across.z * half);
    }
    if (tickVerts.length) {
      const tickGeo = new THREE.BufferGeometry();
      tickGeo.setAttribute('position', new THREE.Float32BufferAttribute(tickVerts, 3));
      const ticks = new THREE.LineSegments(tickGeo, this.rulerTickMaterial);
      ticks.renderOrder = 24;
      this.rulerGroup.add(ticks);
    }

    const origin = points[0]!;
    const mid = new THREE.BufferGeometry().setFromPoints([origin.clone().add(new THREE.Vector3(0, -0.24, 0)), origin.clone().add(new THREE.Vector3(0, 0.24, 0))]);
    const midline = new THREE.Line(mid, this.midlineMaterial);
    midline.renderOrder = 24;
    this.rulerGroup.add(midline);

    this.rulerTotal = lineGeometry.attributes['position']!.count;
    this.rulerStart = this.reducedMotion ? 0 : performance.now();
    lineGeometry.setDrawRange(0, this.reducedMotion ? this.rulerTotal : 2);
  }

  public rulerAnchors(): { mid: THREE.Vector3; origin: THREE.Vector3; surface: 'front' | 'back'; cun: number } | null {
    if (!this.guide || !this.visible || !this.rulerGroup.visible) return null;
    const pts = this.guide.points;
    return { mid: toVec(pts[Math.floor(pts.length / 2)]!), origin: toVec(pts[0]!), surface: this.guide.surface, cun: this.guide.cun };
  }

  public setCameraPosition(pos: THREE.Vector3) {
    this.cameraPosition.copy(pos);
  }

  public update(timeSec: number) {
    if (this.visible && this.arrowCount > 0) {
      const offset = this.reducedMotion ? 0 : (timeSec * ARROW_SPEED) % ARROW_SPACING;
      let index = 0;
      for (const path of this.arrowPaths) {
        const total = path.lengths[path.lengths.length - 1]!;
        for (let s = ARROW_SPACING * 0.5 + offset; s < total && index < this.arrowCount; s += ARROW_SPACING) {
          sampleAt(path.points, path.lengths, s, this.scratch, this.scratchTan);
          this.dummy.position.copy(this.scratch);
          const forward = this.scratchTan;
          const toCam = new THREE.Vector3().subVectors(this.cameraPosition, this.scratch);
          const normal = toCam.addScaledVector(forward, -toCam.dot(forward)).normalize();
          if (!Number.isFinite(normal.x)) normal.set(0, 0, 1);
          const side = new THREE.Vector3().crossVectors(normal, forward).normalize();
          const m = new THREE.Matrix4().makeBasis(side, normal, forward);
          this.dummy.quaternion.setFromRotationMatrix(m);
          this.dummy.position.addScaledVector(normal, 0.0064);
          this.dummy.scale.setScalar(1);
          this.dummy.updateMatrix();
          this.arrowMesh.setMatrixAt(index++, this.dummy.matrix);
        }
      }
      for (; index < this.arrowCount; index++) {
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.arrowMesh.setMatrixAt(index, this.dummy.matrix);
      }
      this.arrowMesh.instanceMatrix.needsUpdate = true;
    }

    if (this.guide) {
      const near = this.cameraPosition.distanceTo(toVec(this.guide.points[this.guide.points.length - 1]!)) < 5.2;
      this.rulerGroup.visible = this.visible && near;
    }

    if (this.rulerLine && this.rulerStart > 0) {
      const t = Math.min(1, (performance.now() - this.rulerStart) / RULER_DRAW_MS);
      this.rulerLine.geometry.setDrawRange(0, Math.max(2, Math.round(this.rulerTotal * t)));
      if (t >= 1) this.rulerStart = 0;
    }

    if (this.trace) {
      const t = this.tracePosition(this.scratch);
      this.traceHead.position.copy(this.scratch);
      this.traceHistory.unshift(this.scratch.clone());
      if (this.traceHistory.length > TRAIL) this.traceHistory.length = TRAIL;
      for (let i = 0; i < TRAIL; i++) {
        const p = this.traceHistory[Math.min(i, this.traceHistory.length - 1)]!;
        this.traceTrailPositions.set([p.x, p.y, p.z], i * 3);
      }
      this.traceTrail.geometry.attributes['position']!.needsUpdate = true;
      if (t !== null && t >= 1) {
        const end = this.trace;
        setTimeout(() => {
          if (this.trace === end) this.stopTrace();
        }, 260);
      }
    }
  }

  public dispose() {
    this.arrowMesh.geometry.dispose();
    this.arrowMaterial.dispose();
    this.traceHead.geometry.dispose();
    (this.traceHead.material as THREE.Material).dispose();
    this.traceTrail.geometry.dispose();
    (this.traceTrail.material as THREE.Material).dispose();
    this.rulerMaterial.dispose();
    this.rulerTickMaterial.dispose();
    this.midlineMaterial.dispose();
    this.rulerLine?.geometry.dispose();
  }
}

export function buildTraceRequest(
  data: AtlasData,
  fromPointId: string,
  toPointId: string,
  side: Side,
  contextMeridianId?: string,
): TraceRequest | null {
  const from = data.points[fromPointId];
  const to = data.points[toPointId];
  if (!from || !to) return null;
  const context = contextMeridianId ? data.meridians.find((m) => m.id === contextMeridianId) : undefined;
  if (context?.tourAnchors && context.tourPointIds) {
    const i = context.tourPointIds.indexOf(fromPointId);
    const j = context.tourPointIds.indexOf(toPointId);
    const s = side === 'right' ? 1 : 0;
    const a = i >= 0 ? context.tourAnchors[i]?.[s] : null;
    const b = j >= 0 ? context.tourAnchors[j]?.[s] : null;
    if (!a || !b || a.pathIndex !== b.pathIndex) return null;
    return traceAlong(context, a, b);
  }
  if (from.meridianId !== to.meridianId) return null;
  const fromIdx = from.positions.length > 1 && side === 'right' ? 1 : 0;
  const toIdx = to.positions.length > 1 && side === 'right' ? 1 : 0;
  const a = from.anchors?.[fromIdx];
  const b = to.anchors?.[toIdx];
  if (!a || !b || a.pathIndex !== b.pathIndex) return null;
  const meridian = data.meridians.find((m) => m.id === to.meridianId);
  return meridian ? traceAlong(meridian, a, b) : null;
}

function traceAlong(meridian: Meridian, a: PathAnchor, b: PathAnchor): TraceRequest | null {
  const path = meridian.paths[a.pathIndex];
  if (!path) return null;
  const points = path.points.map(toVec);
  const lengths = cumulative(points);
  const s0 = lengths[Math.min(a.vertex, lengths.length - 1)]!;
  const s1 = lengths[Math.min(b.vertex, lengths.length - 1)]!;
  if (Math.abs(s1 - s0) < 0.01) return null;
  return { points, lengths, from: s0, to: s1 };
}
