import * as THREE from 'three';
import type {
  AtlasData,
  MeridianBracketSpec,
  MeridianCalloutKind,
  MeridianCalloutSpec,
  MeridianMode,
  MeridianPathKind,
  MeridianPathSpec,
  SceneTheme,
  Side,
  SidePreference,
  TcmAtlasData,
  Vec3,
} from '../types.ts';
import { nodeCentroid, resolveTcmNode } from '../tcm.ts';
import { meridianColor } from '../palette.ts';

export interface ProjectedCalloutItem {
  id: string;
  text: string;
  kind: MeridianCalloutKind | 'bracket';
  screenX: number;
  screenY: number;
  isOccluded: boolean;
  internal: boolean;
  /** 若绑定可点击穴位（WHO 或 EX-*）则允许点选聚焦 */
  pointRef?: string;
}

export interface OverlayPickCandidate {
  id: string;
  name: string;
  kind: 'who' | 'extra';
  screenX: number;
  screenY: number;
  isOccluded: boolean;
}

export interface OverlayRenderInput {
  mode: MeridianMode;
  side: Side;
  sidePref: SidePreference | null;
  primaryMeridianId: string;
  activePaths: readonly MeridianPathSpec[];
  contextPaths: readonly MeridianPathSpec[];
  callouts: readonly MeridianCalloutSpec[];
  brackets: readonly MeridianBracketSpec[];
  organs: readonly string[];
  /** 当前步骤的经外奇穴 ID（EX-*） */
  extraPoints: readonly string[];
  /** 参照穴位（WHO 或 EX-*，渲染为 △ 标记） */
  referencePoints: readonly string[];
  /** 自动为当前步骤的 WHO 穴位生成引线标签 */
  autoPointLabels: readonly string[];
}

interface CalloutAnchor {
  id: string;
  text: string;
  kind: MeridianCalloutKind | 'bracket';
  position: THREE.Vector3;
  normal: THREE.Vector3;
  internal: boolean;
  pointRef?: string;
}

interface PickAnchor {
  id: string;
  name: string;
  kind: 'who' | 'extra';
  position: THREE.Vector3;
  normal: THREE.Vector3;
  internal: boolean;
}

/**
 * 中医古籍图版三维语义叠加层：
 * - 经筋（sinew / fan）：贴体表的肌筋纹理宽带与扇形散布面 + 结聚双环（与细经脉管线视觉分明）；
 * - 经别（divergent-yin / divergent-yang）：虚实成对的离入出合深层通道 + 体内半透明脏腑光腔；
 * - 支脉与络脉（branch / collateral）：分支细线；
 * - 骨度与分寸标尺（brackets）：体外平行括号标尺与贴头皮弧线标尺；
 * - 参照穴（△ 三角标记）与经外奇穴（多点组穴菱环标记）；
 * - 为 LabelsSystem 与 CameraSystem 统一提供屏幕投影锚点与局部取景包围点。
 */
export class OverlaysSystem {
  public readonly group = new THREE.Group();

  private readonly data: AtlasData;
  private tcm: TcmAtlasData | null = null;
  private readonly reducedMotion: boolean;
  private theme: SceneTheme;

  private lastInput: OverlayRenderInput | null = null;
  private ownedGeometries: THREE.BufferGeometry[] = [];
  private ownedMaterials: THREE.Material[] = [];
  private animatedUniforms: Array<{ uTime: { value: number } }> = [];
  private knotMeshes: THREE.Mesh[] = [];
  private calloutAnchors: CalloutAnchor[] = [];
  private pickAnchors: PickAnchor[] = [];
  private framePoints: THREE.Vector3[] = [];

  private readonly viewportUniform = { value: new THREE.Vector2(900, 600) };
  private readonly sphereGeo = new THREE.SphereGeometry(1, 22, 16);
  private readonly knotInnerGeo = new THREE.TorusGeometry(0.028, 0.005, 8, 28);
  private readonly knotOuterGeo = new THREE.TorusGeometry(0.044, 0.0032, 8, 32);
  private readonly quadGeo = new THREE.PlaneGeometry(1, 1);

  private readonly zAxis = new THREE.Vector3(0, 0, 1);
  private readonly scratch = new THREE.Vector3();

  constructor(data: AtlasData, reducedMotion: boolean, initialTheme: SceneTheme = 'dark') {
    this.data = data;
    this.reducedMotion = reducedMotion;
    this.theme = initialTheme;
    this.group.name = 'OverlaysSystem';
  }

  public setTcmData(tcm: TcmAtlasData | null) {
    this.tcm = tcm;
    if (this.lastInput) this.apply(this.lastInput);
  }

  public setTheme(theme: SceneTheme) {
    this.theme = theme;
    if (this.lastInput) this.apply(this.lastInput);
  }

  public setViewportSize(width: number, height: number) {
    this.viewportUniform.value.set(width, height);
  }

  public clear() {
    this.lastInput = null;
    this.clearObjects();
  }

  public apply(input: OverlayRenderInput) {
    this.lastInput = input;
    this.clearObjects();

    const isLight = this.theme === 'light';
    const baseHex = meridianColor(input.primaryMeridianId, this.theme);

    // 1. 体内脏腑半透明光腔（让经别、经脉属络和经筋贯膈直观可见）
    const organSet = new Set<string>(input.organs);
    for (const p of input.activePaths) {
      for (const nodeRef of p.nodes) {
        if (nodeRef.startsWith('ORG:')) organSet.add(nodeRef.slice(4));
      }
    }
    for (const orgKey of organSet) {
      this.buildOrgan(orgKey, isLight);
    }

    // 2. 上下文路径（同图其余步骤的经筋/经别，以淡色呈现全貌）
    for (const pathSpec of input.contextPaths) {
      this.buildPath(pathSpec, input, baseHex, false);
    }

    // 3. 当前步骤高亮路径
    for (const pathSpec of input.activePaths) {
      this.buildPath(pathSpec, input, baseHex, true);
    }

    // 4. 经外奇穴（支持单点与多点组穴如四神聪、胸/腰夹脊、十宣、八邪、四缝、八风、膝眼等）
    for (const exId of input.extraPoints) {
      const node = resolveTcmNode(this.data, this.tcm, exId, input.side, input.sidePref);
      if (!node) continue;
      for (let i = 0; i < node.positions.length; i++) {
        const pos = new THREE.Vector3(...node.positions[i]!);
        const norm = new THREE.Vector3(...(node.normals[i] ?? [0, 0, 1])).normalize();
        this.buildExtraMarker(pos, norm, node.internal, isLight);
        this.framePoints.push(pos.clone());
        this.pickAnchors.push({
          id: node.id,
          name: node.name,
          kind: 'extra',
          position: pos,
          normal: norm,
          internal: node.internal,
        });
      }
    }

    // 5. 参照穴（△ 三角标记，对应原书他经参照穴）
    const refColor = new THREE.Color(isLight ? '#4f5d6b' : '#b7d4e8');
    const explicitCalloutRefs = new Set(input.callouts.map((c) => c.at));
    for (const refId of input.referencePoints) {
      const node = resolveTcmNode(this.data, this.tcm, refId, input.side, input.sidePref);
      if (!node) continue;
      for (let i = 0; i < node.positions.length; i++) {
        const pos = new THREE.Vector3(...node.positions[i]!);
        const norm = new THREE.Vector3(...(node.normals[i] ?? [0, 0, 1])).normalize();
        this.buildTriangleMarker(pos, refColor, isLight);
        this.framePoints.push(pos.clone());
        if (node.kind === 'who' || node.kind === 'extra') {
          this.pickAnchors.push({
            id: node.id,
            name: node.name,
            kind: node.kind,
            position: pos,
            normal: norm,
            internal: node.internal,
          });
        }
      }
      if (!explicitCalloutRefs.has(refId)) {
        const c = nodeCentroid(node);
        this.calloutAnchors.push({
          id: `ref:${refId}`,
          text: `△ ${node.name}`,
          kind: 'reference',
          position: new THREE.Vector3(...c.position),
          normal: new THREE.Vector3(...c.normal).normalize(),
          internal: node.internal,
          pointRef: node.kind === 'who' || node.kind === 'extra' ? node.id : undefined,
        });
      }
    }

    // 6. 骨度与局部寸数括号标尺
    for (let bi = 0; bi < input.brackets.length; bi++) {
      this.buildBracket(input.brackets[bi]!, bi, input, isLight);
    }

    // 7. 显式标注与结聚环（含经筋「结」双环）
    for (let ci = 0; ci < input.callouts.length; ci++) {
      const c = input.callouts[ci]!;
      const node = resolveTcmNode(this.data, this.tcm, c.at, input.side, input.sidePref);
      if (!node) continue;
      const cent = nodeCentroid(node);
      const pos = new THREE.Vector3(...cent.position);
      const norm = new THREE.Vector3(...cent.normal).normalize();
      const kind: MeridianCalloutKind = c.kind ?? (node.kind === 'organ' ? 'organ' : 'primary');
      if (kind === 'knot') {
        this.buildKnotRing(pos, norm, isLight);
      } else if (kind === 'region') {
        this.buildRegionDot(pos, isLight);
      }
      this.framePoints.push(pos.clone());
      this.calloutAnchors.push({
        id: `c:${ci}:${c.at}`,
        text: c.text,
        kind,
        position: pos,
        normal: norm,
        internal: node.internal || kind === 'organ',
        pointRef: node.kind === 'who' || node.kind === 'extra' ? node.id : undefined,
      });
    }

    // 8. 自动穴位标签（局部经穴分图 / 经外奇穴分图）
    for (const pid of input.autoPointLabels) {
      if (explicitCalloutRefs.has(pid)) continue;
      const node = resolveTcmNode(this.data, this.tcm, pid, input.side, input.sidePref);
      if (!node) continue;
      const cent = nodeCentroid(node);
      const pos = new THREE.Vector3(...cent.position);
      const norm = new THREE.Vector3(...cent.normal).normalize();
      this.framePoints.push(pos.clone());
      this.calloutAnchors.push({
        id: `pt:${pid}`,
        text: node.name,
        kind: 'primary',
        position: pos,
        normal: norm,
        internal: node.internal,
        pointRef: node.id,
      });
    }
  }

  public getFramePoints(): THREE.Vector3[] {
    return this.framePoints;
  }

  public projectCallouts(camera: THREE.Camera, width: number, height: number): ProjectedCalloutItem[] {
    if (!this.calloutAnchors.length) return [];
    const camPos = camera.position;
    const out: ProjectedCalloutItem[] = [];
    for (const a of this.calloutAnchors) {
      this.scratch.copy(a.position).project(camera);
      if (this.scratch.z > 1) continue;
      const screenX = (this.scratch.x * 0.5 + 0.5) * width;
      const screenY = (-this.scratch.y * 0.5 + 0.5) * height;
      let isOccluded = false;
      if (!a.internal && a.kind !== 'bracket') {
        const vx = camPos.x - a.position.x;
        const vy = camPos.y - a.position.y;
        const vz = camPos.z - a.position.z;
        const len = Math.hypot(vx, vy, vz) || 1;
        const dot = (a.normal.x * vx + a.normal.y * vy + a.normal.z * vz) / len;
        isOccluded = dot < -0.22;
      }
      out.push({
        id: a.id,
        text: a.text,
        kind: a.kind,
        screenX,
        screenY,
        isOccluded,
        internal: a.internal,
        pointRef: a.pointRef,
      });
    }
    return out;
  }

  public projectPickCandidates(camera: THREE.Camera, width: number, height: number): OverlayPickCandidate[] {
    if (!this.pickAnchors.length) return [];
    const camPos = camera.position;
    const out: OverlayPickCandidate[] = [];
    for (const a of this.pickAnchors) {
      this.scratch.copy(a.position).project(camera);
      if (this.scratch.z > 1) continue;
      const screenX = (this.scratch.x * 0.5 + 0.5) * width;
      const screenY = (-this.scratch.y * 0.5 + 0.5) * height;
      let isOccluded = false;
      if (!a.internal) {
        const dot =
          a.normal.x * (camPos.x - a.position.x) +
          a.normal.y * (camPos.y - a.position.y) +
          a.normal.z * (camPos.z - a.position.z);
        isOccluded = dot < -0.05;
      }
      out.push({ id: a.id, name: a.name, kind: a.kind, screenX, screenY, isOccluded });
    }
    return out;
  }

  public update(timeSec: number) {
    const t = this.reducedMotion ? 0 : timeSec;
    for (const u of this.animatedUniforms) {
      u.uTime.value = t;
    }
    if (this.knotMeshes.length) {
      const s = this.reducedMotion ? 1 : 1 + 0.14 * Math.sin(t * 3.1);
      for (const m of this.knotMeshes) m.scale.setScalar(s);
    }
  }

  public dispose() {
    this.clearObjects();
    this.sphereGeo.dispose();
    this.knotInnerGeo.dispose();
    this.knotOuterGeo.dispose();
    this.quadGeo.dispose();
  }

  private resolveColor(kind: MeridianPathKind, overrideHex: string | null | undefined, baseHex: string, isLight: boolean): THREE.Color {
    if (overrideHex) {
      const c = new THREE.Color(overrideHex);
      if (isLight) {
        const hsl = { h: 0, s: 0, l: 0 };
        c.getHSL(hsl);
        c.setHSL(hsl.h, Math.min(0.85, Math.max(0.42, hsl.s)), Math.min(0.44, hsl.l));
      }
      return c;
    }
    switch (kind) {
      case 'sinew':
      case 'fan':
        return new THREE.Color(isLight ? '#a93a24' : '#ef8d60');
      case 'divergent-yin':
        return new THREE.Color(isLight ? '#236e6c' : '#6be3d4');
      case 'divergent-yang':
        return new THREE.Color(isLight ? '#b84222' : '#f2c15a');
      case 'collateral':
        return new THREE.Color(isLight ? '#7a4d8f' : '#d2a2f5');
      case 'branch':
      case 'meridian':
      default:
        return new THREE.Color(baseHex);
    }
  }

  private buildPath(spec: MeridianPathSpec, input: OverlayRenderInput, baseHex: string, active: boolean) {
    const kind: MeridianPathKind = spec.kind ?? (input.mode === 'sinew' ? 'sinew' : 'branch');
    const resolved = spec.nodes
      .map((ref) => resolveTcmNode(this.data, this.tcm, ref, input.side, input.sidePref))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (resolved.length === 0) return;

    // 单点路径（如部位或皮部锚点）仅用于取景与小标记，不拉线
    if (resolved.length === 1) {
      const cent = nodeCentroid(resolved[0]!);
      this.framePoints.push(new THREE.Vector3(...cent.position));
      return;
    }

    const pts: THREE.Vector3[] = [];
    const norms: THREE.Vector3[] = [];
    let hasInternal = false;
    for (const r of resolved) {
      const c = nodeCentroid(r);
      const p = new THREE.Vector3(...c.position);
      const n = new THREE.Vector3(...c.normal).normalize();
      if (r.internal) hasInternal = true;
      // 避免相邻重复点导致 CatmullRom 奇异
      if (pts.length === 0 || pts[pts.length - 1]!.distanceToSquared(p) > 1e-6) {
        pts.push(p);
        norms.push(n);
        if (active) this.framePoints.push(p.clone());
      }
    }
    if (pts.length < 2) return;

    const isLight = this.theme === 'light';
    const color = this.resolveColor(kind, spec.color, baseHex, isLight);

    if (kind === 'sinew' || kind === 'fan') {
      this.buildSinewRibbon(pts, norms, kind === 'fan', spec.width ?? 1.0, color, active, isLight, hasInternal);
    } else {
      const dashed = spec.dashed ?? (kind === 'divergent-yin' || kind === 'collateral');
      this.buildTubePath(pts, norms, kind, dashed, spec.width ?? 1.0, color, active, isLight, hasInternal);
    }
  }

  /** 构建贴体表的肌筋纹宽带 / 扇形面（复原原书多条并排筋束与胸胁/肩胛扇形散布） */
  private buildSinewRibbon(
    pts: THREE.Vector3[],
    norms: THREE.Vector3[],
    isFan: boolean,
    widthScale: number,
    color: THREE.Color,
    active: boolean,
    isLight: boolean,
    hasInternal: boolean,
  ) {
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.25);
    const length = curve.getLength();
    const segs = Math.max(20, Math.min(96, Math.round(length * 42)));
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const lift = hasInternal ? 0.006 : 0.018;
    const baseHalfW = (isFan ? 0.048 : 0.025) * Math.max(0.5, Math.min(3.5, widthScale));
    const tan = new THREE.Vector3();
    const sideVec = new THREE.Vector3();
    const normal = new THREE.Vector3();

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const center = curve.getPointAt(t);
      curve.getTangentAt(t, tan).normalize();

      // 插值相邻锚点的体表外法向，并在相邻锚点中段沿外法向微拱，避免贴凸面胸廓/指节时陷入皮下
      const fIdx = t * (norms.length - 1);
      const i0 = Math.min(norms.length - 1, Math.floor(fIdx));
      const i1 = Math.min(norms.length - 1, i0 + 1);
      const segFrac = fIdx - i0;
      normal.lerpVectors(norms[i0]!, norms[i1]!, segFrac);
      if (normal.lengthSq() < 1e-4) normal.set(0, 0, 1);
      normal.normalize();

      sideVec.crossVectors(tan, normal);
      if (sideVec.lengthSq() < 1e-4) sideVec.crossVectors(tan, new THREE.Vector3(0, 1, 0));
      if (sideVec.lengthSq() < 1e-4) sideVec.set(1, 0, 0);
      sideVec.normalize();

      // 宽度曲线：普通经筋两头收尖、中段饱满；扇形经筋由结聚处渐展成阔扇
      const profile = isFan
        ? 0.36 + 1.35 * Math.pow(t, 0.78)
        : 0.42 + 0.58 * Math.sin(Math.PI * Math.pow(t, 0.85));
      const hw = baseHalfW * profile;

      const spanDist = pts[i0]!.distanceTo(pts[i1]!);
      const archBow = hasInternal ? 0 : Math.sin(Math.PI * segFrac) * Math.min(0.042, spanDist * (isFan ? 0.14 : 0.08));
      const lifted = center.clone().addScaledVector(normal, lift + archBow);
      const left = lifted.clone().addScaledVector(sideVec, -hw);
      const right = lifted.clone().addScaledVector(sideVec, hw);

      positions.push(left.x, left.y, left.z, right.x, right.y, right.z);
      uvs.push(t, 0, t, 1);
      if (i < segs) {
        const b = i * 2;
        indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      depthTest: !hasInternal,
      uniforms: {
        uColor: { value: color },
        uTime: { value: 0 },
        uLength: { value: length },
        uAlpha: { value: active ? (isLight ? 0.82 : 0.88) : (isLight ? 0.22 : 0.26) },
        uIsLight: { value: isLight ? 1.0 : 0.0 },
        uFibers: { value: isFan ? 6.0 : 4.0 },
        uActive: { value: active ? 1.0 : 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uColor;
        uniform float uTime;
        uniform float uLength;
        uniform float uAlpha;
        uniform float uIsLight;
        uniform float uFibers;
        uniform float uActive;
        void main() {
          // 柔和边界羽化 + 纵向多束肌筋纤维条纹
          float edge = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
          float ends = smoothstep(0.0, 0.05, vUv.x) * smoothstep(1.0, 0.95, vUv.x);
          float strands = 0.55 + 0.45 * pow(0.5 + 0.5 * cos((vUv.y - 0.5) * uFibers * 6.2831853), 1.6);
          float pulse = uActive > 0.5 ? pow(fract(vUv.x * max(0.4, uLength) / 0.45 - uTime * 0.28), 5.0) : 0.0;
          vec3 col = uIsLight > 0.5
            ? mix(uColor, uColor * 0.72, strands * 0.35) + vec3(0.18, 0.09, 0.04) * pulse
            : min(vec3(2.0), uColor * (0.85 + strands * 0.45 + pulse * 0.95));
          float alpha = uAlpha * edge * ends * (0.48 + 0.52 * strands);
          if (alpha < 0.02) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = active ? 25 : 22;
    this.group.add(mesh);
    this.ownedGeometries.push(geo);
    this.ownedMaterials.push(mat);
    if (active) this.animatedUniforms.push(mat.uniforms as unknown as { uTime: { value: number } });
  }

  /** 构建经别 / 支脉 / 络脉 3D 管线（含体内透视幽影） */
  private buildTubePath(
    pts: THREE.Vector3[],
    norms: THREE.Vector3[],
    kind: MeridianPathKind,
    dashed: boolean,
    widthScale: number,
    color: THREE.Color,
    active: boolean,
    isLight: boolean,
    hasInternal: boolean,
  ) {
    const lifted = pts.map((p, i) => (hasInternal ? p.clone() : p.clone().addScaledVector(norms[i]!, 0.008)));
    const curve = new THREE.CatmullRomCurve3(lifted, false, 'catmullrom', 0.22);
    const length = curve.getLength();
    const radius = (kind === 'divergent-yin' || kind === 'divergent-yang' ? 0.0068 : 0.0054) * Math.max(0.6, Math.min(2.0, widthScale));
    const geo = new THREE.TubeGeometry(curve, Math.max(18, Math.min(120, Math.round(length * 46))), radius, 7, false);

    const dashSize = kind === 'collateral' ? 0.022 : 0.042;
    const gapSize = kind === 'collateral' ? 0.018 : 0.026;
    const mainMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      uniforms: {
        uColor: { value: color },
        uLength: { value: length },
        uTime: { value: 0 },
        uAlpha: { value: active ? 0.94 : 0.28 },
        uIsLight: { value: isLight ? 1.0 : 0.0 },
        uDashed: { value: dashed ? 1.0 : 0.0 },
        uActive: { value: active ? 1.0 : 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uColor;
        uniform float uLength;
        uniform float uTime;
        uniform float uAlpha;
        uniform float uIsLight;
        uniform float uDashed;
        uniform float uActive;
        void main() {
          if (uDashed > 0.5) {
            float s = mod(vUv.x * uLength, ${(dashSize + gapSize).toFixed(4)});
            if (s > ${dashSize.toFixed(4)}) discard;
          }
          float pulse = uActive > 0.5 ? pow(fract(vUv.x * uLength / 0.38 - uTime * 0.35), 5.0) : 0.0;
          vec3 col = uIsLight > 0.5
            ? mix(uColor, vec3(1.0, 0.96, 0.88), pulse * 0.45)
            : min(vec3(2.2), uColor * (1.05 + pulse * 1.25));
          gl_FragColor = vec4(col, uAlpha);
        }
      `,
    });

    const ghostMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.GreaterDepth,
      uniforms: {
        uColor: { value: color },
        uLength: { value: length },
        uAlpha: { value: active ? (hasInternal ? 0.72 : 0.30) : 0.14 },
        uDashed: { value: dashed ? 1.0 : 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uColor;
        uniform float uLength;
        uniform float uAlpha;
        uniform float uDashed;
        void main() {
          if (uDashed > 0.5) {
            float s = mod(vUv.x * uLength, ${(dashSize + gapSize).toFixed(4)});
            if (s > ${dashSize.toFixed(4)}) discard;
          }
          gl_FragColor = vec4(uColor, uAlpha);
        }
      `,
    });

    const mainMesh = new THREE.Mesh(geo, mainMat);
    mainMesh.renderOrder = active ? 28 : 23;
    const ghostMesh = new THREE.Mesh(geo, ghostMat);
    ghostMesh.renderOrder = active ? 29 : 24;
    this.group.add(mainMesh, ghostMesh);
    this.ownedGeometries.push(geo);
    this.ownedMaterials.push(mainMat, ghostMat);
    if (active) this.animatedUniforms.push(mainMat.uniforms as unknown as { uTime: { value: number } });
  }

  /** 经筋结聚处双环（鱼后、肘中、肩前髃、缺盆等） */
  private buildKnotRing(pos: THREE.Vector3, norm: THREE.Vector3, isLight: boolean) {
    const col = new THREE.Color(isLight ? '#b83227' : '#f2c76b');
    const q = new THREE.Quaternion().setFromUnitVectors(this.zAxis, norm);
    const lifted = pos.clone().addScaledVector(norm, 0.012);

    const innerMat = new THREE.MeshBasicMaterial({
      color: isLight ? col : col.clone().multiplyScalar(1.4),
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      toneMapped: false,
    });
    const outerMat = new THREE.MeshBasicMaterial({
      color: col,
      transparent: true,
      opacity: isLight ? 0.48 : 0.55,
      depthWrite: false,
      toneMapped: false,
    });
    const inner = new THREE.Mesh(this.knotInnerGeo, innerMat);
    inner.position.copy(lifted);
    inner.quaternion.copy(q);
    inner.renderOrder = 38;

    const outer = new THREE.Mesh(this.knotOuterGeo, outerMat);
    outer.position.copy(lifted);
    outer.quaternion.copy(q);
    outer.renderOrder = 39;

    this.group.add(inner, outer);
    this.ownedMaterials.push(innerMat, outerMat);
    this.knotMeshes.push(outer);
  }

  /** 体表部位小圆点标记 */
  private buildRegionDot(pos: THREE.Vector3, isLight: boolean) {
    const col = new THREE.Color(isLight ? '#9c3b28' : '#e8c66a');
    const mat = this.buildGlyphMaterial(col, 'dot', isLight, false);
    const m = new THREE.Mesh(this.quadGeo, mat);
    m.position.copy(pos);
    m.renderOrder = 41;
    this.group.add(m);
    this.ownedMaterials.push(mat);
  }

  /** 参照穴 △ 三角标记（匹配原书他经参照穴图例） */
  private buildTriangleMarker(pos: THREE.Vector3, col: THREE.Color, isLight: boolean) {
    const mat = this.buildGlyphMaterial(col, 'triangle', isLight, false);
    const m = new THREE.Mesh(this.quadGeo, mat);
    m.position.copy(pos);
    m.renderOrder = 42;
    this.group.add(m);
    this.ownedMaterials.push(mat);
  }

  /** 经外奇穴菱环标记 */
  private buildExtraMarker(pos: THREE.Vector3, _norm: THREE.Vector3, internal: boolean, isLight: boolean) {
    const col = new THREE.Color(isLight ? '#b83227' : '#f2c76b');
    const mat = this.buildGlyphMaterial(col, 'diamond', isLight, internal);
    const m = new THREE.Mesh(this.quadGeo, mat);
    m.position.copy(pos);
    m.renderOrder = 43;
    this.group.add(m);
    this.ownedMaterials.push(mat);
  }

  private buildGlyphMaterial(col: THREE.Color, shape: 'dot' | 'triangle' | 'diamond', isLight: boolean, alwaysOnTop: boolean): THREE.ShaderMaterial {
    const shapeCode = shape === 'triangle' ? 1.0 : shape === 'diamond' ? 2.0 : 0.0;
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: !alwaysOnTop,
      uniforms: {
        uColor: { value: col },
        uViewportSize: this.viewportUniform,
        uIsLight: { value: isLight ? 1.0 : 0.0 },
        uShape: { value: shapeCode },
        uWorldSize: { value: shape === 'dot' ? 0.018 : 0.028 },
      },
      vertexShader: `
        uniform vec2 uViewportSize;
        uniform float uWorldSize;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.z += 0.025;
          float pxPerUnit = (uViewportSize.y * projectionMatrix[1][1]) / (2.0 * max(0.1, -mv.z));
          float clampedPx = clamp(uWorldSize * pxPerUnit, 8.0, 20.0);
          mv.xy += position.xy * (clampedPx / pxPerUnit);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uColor;
        uniform float uIsLight;
        uniform float uShape;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          vec3 paper = uIsLight > 0.5 ? vec3(0.99, 0.98, 0.95) : vec3(0.08, 0.12, 0.12);
          if (uShape > 0.5 && uShape < 1.5) {
            // △ 空心等边三角（他经参照穴）
            vec2 q = vec2(abs(p.x), p.y + 0.18);
            float d = max(q.x * 0.866025 + q.y * 0.5, -q.y) - 0.52;
            if (d > 0.12) discard;
            float stroke = smoothstep(0.14, 0.02, abs(d));
            float fill = d < 0.0 ? 0.28 : 0.0;
            vec3 c = mix(paper, uColor, clamp(stroke + fill * 0.5, 0.0, 1.0));
            gl_FragColor = vec4(c, clamp(stroke * 0.96 + fill, 0.0, 0.96));
            return;
          }
          if (uShape >= 1.5) {
            // 经外奇穴：明晰菱形芯 + 素边外圈
            float md = abs(p.x) + abs(p.y);
            if (md > 0.92) discard;
            float core = smoothstep(0.62, 0.44, md);
            float rim = smoothstep(0.90, 0.62, md) * (1.0 - core);
            vec3 c = mix(paper, uIsLight > 0.5 ? uColor : min(vec3(2.0), uColor * 1.45), core);
            gl_FragColor = vec4(c, clamp(core * 0.96 + rim * 0.82, 0.0, 0.98));
            return;
          }
          float r = length(p);
          if (r > 0.85) discard;
          float core = smoothstep(0.55, 0.35, r);
          float rim = smoothstep(0.82, 0.52, r) * (1.0 - core);
          gl_FragColor = vec4(mix(paper, uColor, core), clamp(core * 0.92 + rim * 0.7, 0.0, 0.96));
        }
      `,
    });
  }

  /** 体内脏腑半透明 Fresnel 光腔 */
  private buildOrgan(key: string, isLight: boolean) {
    const org = this.tcm?.organs[key];
    if (!org) return;
    const base = new THREE.Color(org.color);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uColor: { value: base },
        uIsLight: { value: isLight ? 1.0 : 0.0 },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying vec3 vNormal;
        varying vec3 vView;
        uniform vec3 uColor;
        uniform float uIsLight;
        void main() {
          float f = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 1.7);
          float alpha = uIsLight > 0.5 ? (0.10 + 0.28 * f) : (0.12 + 0.34 * f);
          vec3 col = uIsLight > 0.5 ? uColor * 0.78 : uColor * (1.05 + f * 0.45);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.ownedMaterials.push(mat);

    for (const lobe of org.lobes) {
      const m = new THREE.Mesh(this.sphereGeo, mat);
      m.position.set(...lobe.pos);
      m.scale.set(...lobe.radii);
      m.renderOrder = 14;
      this.group.add(m);
    }
    this.framePoints.push(new THREE.Vector3(...org.position));
  }

  /** 3D 骨度与分寸括号标尺（支持直线体外括号与头顶弧线括号） */
  private buildBracket(spec: MeridianBracketSpec, idx: number, input: OverlayRenderInput, isLight: boolean) {
    const aNode = resolveTcmNode(this.data, this.tcm, spec.from, input.side, input.sidePref);
    const bNode = resolveTcmNode(this.data, this.tcm, spec.to, input.side, input.sidePref);
    if (!aNode || !bNode) return;
    const ac = nodeCentroid(aNode);
    const bc = nodeCentroid(bNode);
    const A = new THREE.Vector3(...ac.position);
    const B = new THREE.Vector3(...bc.position);
    const nA = new THREE.Vector3(...ac.normal).normalize();
    const nB = new THREE.Vector3(...bc.normal).normalize();

    const col = new THREE.Color(isLight ? '#b83227' : '#e8c66a');
    const lineMat = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.92, depthWrite: false });
    const extMat = new THREE.LineDashedMaterial({
      color: col,
      dashSize: 0.014,
      gapSize: 0.01,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    this.ownedMaterials.push(lineMat, extMat);

    const chord = B.clone().sub(A);
    const len = chord.length();
    if (len < 1e-4) return;

    const offset = spec.offset ?? Math.min(0.16, Math.max(0.065, len * 0.14));
    let midAnchor: THREE.Vector3;

    if (spec.style === 'arc') {
      // 沿头皮/轮廓拱起的弧线标尺（如前后发际 12 寸），确保拱顶明显越过颅顶不穿模
      const mid = A.clone().add(B).multiplyScalar(0.5);
      const liftDir = nA.clone().add(nB);
      if (liftDir.y < 0.35 && A.y > 1.8 && B.y > 1.8) liftDir.y = 1.0;
      if (liftDir.lengthSq() < 0.05) liftDir.set(0, 1, 0);
      liftDir.normalize();
      const ctrl = mid.clone().addScaledVector(liftDir, Math.max(0.52, len * 0.78));
      if (A.y > 1.8 && B.y > 1.8) {
        // 贝塞尔中点高度为 0.25*A.y + 0.5*ctrl.y + 0.25*B.y，须高于百会颅顶 (~2.85) + 留白
        const minCtrlY = 2 * (2.94 + offset) - 0.5 * (A.y + B.y);
        ctrl.y = Math.max(ctrl.y, minCtrlY);
      }
      const aOut = A.clone().addScaledVector(nA, offset * 0.85);
      const bOut = B.clone().addScaledVector(nB, offset * 0.85);
      const curve = new THREE.QuadraticBezierCurve3(aOut, ctrl, bOut);
      const pts = curve.getPoints(32);
      const arcGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const arcLine = new THREE.Line(arcGeo, lineMat);
      arcLine.renderOrder = 34;
      this.group.add(arcLine);
      this.ownedGeometries.push(arcGeo);

      const extGeo = new THREE.BufferGeometry().setFromPoints([A, aOut, B, bOut]);
      const ext = new THREE.LineSegments(extGeo, extMat);
      ext.computeLineDistances();
      ext.renderOrder = 33;
      this.group.add(ext);
      this.ownedGeometries.push(extGeo);

      midAnchor = curve.getPoint(0.5);
      this.framePoints.push(A.clone(), B.clone(), midAnchor.clone());
    } else {
      // 平行括号标尺：外法向为主、垂直于 AB
      const dir = chord.clone().normalize();
      const outDir = nA.clone().add(nB);
      // 胸腹/肢体纵尺略偏向身体外侧，避免挡住正中线或重叠
      const sideSign = Math.abs(A.x + B.x) > 0.12 ? Math.sign(A.x + B.x) : 1;
      if (Math.abs(dir.y) > 0.65) outDir.x += sideSign * 0.55;
      outDir.addScaledVector(dir, -outDir.dot(dir));
      if (outDir.lengthSq() < 1e-4) outDir.set(sideSign, 0, 0.5);
      outDir.normalize();

      const aOut = A.clone().addScaledVector(outDir, offset);
      const bOut = B.clone().addScaledVector(outDir, offset);
      const tick = outDir.clone().multiplyScalar(0.018);

      const mainGeo = new THREE.BufferGeometry().setFromPoints([
        aOut.clone().sub(tick), aOut, bOut, bOut.clone().sub(tick),
      ]);
      const mainLine = new THREE.Line(mainGeo, lineMat);
      mainLine.renderOrder = 34;
      this.group.add(mainLine);
      this.ownedGeometries.push(mainGeo);

      const extGeo = new THREE.BufferGeometry().setFromPoints([A, aOut, B, bOut]);
      const ext = new THREE.LineSegments(extGeo, extMat);
      ext.computeLineDistances();
      ext.renderOrder = 33;
      this.group.add(ext);
      this.ownedGeometries.push(extGeo);

      midAnchor = aOut.clone().add(bOut).multiplyScalar(0.5);
      this.framePoints.push(A.clone(), B.clone(), aOut.clone(), bOut.clone());
    }

    this.calloutAnchors.push({
      id: `br:${idx}:${spec.label}`,
      text: spec.label,
      kind: 'bracket',
      position: midAnchor,
      normal: new THREE.Vector3(0, 0, 1),
      internal: true,
    });
  }

  private clearObjects() {
    this.group.clear();
    for (const g of this.ownedGeometries) g.dispose();
    for (const m of this.ownedMaterials) m.dispose();
    this.ownedGeometries = [];
    this.ownedMaterials = [];
    this.animatedUniforms = [];
    this.knotMeshes = [];
    this.calloutAnchors = [];
    this.pickAnchors = [];
    this.framePoints = [];
  }
}
