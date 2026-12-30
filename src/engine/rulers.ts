import * as THREE from 'three';
import type { SceneTheme } from '../types.ts';
import { INK_OUTPUT } from './ink.ts';
import { quadGeometry, setInstances } from './instances.ts';
import type { SurfaceIndex } from './surface.ts';

export interface RulerSegment {
  from: THREE.Vector3;
  to: THREE.Vector3;
  dashed?: boolean;
}

export interface RulerEnds {
  a: THREE.Vector3;
  b: THREE.Vector3;
  normalA: THREE.Vector3;
  normalB: THREE.Vector3;
}

export interface Ruler {
  segments: RulerSegment[];
  /** 尺寸写在这里 */
  middle: THREE.Vector3;
  /** 取景要包住的点 */
  extent: THREE.Vector3[];
}

/** 尺端的短横，沿 across 方向 */
function tick(at: THREE.Vector3, across: THREE.Vector3): RulerSegment {
  return { from: at.clone().addScaledVector(across, -0.018), to: at.clone().addScaledVector(across, 0.018) };
}

/** 体外的平行括号：两端各引一条虚线到尺上 */
export function straightRuler({ a, b, normalA, normalB }: RulerEnds, offset?: number | null): Ruler {
  const direction = b.clone().sub(a);
  const length = direction.length();
  direction.divideScalar(length);
  const away = offset ?? THREE.MathUtils.clamp(length * 0.14, 0.065, 0.16);

  const outward = normalA.clone().add(normalB);
  // 胸腹与肢体的纵尺略偏向外侧，不挡正中线
  const sideSign = Math.abs(a.x + b.x) > 0.12 ? Math.sign(a.x + b.x) : 1;
  if (Math.abs(direction.y) > 0.65) outward.x += sideSign * 0.55;
  outward.addScaledVector(direction, -outward.dot(direction));
  if (outward.lengthSq() < 1e-4) outward.set(sideSign, 0, 0.5);
  outward.normalize();

  const from = a.clone().addScaledVector(outward, away);
  const to = b.clone().addScaledVector(outward, away);
  return {
    segments: [{ from: a, to: from, dashed: true }, { from: b, to, dashed: true }, { from, to }, tick(from, outward), tick(to, outward)],
    middle: from.clone().add(to).multiplyScalar(0.5),
    extent: [a, b, from, to],
  };
}

/** 沿头皮量的弧尺，如前后发际之间的 12 寸。与皮肤隔开一段、随它弯，相邻几段首尾相接 */
export function arcRuler({ a, b, normalA, normalB }: RulerEnds, surface: SurfaceIndex, offset?: number | null): Ruler {
  const away = offset ?? 0.1;
  const top = normalA.clone().add(normalB);
  // 一前一后的两端要从头顶上翻过去
  if (normalA.dot(normalB) < 0) top.y += 1;
  top.normalize();
  const crown = a.clone().add(b).multiplyScalar(0.5).addScaledVector(top, a.distanceTo(b) * 0.5);
  surface.snap(crown, top);
  const { points, normals } = surface.trace([a, crown, b], [normalA, top, normalB], true);
  const outer = points.map((p, i) => p.clone().addScaledVector(normals[i]!, away));
  const last = outer.length - 1;
  const middle = outer[Math.round(last / 2)]!;
  return {
    segments: [
      { from: a, to: outer[0]!, dashed: true },
      { from: b, to: outer[last]!, dashed: true },
      ...outer.slice(1).map((p, i) => ({ from: outer[i]!, to: p })),
      tick(outer[0]!, normals[0]!),
      tick(outer[last]!, normals[last]!),
    ],
    middle,
    extent: [a, b, outer[0]!, middle, outer[last]!],
  };
}

const VERTEX = `
  attribute vec3 aFrom;
  attribute vec3 aTo;
  attribute float aDashed;
  uniform vec2 uViewport;
  varying float vAcross;
  varying float vAlong;
  varying float vDashed;
  const float HALF = 2.6;
  void main() {
    vec4 a = projectionMatrix * modelViewMatrix * vec4(aFrom, 1.0);
    vec4 b = projectionMatrix * modelViewMatrix * vec4(aTo, 1.0);
    vec2 toPx = uViewport * 0.5;
    vec2 run = (b.xy / b.w - a.xy / a.w) * toPx;
    float len = length(run);
    vec2 dir = len > 0.01 ? run / len : vec2(1.0, 0.0);
    float along = position.x * 0.5 + 0.5;
    vec4 p = mix(a, b, along);
    vAcross = position.y * HALF;
    vAlong = along * len;
    vDashed = aDashed;
    p.xy += vec2(-dir.y, dir.x) * vAcross / toPx * p.w;
    gl_Position = p;
  }
`;

const FRAGMENT = `
  uniform vec3 uInk;
  uniform vec3 uPaper;
  uniform float uBehind;
  varying float vAcross;
  varying float vAlong;
  varying float vDashed;
  void main() {
    float d = abs(vAcross);
    float width = mix(0.85, 0.6, vDashed);
    float core = clamp(width + 0.5 - d, 0.0, 1.0);
    // 两侧各衬一丝纸色，压在人偶身上也看得清
    float casing = clamp(width + 1.4 - d, 0.0, 1.0) * 0.85;
    if (vDashed > 0.5 && mod(vAlong, 7.0) > 4.2) discard;
    float alpha = max(core, casing) * mix(1.0, 0.5, uBehind);
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(mix(uPaper, uInk, core), alpha);
    ${INK_OUTPUT}
  }
`;

/**
 * 骨度与分寸的标尺。线宽按像素给，浏览器自带的线只有一个设备像素宽。
 * 尺寸的文字总是标着，所以被手臂或躯干挡住的一段也要看得出来：减半画淡。
 */
export class RulerLines {
  public readonly group = new THREE.Group();
  private readonly geometry = quadGeometry();
  private readonly colors = { uInk: { value: new THREE.Color() }, uPaper: { value: new THREE.Color() } };
  private readonly materials: THREE.ShaderMaterial[];

  constructor(viewport: { value: THREE.Vector2 }) {
    this.materials = [false, true].map(
      (behind) =>
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          depthFunc: behind ? THREE.GreaterDepth : THREE.LessEqualDepth,
          toneMapped: false,
          side: THREE.DoubleSide,
          vertexShader: VERTEX,
          fragmentShader: FRAGMENT,
          uniforms: { uViewport: viewport, ...this.colors, uBehind: { value: behind ? 1 : 0 } },
        }),
    );
    for (const material of this.materials) {
      const mesh = new THREE.Mesh(this.geometry, material);
      mesh.renderOrder = 34;
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
    this.group.visible = false;
  }

  /** 标尺画在人偶外面，颜色跟着页面明暗走 */
  public set(segments: readonly RulerSegment[], theme: SceneTheme) {
    this.group.visible = segments.length > 0;
    this.colors.uInk.value.set(theme === 'light' ? '#b83227' : '#e8c66a');
    this.colors.uPaper.value.set(theme === 'light' ? '#fdfcf9' : '#101a1d');
    setInstances(this.geometry, segments, {
      aFrom: [3, (s) => s.from.toArray()],
      aTo: [3, (s) => s.to.toArray()],
      aDashed: [1, (s) => [s.dashed ? 1 : 0]],
    });
  }

  public dispose() {
    this.geometry.dispose();
    for (const material of this.materials) material.dispose();
  }
}
