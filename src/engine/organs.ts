import * as THREE from 'three';
import type { SceneTheme, TcmAtlasData } from '../types.ts';
import { INK_OUTPUT } from './ink.ts';
import { organForm, organMeshSteps, type OrganKind, type OrganMesh } from './organ-forms.ts';
import type { WindowSpot, XrayLayer } from './xray.ts';

/**
 * 深度压到人体前面、体内线后面的一小段里：体表挡不住脏腑，线总在脏腑上面。
 * 带 TRUE_DEPTH 的一遍再把真实深度写回去，后画的体表线与穴位照常盖在上面。
 */
const ORGAN_VERTEX = `
  attribute float aOpen;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vOpen;
  varying vec3 vWorld;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    vNormal = normalMatrix * normal;
    vView = -mv.xyz;
    vOpen = aOpen;
    gl_Position = projectionMatrix * mv;
    #ifndef TRUE_DEPTH
      gl_Position.z = (0.35 + 0.6 * clamp(-mv.z / 30.0, 0.0, 1.0)) * gl_Position.w;
    #endif
  }
`;

const ORGAN_FRAGMENT = `
  uniform vec3 uColor;
  uniform float uLevel;
  uniform float uIsLight;
  uniform float uFade;
  uniform sampler2D uMask;
  uniform vec2 uMaskTexel;
  uniform float uTime;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vOpen;
  varying vec3 vWorld;
  float hash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
  float noise(vec3 p) {
    vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vView);
    float facing = clamp(dot(n, v), 0.0, 1.0);
    float seen = uLevel * uFade * texture2D(uMask, gl_FragCoord.xy * uMaskTexel).r;
    #ifdef MIST
      // 雾：中间浓，到边上散尽，里面有缓缓上行的云絮
      vec3 drift = vWorld * 9.0 - vec3(0.0, uTime * 5.0, 0.0);
      float wisp = noise(drift) * 0.65 + noise(drift * 2.3 + 4.7) * 0.35;
      float density = pow(facing, 1.7) * mix(0.68, 1.22, smoothstep(0.18, 0.82, wisp));
      gl_FragColor = vec4(uColor * mix(1.15, 0.82, uIsLight), seen * min(0.86, 0.72 * density));
    #else
      vec3 key = normalize((viewMatrix * vec4(-0.35, 0.60, 0.71, 0.0)).xyz);
      float lit = clamp((dot(n, key) + 0.55) / 1.55, 0.0, 1.0);
      float edge = pow(1.0 - facing, 2.0);
      // 沟缝压暗，盘绕与分叶才看得清
      vec3 col = uColor * mix(0.44, 1.10, lit) * mix(0.42, 1.0, vOpen);
      col *= mix(1.0, mix(1.0, 0.62, edge), uIsLight);
      col += uColor * edge * (1.0 - uIsLight) * 0.55;
      float gloss = pow(clamp(dot(n, normalize(key + v)), 0.0, 1.0), 36.0) * vOpen;
      col += gloss * mix(0.22, 0.30, uIsLight);
      gl_FragColor = vec4(col, seen * mix(CENTRE, 0.96, edge));
    #endif
    // 明景直接画到屏幕，混色按显示值算，亮的脏腑压在深铜上会发虚；暗景按线性光混，没有这回事
    float direct = step(0.6, linearToOutputTexel(vec4(0.5)).r);
    gl_FragColor.a = mix(gl_FragColor.a, sqrt(gl_FragColor.a), direct * (1.0 - uIsLight));
    ${INK_OUTPUT}
  }
`;

/** 画的先后：膜包在脏腑外面，雾盖在最上面 */
const ORDER: Record<OrganKind, number> = { solid: 14, shell: 14.2, mist: 14.4 };
const SETTLE_ORDER = 14.9;

/** 同一页的几张图共用算好的网格 */
const sharedMeshes = new Map<string, OrganMesh>();

/** 沿表面每隔一段放一个圆斑，窗口的形状就跟着脏腑走 */
function spotsOver({ positions }: OrganMesh, weight: number): WindowSpot[] {
  const spacing = 0.06;
  const spots = new Map<string, WindowSpot>();
  for (let i = 0; i < positions.length; i += 3) {
    const p = new THREE.Vector3(positions[i], positions[i + 1], positions[i + 2]);
    const key = p.toArray().map((v) => Math.floor(v / spacing)).join();
    if (!spots.has(key)) spots.set(key, { position: p, radius: 0.17, weight });
  }
  return [...spots.values()];
}

interface OrganRecord {
  group: THREE.Group;
  materials: THREE.ShaderMaterial[];
  geometry: THREE.BufferGeometry;
  mesh: OrganMesh;
  level: { value: number };
  color: { value: THREE.Color };
  goal: number;
  window: THREE.Mesh | null;
}

/** 透视窗里的脏腑：半透明的实体，看得出形状，又不抢过体内线 */
export class OrgansSystem {
  public readonly group = new THREE.Group();

  private tcm: TcmAtlasData | null = null;
  private wanted: ReadonlyMap<string, number> = new Map();
  private readonly records = new Map<string, OrganRecord>();
  private readonly jobs = new Map<string, Generator<void, OrganMesh>>();
  private lastTime = -1;

  constructor(
    private readonly xray: XrayLayer,
    private readonly reducedMotion: boolean,
    private ink: SceneTheme,
  ) {
    this.group.name = 'OrgansSystem';
  }

  public setTcmData(tcm: TcmAtlasData | null) {
    this.clear();
    this.tcm = tcm;
    this.show(this.wanted);
  }

  public setInk(ink: SceneTheme) {
    this.ink = ink;
    for (const [key, record] of this.records) this.paint(key, record);
  }

  /** 要露出哪些脏腑，各露多清楚（0..1） */
  public show(wanted: ReadonlyMap<string, number>) {
    this.wanted = wanted;
    for (const [key, record] of this.records) this.aim(record, wanted.get(key) ?? 0);
    for (const key of [...this.jobs.keys()]) if (!wanted.has(key)) this.jobs.delete(key);
    for (const key of wanted.keys()) {
      const organ = this.tcm?.organs[key];
      if (!organ || this.records.has(key) || this.jobs.has(key)) continue;
      const mesh = sharedMeshes.get(this.shareKey(key));
      if (mesh) this.build(key, mesh);
      else this.jobs.set(key, organMeshSteps(organForm(key, organ.lobes)));
    }
  }

  private shareKey(key: string) {
    return key + JSON.stringify(this.tcm!.organs[key]!.lobes);
  }

  private aim(record: OrganRecord, goal: number) {
    if (record.goal === goal) return;
    record.goal = goal;
    if (record.window) this.xray.remove(record.window);
    record.window = goal > 0 ? this.xray.add(spotsOver(record.mesh, 0.78 + 0.22 * goal)) : null;
  }

  private build(key: string, mesh: OrganMesh) {
    const organ = this.tcm!.organs[key]!;
    const { kind } = organForm(key, organ.lobes);
    const geometry = new THREE.BufferGeometry();
    // 网格由几张图共用，挪动原点前先复制一份
    geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions.slice(), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
    geometry.setAttribute('aOpen', new THREE.BufferAttribute(mesh.openness, 1));
    geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    // 远近排序看的是网格原点，所以把原点放到脏腑中心
    geometry.computeBoundingBox();
    const centre = geometry.boundingBox!.getCenter(new THREE.Vector3());
    geometry.translate(-centre.x, -centre.y, -centre.z);

    const record: OrganRecord = {
      group: new THREE.Group(), materials: [], geometry, mesh,
      level: { value: 0 }, color: { value: new THREE.Color() }, goal: 0, window: null,
    };
    const { uIsLight, uFade, uMask, uMaskTexel, uTime } = this.xray.uniforms;
    const pass = (order: number, options: THREE.ShaderMaterialParameters) => {
      const material = new THREE.ShaderMaterial({
        transparent: true,
        toneMapped: false,
        vertexShader: ORGAN_VERTEX,
        fragmentShader: ORGAN_FRAGMENT,
        uniforms: { uColor: record.color, uLevel: record.level, uIsLight, uFade, uMask, uMaskTexel, uTime },
        ...options,
        defines: { CENTRE: kind === 'shell' ? '0.16' : '0.62', ...(kind === 'mist' ? { MIST: '' } : {}), ...options.defines },
      });
      const part = new THREE.Mesh(geometry, material);
      part.position.copy(centre);
      part.renderOrder = order;
      record.materials.push(material);
      record.group.add(part);
    };
    // 先写深度再着色：透明的脏腑只露最前面一层，里面的面不透出来
    pass(ORDER[kind], { colorWrite: false });
    pass(ORDER[kind], { depthWrite: false });
    pass(SETTLE_ORDER, { colorWrite: false, depthFunc: THREE.AlwaysDepth, defines: { TRUE_DEPTH: '' } });

    this.records.set(key, record);
    this.group.add(record.group);
    this.paint(key, record);
    this.aim(record, this.wanted.get(key) ?? 0);
  }

  private paint(key: string, record: OrganRecord) {
    const color = record.color.value.set(this.tcm!.organs[key]!.color);
    if (this.ink === 'dark') return;
    // 浅底上沉一档、鲜一点，不然和窗里的底色分不开
    const { h, s, l } = color.getHSL({ h: 0, s: 0, l: 0 });
    color.setHSL(h, Math.min(0.9, s * 1.35), l * 0.9);
  }

  private runJobs(budgetMs: number) {
    const until = performance.now() + budgetMs;
    for (const [key, job] of this.jobs) {
      while (performance.now() < until) {
        const step = job.next();
        if (!step.done) continue;
        this.jobs.delete(key);
        sharedMeshes.set(this.shareKey(key), step.value);
        this.build(key, step.value);
        break;
      }
      if (performance.now() >= until) return;
    }
  }

  public update(timeSec: number) {
    const dt = this.lastTime < 0 ? 0 : Math.max(0, timeSec - this.lastTime);
    this.lastTime = timeSec;
    // 按一帧三分之一的时间算：快机器上不掉帧，慢机器上也不至于等上十几秒
    this.runJobs(Math.min(40, Math.max(6, dt * 330)));
    this.settle(this.reducedMotion ? 1 : 1 - Math.exp(-Math.min(0.1, dt) * 7));
  }

  /** 画面暂停时补画一帧用：没做完的做完，浓淡直接到位 */
  public finish() {
    this.runJobs(Infinity);
    this.settle(1);
  }

  private settle(share: number) {
    for (const { level, goal, group } of this.records.values()) {
      level.value += (goal - level.value) * share;
      if (Math.abs(goal - level.value) < 0.005) level.value = goal;
      group.visible = level.value > 0;
    }
  }

  private clear() {
    this.jobs.clear();
    for (const { group, materials, geometry, window } of this.records.values()) {
      this.group.remove(group);
      for (const material of materials) material.dispose();
      geometry.dispose();
      if (window) this.xray.remove(window);
    }
    this.records.clear();
  }

  public dispose() {
    this.clear();
  }
}
