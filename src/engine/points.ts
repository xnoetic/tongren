import * as THREE from 'three';
import type { AtlasData, AtlasPoint, SceneTheme, Side } from '../types.ts';
import { getMeridianPointIds } from '../query.ts';
import { meridianColor } from '../palette.ts';
import { INK_OUTPUT, inkColor } from './ink.ts';
import { clearMeridians } from './meridians.ts';

export interface PointItem {
  id: string;
  point: AtlasPoint;
  meridianId: string;
  side: Side;
  position: THREE.Vector3;
  color: THREE.Color;
}

/** 步骤点名的穴位画多大（世界单位），寻常的穴是 0.022 */
const NAMED_SIZE = 0.032;

/** 同时亮着三条以上经脉时，只画（也只能点）当前这一条的穴位，其余留线，免得满身是点。 */
export function pointMeridians(visibleIds: readonly string[], currentId: string, lit: readonly string[]): readonly string[] {
  const clear = clearMeridians(visibleIds, currentId, lit);
  return clear.length <= 2 ? clear : clear.filter((id) => id === currentId);
}

/**
 * 361 穴位精灵系统（重点穴群可同时高亮）：
 * - 每穴一颗珠点：经脉色的实心核加一圈反色细边，压在肤色、玉色或铜面高光上都认得出位置
 * - 当前经脉 100%，其他经脉 48%
 * - 当前古籍步骤提及的「重点穴群」以放大高亮态呈现（即使其本经未单独展开也可高亮显示！）
 * - 当前聚焦穴带朱红（浅底）/ 鎏金（深底）呼吸核心 + 双涟漪环
 */
export class PointsSystem {
  public readonly group = new THREE.Group();
  public readonly allPoints: PointItem[] = [];

  private data: AtlasData;
  private reducedMotion: boolean;

  private instancedMesh: THREE.InstancedMesh;
  private shadowMesh: THREE.InstancedMesh;
  private pointMaterial: THREE.ShaderMaterial;
  private shadowMaterial: THREE.ShaderMaterial;

  private activeGroup = new THREE.Group();
  private activeCore: THREE.Mesh;
  private ripple1: THREE.Mesh;
  private ripple2: THREE.Mesh;
  private activeMaterial: THREE.ShaderMaterial;
  private rippleMaterial: THREE.ShaderMaterial;

  private currentMeridianId = '';
  private visibleMeridianSet = new Set<string>();
  private highlightPointSet = new Set<string>();

  constructor(data: AtlasData, reducedMotion = false, initialInk: SceneTheme = 'dark') {
    this.data = data;
    this.reducedMotion = reducedMotion;
    this.group.name = 'PointsSystem';

    for (const m of this.data.meridians) {
      const color = inkColor(meridianColor(m.id, initialInk, m.color), initialInk);
      for (const pid of getMeridianPointIds(m)) {
        const pt = this.data.points[pid];
        if (!pt) continue;
        if (pt.positions.length === 1) {
          this.allPoints.push({ id: pid, point: pt, meridianId: m.id, side: 'left', position: new THREE.Vector3(...pt.positions[0]!), color: color.clone() });
        } else {
          if (pt.positions[0]) this.allPoints.push({ id: pid, point: pt, meridianId: m.id, side: 'left', position: new THREE.Vector3(...pt.positions[0]), color: color.clone() });
          if (pt.positions[1]) this.allPoints.push({ id: pid, point: pt, meridianId: m.id, side: 'right', position: new THREE.Vector3(...pt.positions[1]), color: color.clone() });
        }
      }
    }

    const count = this.allPoints.length;
    const planeGeo = new THREE.PlaneGeometry(1, 1);
    const colors = new Float32Array(count * 3);
    const params = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const it = this.allPoints[i]!;
      colors[i * 3] = it.color.r;
      colors[i * 3 + 1] = it.color.g;
      colors[i * 3 + 2] = it.color.b;
      params[i * 2] = 0;
      params[i * 2 + 1] = 0.022;
    }
    planeGeo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
    planeGeo.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 2));

    const vertexShader = `
      #define NAMED_SIZE ${(NAMED_SIZE - 0.001).toFixed(3)}
      attribute vec3 aColor;
      attribute vec2 aParams;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vBrightness;
      varying float vPx;
      uniform vec2 uViewportSize;
      void main() {
        vUv = uv;
        vColor = aColor;
        vBrightness = aParams.x;
        if (vBrightness <= 0.001) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float pxPerUnit = (uViewportSize.y * projectionMatrix[1][1]) / (2.0 * max(0.1, -mv.z));
        // 这一步点名的穴，看全身时也要从经脉线上认得出来，所以下限放大一倍
        float named = step(NAMED_SIZE, aParams.y);
        float clampedPx = clamp(aParams.y * pxPerUnit, mix(5.5, 12.0, named), mix(18.0, 22.0, named));
        vPx = clampedPx;
        mv.xy += position.xy * (clampedPx / pxPerUnit);
        gl_Position = projectionMatrix * mv;
      }
    `;

    this.pointMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      toneMapped: false,
      uniforms: {
        uViewportSize: { value: new THREE.Vector2(900, 600) },
        uIsLight: { value: 0 },
      },
      vertexShader,
      fragmentShader: `
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vBrightness;
        varying float vPx;
        uniform float uIsLight;
        void main() {
          if (vBrightness <= 0.001) discard;
          float d = length(vUv - vec2(0.5));
          if (d > 0.5) discard;
          // 深线配白边，亮线配黑边；看全身时寻常的穴只有几像素，边会把经脉线切碎，就不画
          float core = smoothstep(0.30, 0.19, d);
          float rim = smoothstep(0.46, 0.32, d) * (1.0 - core) * smoothstep(7.0, 11.0, vPx);
          vec3 ink = uIsLight > 0.5 ? vColor : min(vec3(2.0), vColor * 1.35 * max(1.0, vBrightness));
          vec3 ring = uIsLight > 0.5 ? vec3(1.0, 0.98, 0.94) : vec3(0.020, 0.014, 0.010);
          gl_FragColor = vec4(mix(ring, ink, core / max(core + rim, 0.001)), (core * 0.98 + rim * 0.80) * min(1.0, vBrightness * 1.1));
          ${INK_OUTPUT}
        }
      `,
    });

    this.shadowMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.GreaterDepth,
      toneMapped: false,
      uniforms: {
        uViewportSize: { value: new THREE.Vector2(900, 600) },
        uScale: { value: 0.2 },
      },
      vertexShader,
      fragmentShader: `
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vBrightness;
        uniform float uScale;
        void main() {
          if (vBrightness <= 0.001) discard;
          float d = length(vUv - vec2(0.5));
          if (d > 0.5) discard;
          float a = smoothstep(0.5, 0.0, d) * uScale * min(1.0, vBrightness);
          gl_FragColor = vec4(vColor * 0.55, a);
          ${INK_OUTPUT}
        }
      `,
    });

    this.instancedMesh = new THREE.InstancedMesh(planeGeo, this.pointMaterial, count);
    this.instancedMesh.renderOrder = 40;
    this.shadowMesh = new THREE.InstancedMesh(planeGeo, this.shadowMaterial, count);
    this.shadowMesh.renderOrder = 41;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      dummy.position.copy(this.allPoints[i]!.position);
      dummy.updateMatrix();
      this.instancedMesh.setMatrixAt(i, dummy.matrix);
      this.shadowMesh.setMatrixAt(i, dummy.matrix);
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true;
    this.shadowMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.instancedMesh, this.shadowMesh);

    this.activeMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
      uniforms: {
        uColor: { value: new THREE.Color() },
        uTime: { value: 0 },
        uBoost: { value: 1 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uColor;
        uniform float uTime;
        uniform float uBoost;
        void main() {
          float d = length(vUv - vec2(0.5));
          if (d > 0.5) discard;
          float breathe = sin(uTime * 2.8) * 0.14 + 0.86;
          float core = smoothstep(0.25, 0.0, d) * 1.75;
          float halo = smoothstep(0.5, 0.12, d) * 0.72 * breathe;
          gl_FragColor = vec4(uColor * (core + halo) * uBoost, min(1.0, core + halo));
          ${INK_OUTPUT}
        }
      `,
    });

    this.activeCore = new THREE.Mesh(new THREE.PlaneGeometry(0.056, 0.056), this.activeMaterial);
    this.activeGroup.add(this.activeCore);

    this.rippleMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
      uniforms: {
        uColor: { value: new THREE.Color() },
        uTime: { value: 0 },
        uPhaseOffset: { value: 0 },
        uBoost: { value: 1 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uColor;
        uniform float uTime;
        uniform float uPhaseOffset;
        uniform float uBoost;
        void main() {
          float d = length(vUv - vec2(0.5));
          if (d > 0.5) discard;
          float t = mod(uTime + uPhaseOffset, 2.2) / 2.2;
          float ring = smoothstep(0.04, 0.0, abs(d - t * 0.45));
          gl_FragColor = vec4(uColor * uBoost, ring * (1.0 - t) * 0.85);
          ${INK_OUTPUT}
        }
      `,
    });

    this.ripple1 = new THREE.Mesh(new THREE.PlaneGeometry(0.125, 0.125), this.rippleMaterial);
    const rippleMat2 = this.rippleMaterial.clone();
    (rippleMat2.uniforms['uPhaseOffset'] as { value: number }).value = 1.1;
    this.ripple2 = new THREE.Mesh(new THREE.PlaneGeometry(0.125, 0.125), rippleMat2);

    this.activeGroup.add(this.ripple1, this.ripple2);
    this.activeGroup.renderOrder = 45;
    this.activeGroup.visible = false;
    this.group.add(this.activeGroup);
    this.setInk(initialInk);
  }

  public setInk(ink: SceneTheme) {
    const isLight = ink === 'light';
    (this.pointMaterial.uniforms['uIsLight'] as { value: number }).value = isLight ? 1.0 : 0.0;
    (this.shadowMaterial.uniforms['uScale'] as { value: number }).value = isLight ? 0.24 : 0.18;

    const accent = new THREE.Color(isLight ? '#b83227' : '#e8c66a');
    (this.activeMaterial.uniforms['uColor'] as { value: THREE.Color }).value.copy(accent);
    (this.activeMaterial.uniforms['uBoost'] as { value: number }).value = isLight ? 0.8 : 1.5;
    (this.rippleMaterial.uniforms['uColor'] as { value: THREE.Color }).value.copy(accent);
    (this.rippleMaterial.uniforms['uBoost'] as { value: number }).value = isLight ? 0.9 : 1.6;
    const mat2 = this.ripple2.material as THREE.ShaderMaterial;
    (mat2.uniforms['uColor'] as { value: THREE.Color }).value.copy(accent);
    (mat2.uniforms['uBoost'] as { value: number }).value = isLight ? 0.9 : 1.6;

    const colorAttr = this.instancedMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    const arr = colorAttr.array as Float32Array;
    for (let i = 0; i < this.allPoints.length; i++) {
      const it = this.allPoints[i]!;
      const tmp = inkColor(meridianColor(it.meridianId, ink), ink);
      arr[i * 3] = tmp.r;
      arr[i * 3 + 1] = tmp.g;
      arr[i * 3 + 2] = tmp.b;
    }
    colorAttr.needsUpdate = true;
  }

  public setVisibleMeridians(visibleIds: readonly string[], currentId: string, lit: readonly string[]) {
    this.currentMeridianId = currentId;
    this.visibleMeridianSet = new Set(pointMeridians(visibleIds, currentId, lit));
    this.refreshInstances();
  }

  public setHighlightPoints(pointIds: readonly string[]) {
    this.highlightPointSet = new Set(pointIds);
    this.refreshInstances();
  }

  public setSelectedPoint(pointId: string | null, side: Side) {
    if (!pointId) {
      this.activeGroup.visible = false;
      return;
    }
    const pt = this.data.points[pointId];
    if (!pt) {
      this.activeGroup.visible = false;
      return;
    }
    const pos = pt.positions.length === 1 ? pt.positions[0] : side === 'left' ? pt.positions[0] : pt.positions[1] ?? pt.positions[0];
    if (pos) {
      this.activeGroup.position.set(...pos);
      this.activeGroup.visible = true;
    } else {
      this.activeGroup.visible = false;
    }
  }

  public setViewportSize(width: number, height: number) {
    (this.pointMaterial.uniforms['uViewportSize'] as { value: THREE.Vector2 }).value.set(width, height);
    (this.shadowMaterial.uniforms['uViewportSize'] as { value: THREE.Vector2 }).value.set(width, height);
  }

  private refreshInstances() {
    const paramsAttr = this.instancedMesh.geometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    const arr = paramsAttr.array as Float32Array;
    // 交会穴在每条经上各有一颗，叠在同一处。点名时只亮一颗：当前经上有就用当前经的颜色，否则用本经的
    const onCurrent = new Set(this.allPoints.filter((it) => it.meridianId === this.currentMeridianId).map((it) => it.id));
    for (let i = 0; i < this.allPoints.length; i++) {
      const it = this.allPoints[i]!;
      const isHi = this.highlightPointSet.has(it.id);
      if (isHi && it.meridianId !== (onCurrent.has(it.id) ? this.currentMeridianId : it.point.meridianId)) {
        arr[i * 2] = 0;
        continue;
      }
      const isVis = this.visibleMeridianSet.has(it.meridianId);
      const isCur = it.meridianId === this.currentMeridianId;
      let brightness = 0;
      let size = 0.022;
      if (isHi) {
        brightness = 1.25;
        size = NAMED_SIZE;
      } else if (isVis) {
        brightness = isCur ? 1.0 : 0.48;
      }
      arr[i * 2] = brightness;
      arr[i * 2 + 1] = size;
    }
    paramsAttr.needsUpdate = true;
  }

  public update(timeSec: number) {
    const t = this.reducedMotion ? 0 : timeSec;
    (this.activeMaterial.uniforms['uTime'] as { value: number }).value = t;
    (this.rippleMaterial.uniforms['uTime'] as { value: number }).value = t;
    ((this.ripple2.material as THREE.ShaderMaterial).uniforms['uTime'] as { value: number }).value = t;
  }

  public dispose() {
    this.instancedMesh.geometry.dispose();
    this.pointMaterial.dispose();
    this.shadowMaterial.dispose();
    this.activeCore.geometry.dispose();
    this.activeMaterial.dispose();
    this.ripple1.geometry.dispose();
    this.ripple2.geometry.dispose();
    this.rippleMaterial.dispose();
    (this.ripple2.material as THREE.Material).dispose();
  }
}
