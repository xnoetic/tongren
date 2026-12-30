import * as THREE from 'three';
import type { SceneTheme } from '../types.ts';
import { INK_OUTPUT, inkColor } from './ink.ts';
import { quadGeometry, setInstances } from './instances.ts';
import type { XrayUniforms } from './xray.ts';

const RADIAL = 12;
/** 沿线每隔多少放一圈顶点：虚段的圆头和箭头都靠它成形 */
const SPACING = 0.0065;

export interface Strand {
  curve: THREE.Curve<THREE.Vector3>;
  /** 从体表入里：起头接着体表的线，不收尖 */
  enters?: boolean;
  /** 出到体表还要接着走：末尾不画收束的箭头 */
  leaves?: boolean;
}

/** 站点圈的三种大小：所属脏腑、所络脏腑、路过部位 */
export type StationRank = 'own' | 'linked' | 'pass';
const RANK_VALUE: Record<StationRank, number> = { own: 2, linked: 1, pass: 0 };

export interface StrandStation {
  position: THREE.Vector3;
  rank: StationRank;
  /** 用 focus 点亮时认的编号，同一站的几处写同一个 */
  key?: number;
}

/** 讲到某一站时的涟漪：浅底朱红，深底鎏金，与选中的穴位一致 */
const glsl = (hex: string, gain = 1) => `vec3(${new THREE.Color(hex).multiplyScalar(gain).toArray().map((v) => v.toFixed(4)).join(', ')})`;
const RIPPLE_LIGHT = glsl('#b83227');
const RIPPLE_DARK = glsl('#e8c66a', 1.6);
/** 涟漪散到圈的几倍大 */
const RIPPLE_REACH = 2.5;
const RIPPLE_SECONDS = 2.2;

/** 体内线的颜色。暗底上靛、紫一类本来就暗的颜色提亮些，才压得住窗里的深色 */
export function strandColor(hex: string, ink: SceneTheme): THREE.Color {
  const color = inkColor(hex, ink);
  if (ink === 'light') return color;
  const luminance = color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722;
  return luminance < 0.3 ? color.lerp(new THREE.Color(1, 1, 1), (0.3 - luminance) / (1 - luminance)) : color;
}

/** 中心线上一圈圈顶点：position 存圆心，normal 存径向，粗细由顶点着色器按屏幕像素定 */
function strandGeometry(strands: readonly Strand[]): THREE.BufferGeometry {
  const centres: number[] = [];
  const radials: number[] = [];
  const arcs: number[] = [];
  const indices: number[] = [];
  const v = new THREE.Vector3();
  for (const { curve, enters, leaves } of strands) {
    const length = curve.getLength();
    const segments = Math.max(16, Math.ceil(length / SPACING));
    const frames = curve.computeFrenetFrames(segments, false);
    const base = centres.length / 3;
    const start = enters ? 1 : 0;
    const total = start + length + (leaves ? 1 : 0);
    for (let i = 0; i <= segments; i++) {
      const u = i / segments;
      const c = curve.getPointAt(u);
      for (let j = 0; j < RADIAL; j++) {
        const a = (j / RADIAL) * Math.PI * 2;
        v.copy(frames.normals[i]!).multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i]!, Math.sin(a));
        centres.push(c.x, c.y, c.z);
        radials.push(v.x, v.y, v.z);
        arcs.push(start + u * length, total, length);
        if (i === segments) continue;
        const p = base + i * RADIAL + j;
        const q = base + i * RADIAL + ((j + 1) % RADIAL);
        indices.push(p, q, p + RADIAL, q, q + RADIAL, p + RADIAL);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(centres, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(radials, 3));
  geometry.setAttribute('aArc', new THREE.Float32BufferAttribute(arcs, 3));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * 各遍共用：线宽先按世界尺寸，再夹到看得清又不臃肿的像素范围；
 * 深度压到人体前面的一小段里，体表不会挡住内线，内线之间仍按远近互相遮挡。
 */
const COMMON_FRAGMENT = `
  uniform vec3 uInk;
  uniform vec3 uWindow;
  uniform float uIsLight;
  uniform float uFade;
  uniform float uFaint;
  /** 本步的线随透视窗开合；其余步骤的淡线不开窗，浓淡固定 */
  float strandAlpha() { return uFaint > 0.0 ? uFaint : uFade; }
`;

const COMMON_VERTEX = `
  uniform vec2 uViewport;
  float pxPerUnit(float viewZ) { return uViewport.y * projectionMatrix[1][1] / (2.0 * max(0.1, -viewZ)); }
  /** 与身体中轴比较的远近：1 贴近读者，0 在背面 */
  float nearness(vec3 p) {
    float rel = (viewMatrix * vec4(p, 1.0)).z - (viewMatrix * vec4(0.0, p.y, 0.0, 1.0)).z;
    return clamp(0.5 + rel * 2.0, 0.0, 1.0);
  }
  vec4 inFront(vec4 clip, float viewZ) {
    clip.z = (-0.9 + 1.2 * clamp(-viewZ / 30.0, 0.0, 1.0)) * clip.w;
    return clip;
  }
`;

const STRAND_VERTEX = `
  attribute vec3 aArc;
  uniform float uTime;
  uniform float uHalo;
  uniform float uThread;
  uniform float uFaint;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vNear;
  ${COMMON_VERTEX}
  const float DASH = 0.092;
  const float HEAD = 0.074;
  /** 从 0 长到 1 的圆头，x 为走过圆头的比例 */
  float roundEnd(float x) {
    x = 1.0 - clamp(x, 0.0, 1.0);
    return sqrt(1.0 - x * x);
  }
  /** 实段、细丝、箭头相间：断续表示体内循行，箭头朝向气行的方向 */
  float strandWidth(float s, float len, float span) {
    float u = mod(s - uTime, DASH * 4.0) / DASH;
    float phase = fract(u);
    float w = mix(uThread, 1.0, min(roundEnd(phase / 0.12), roundEnd((0.68 - phase) / 0.12)));
    // 很短的支线只留末尾那支箭头，几支挤在一起反而看不出走向
    if (u > 3.0 && span > 0.36) {
      float along = (u - 3.0) * DASH;
      w = along < HEAD ? max(uThread, 2.5 * (1.0 - along / HEAD)) : uThread;
    }
    // 收尾处换成一支不动的箭头，指进最后一站
    float tail = len - s - 0.012;
    w = mix(uThread, w, smoothstep(HEAD, HEAD + 0.05, tail) * smoothstep(0.0, 0.05, s));
    if (tail < HEAD) w = max(0.0, 2.7 * tail / HEAD);
    return w;
  }
  void main() {
    vec4 centre = modelViewMatrix * vec4(position, 1.0);
    vNear = nearness((modelMatrix * vec4(position, 1.0)).xyz);
    float ppu = pxPerUnit(centre.z);
    float px = clamp(0.0115 * ppu, 1.45, 3.4) * mix(0.84, 1.10, vNear);
    // 其余步骤的线只留一根细丝：几条叠在一处时不和本步的箭头混在一起
    float width = uFaint > 0.0 ? 0.55 : strandWidth(aArc.x, aArc.y, aArc.z);
    float radius = (px * width + uHalo * step(0.001, width)) / ppu;
    vec4 mv = modelViewMatrix * vec4(position + normal * radius, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
    #ifndef TRUE_DEPTH
      gl_Position = inFront(gl_Position, mv.z);
    #endif
  }
`;

const STRAND_FRAGMENT = `
  ${COMMON_FRAGMENT}
  uniform float uHalo;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vNear;
  void main() {
    if (uHalo > 0.0) {
      gl_FragColor = vec4(uWindow, strandAlpha());
    } else {
      float facing = clamp(dot(normalize(vNormal), normalize(vView)), 0.0, 1.0);
      // 远处向底色靠一些，前后两股线并排时分得出先后
      vec3 ink = mix(uInk, uWindow, (1.0 - vNear) * mix(0.42, 0.34, uIsLight));
      ink *= mix(mix(0.62, 0.72, uIsLight), mix(1.30, 1.04, uIsLight), facing);
      gl_FragColor = vec4(ink, strandAlpha());
    }
    ${INK_OUTPUT}
  }
`;

const NODE_VERTEX = `
  attribute vec4 aCentre;
  attribute float aKey;
  uniform float uFocus;
  varying vec2 vPos;
  varying float vRank;
  varying float vPx;
  varying float vNear;
  varying float vFocus;
  ${COMMON_VERTEX}
  void main() {
    vec4 mv = modelViewMatrix * vec4(aCentre.xyz, 1.0);
    vNear = nearness((modelMatrix * vec4(aCentre.xyz, 1.0)).xyz);
    float ppu = pxPerUnit(mv.z);
    vRank = aCentre.w;
    // 所属的脏腑最大，所络的次之，路过的部位最小
    float base = clamp(0.0115 * ppu, 1.45, 3.4);
    vPx = base * (vRank > 1.5 ? 3.1 : vRank > 0.5 ? 2.7 : 1.9) + 2.0;
    vFocus = 1.0 - step(0.5, abs(aKey - uFocus));
    vPos = position.xy * vPx * mix(1.0, ${RIPPLE_REACH.toFixed(1)}, vFocus);
    mv.xy += vPos / ppu;
    // 往前让出圈的半径：远看时线加粗，不让的话线头会从圈里戳出来
    gl_Position = inFront(projectionMatrix * mv, mv.z + 0.03 + vPx / ppu);
  }
`;

const NODE_FRAGMENT = `
  ${COMMON_FRAGMENT}
  uniform float uRipple;
  varying vec2 vPos;
  varying float vRank;
  varying float vPx;
  varying float vNear;
  varying float vFocus;
  float ripple(float r, float t) {
    float at = vPx * mix(1.0, ${(RIPPLE_REACH - 0.1).toFixed(1)}, t);
    return (1.0 - smoothstep(0.6, 1.6, abs(r - at))) * (1.0 - t);
  }
  void main() {
    float r = length(vPos);
    float aa = max(0.6, fwidth(r));
    float outer = vPx - 1.6;
    float ring = max(1.3, outer * 0.30);
    float disc = 1.0 - smoothstep(outer - aa * 0.5, outer + aa * 0.5, r);
    float hollow = 1.0 - smoothstep(outer - ring - aa * 0.5, outer - ring + aa * 0.5, r);
    // 属：实心带一圈白；络：圈里一点；过路：空心圈
    float core = vRank > 1.5 ? 1.0 - smoothstep(outer - ring * 1.9 - aa, outer - ring * 1.9, r)
      : vRank > 0.5 ? 1.0 - smoothstep(outer * 0.34 - aa * 0.5, outer * 0.34 + aa * 0.5, r) : 0.0;
    float halo = 1.0 - smoothstep(vPx - 1.0, vPx, r);
    vec3 ink = mix(uInk, uWindow, (1.0 - vNear) * 0.22) * mix(1.15, 0.96, uIsLight);
    vec3 col = mix(uWindow, ink, clamp(disc * (1.0 - hollow) + core, 0.0, 1.0));
    float a = max(halo, disc);
    float wave = vFocus * max(ripple(r, fract(uRipple)), ripple(r, fract(uRipple + 0.5)));
    col = mix(mix(${RIPPLE_DARK}, ${RIPPLE_LIGHT}, uIsLight), col, a);
    a = max(a, wave);
    if (a < 0.02) discard;
    gl_FragColor = vec4(col, a * strandAlpha());
    ${INK_OUTPUT}
  }
`;

/**
 * 一组同色的体内线：带描边的虚管，交叉处近的压住远的，箭头指明走向；每一站画一个圈。
 * 本经的体内循行、图例里的经别与支脉入里的一段、丹道的河车与关窍，都用它画。
 */
export class StrandBundle {
  public readonly group = new THREE.Group();

  private readonly uniforms;
  /** 描边与站点圈，淡线不画 */
  private readonly trims: THREE.Mesh[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.ShaderMaterial[] = [];

  /** solid 为真时画成等宽的实线，只留箭头：用来区分经别的一虚一实，也用于丹道的流光连线 */
  constructor(shared: XrayUniforms, strands: readonly Strand[], stations: readonly StrandStation[], solid = false) {
    this.uniforms = {
      ...shared,
      uInk: { value: new THREE.Color() },
      uFaint: { value: 0 },
      uThread: { value: solid ? 1 : 0.34 },
      uFocus: { value: -1 },
      uRipple: { value: 0 },
    };
    if (strands.length) {
      const tubes = strandGeometry(strands);
      this.geometries.push(tubes);
      // 描边用外扩壳的背面：总在自己的线后面，却能压住更远的线
      this.trims.push(this.tube(tubes, 1.5, 15, { side: THREE.BackSide }));
      this.tube(tubes, 0, 15.1);
      // 圈也画完后，把压到前面的深度换回真实位置，后画的体表线与穴位才能照常盖在内线上
      this.tube(tubes, 1.5, 15.3, { colorWrite: false, depthFunc: THREE.AlwaysDepth, defines: { TRUE_DEPTH: '' } });
    }
    if (stations.length) {
      const nodes = quadGeometry();
      setInstances(nodes, stations.map((s, i) => ({ key: i, ...s })), {
        aCentre: [4, (s) => [...s.position.toArray(), RANK_VALUE[s.rank]]],
        aKey: [1, (s) => [s.key]],
      });
      this.geometries.push(nodes);
      // 圈的边缘是半透明的，不写深度，免得给后画的穴位留一圈缺口
      this.trims.push(this.place(nodes, 15.2, { depthWrite: false, vertexShader: NODE_VERTEX, fragmentShader: NODE_FRAGMENT, uniforms: this.uniforms }));
    }
  }

  private tube(geometry: THREE.BufferGeometry, halo: number, order: number, options: THREE.ShaderMaterialParameters = {}) {
    return this.place(geometry, order, {
      vertexShader: STRAND_VERTEX,
      fragmentShader: STRAND_FRAGMENT,
      uniforms: { ...this.uniforms, uHalo: { value: halo } },
      ...options,
    });
  }

  private place(geometry: THREE.BufferGeometry, order: number, options: THREE.ShaderMaterialParameters) {
    const material = new THREE.ShaderMaterial({ transparent: true, toneMapped: false, ...options });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    this.materials.push(material);
    this.group.add(mesh);
    return mesh;
  }

  public setLook(color: THREE.Color, faint = false) {
    this.uniforms.uInk.value.copy(color);
    this.uniforms.uFaint.value = faint ? 0.34 : 0;
    for (const mesh of this.trims) mesh.visible = !faint;
  }

  /** 点亮某一站，null 为都不点；timeSec 推着涟漪往外走，不动时停在半途 */
  public focus(key: number | null, timeSec = 0) {
    this.uniforms.uFocus.value = key ?? -1;
    this.uniforms.uRipple.value = (0.3 + timeSec / RIPPLE_SECONDS) % 1;
  }

  public dispose() {
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
  }
}
