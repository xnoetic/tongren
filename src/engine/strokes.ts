import * as THREE from 'three';
import type { SceneTheme } from '../types.ts';
import { INK_OUTPUT } from './ink.ts';
import type { SurfaceIndex, SurfacePath } from './surface.ts';

/**
 * 管子的粗细以世界尺寸为准，看全身时按最少像素数撑住，不缩成一根断断续续的细丝。
 * 撑粗的那部分有半边在皮肤里，深度往镜头方向让出一个线宽，斜着看也不会被皮肤吃掉一边。
 */
const STROKE_VERTEX = `
  uniform vec2 uViewport;
  uniform float uRadius;
  uniform float uMinPx;
  uniform float uGrowPx;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vRadius;
  varying float vGrow;
  void main() {
    vUv = uv;
    vNormal = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float ppu = uViewport.y * projectionMatrix[1][1] / (2.0 * max(0.1, -mv.z));
    vGrow = uGrowPx / ppu;
    vRadius = max(uRadius, uMinPx / ppu) + vGrow;
    mv.xyz += vNormal * (vRadius - uRadius);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
    vec4 lifted = projectionMatrix * vec4(mv.xy, mv.z + vRadius, 1.0);
    gl_Position.z = lifted.z / lifted.w * gl_Position.w;
  }
`;

/** uDash 为一段实线与一个周期的长度，周期为 0 即连续线。facing 越小离管子边缘越近，段头据此修圆 */
const DASH = `
  uniform float uLength;
  uniform vec2 uDash;
  varying float vRadius;
  varying float vGrow;
  void dashOut(float s, float facing) {
    if (uDash.y <= 0.0) return;
    float fromMiddle = abs(mod(s, uDash.y) - uDash.x * 0.5);
    fromMiddle = min(fromMiddle, uDash.y - fromMiddle);
    if (fromMiddle > uDash.x * 0.5 + vGrow - vRadius * (1.0 - facing)) discard;
  }
`;

const LINE_FRAGMENT = `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vView;
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uSpeed;
  uniform float uBrightness;
  uniform float uAlpha;
  uniform float uBloom;
  uniform float uIsLight;
  ${DASH}
  void main() {
    float s = vUv.x * uLength;
    float facing = clamp(dot(normalize(vNormal), normalize(vView)), 0.0, 1.0);
    dashOut(s, facing);
    // 流光拖着长尾，头部修圆
    float along = fract(s / 0.36 - uTime * uSpeed);
    float pulse = 1.35 * pow(along, 6.0) * (1.0 - smoothstep(0.92, 1.0, along));
    if (uIsLight > 0.5) {
      // 流光只把本色提亮：掺白会接近肤色，看上去像线断了
      vec3 col = uColor * mix(0.62, 1.12, facing) * (1.0 + 1.5 * pulse * uBrightness);
      gl_FragColor = vec4(col, uAlpha);
    } else {
      vec3 core = uColor * (uBrightness + pulse * 1.55 * uBrightness) * mix(0.70, 1.06, facing);
      gl_FragColor = vec4(min(vec3(2.2), core * uBloom), uAlpha);
    }
    ${INK_OUTPUT}
  }
`;

const FLAT_FRAGMENT = `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vView;
  uniform vec3 uColor;
  uniform float uAlpha;
  ${DASH}
  void main() {
    dashOut(vUv.x * uLength, clamp(dot(normalize(vNormal), normalize(vView)), 0.0, 1.0));
    gl_FragColor = vec4(uColor, uAlpha);
    ${INK_OUTPUT}
  }
`;

export interface StrokeLook {
  color: THREE.Color;
  ink: SceneTheme;
  alpha: number;
  brightness: number;
  bloom: number;
  /** 流光速度，0 为不流动 */
  speed: number;
  /** 看全身时线的最小半径（像素） */
  minPx: number;
  /** 亮色线外面的深色描边 */
  edge: number;
  /** 被身体挡住的一段留多深的淡影 */
  ghost: number;
}

export interface StrokeOptions {
  /** 几何的 uv.x 走完一遍对应的长度；uv.x 本身就是弧长时填 1 */
  length: number;
  radius: number;
  viewport: { value: THREE.Vector2 };
  time: { value: number };
  dash?: readonly [solid: number, gap: number];
  order: number;
}

/** 体表的一根线：深色描边、主线、被身体挡住时的淡影三层 */
export class Stroke {
  public readonly group = new THREE.Group();
  private readonly materials: Record<'edge' | 'line' | 'ghost', THREE.ShaderMaterial>;
  private readonly meshes: Record<'edge' | 'line' | 'ghost', THREE.Mesh>;
  private readonly geometry: THREE.BufferGeometry;
  private look: StrokeLook | null = null;
  private readonly veil = new THREE.Color();

  constructor(geometry: THREE.BufferGeometry, { length, radius, viewport, time, dash, order }: StrokeOptions) {
    this.geometry = geometry;
    // 三层共用一份最小像素数，换当前经脉时一起变
    const shared = {
      uViewport: viewport,
      uRadius: { value: radius },
      uMinPx: { value: 1 },
      uLength: { value: length },
      uDash: { value: dash ? new THREE.Vector2(dash[0], dash[0] + dash[1]) : new THREE.Vector2() },
    };
    const material = (fragmentShader: string, uniforms: Record<string, { value: unknown }>, depthFunc: THREE.DepthModes = THREE.LessEqualDepth) =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthFunc,
        toneMapped: false,
        vertexShader: STROKE_VERTEX,
        fragmentShader,
        uniforms: { ...shared, uAlpha: { value: 1 }, uColor: { value: new THREE.Color() }, uGrowPx: { value: 0 }, ...uniforms },
      });
    this.materials = {
      edge: material(FLAT_FRAGMENT, { uGrowPx: { value: 1.1 } }),
      line: material(LINE_FRAGMENT, { uTime: time, uSpeed: { value: 0 }, uBrightness: { value: 1 }, uBloom: { value: 1 }, uIsLight: { value: 0 } }),
      ghost: material(FLAT_FRAGMENT, {}, THREE.GreaterDepth),
    };
    this.materials.edge.uniforms['uColor']!.value.set('#0b0806');
    const place = (part: 'edge' | 'line' | 'ghost', at: number) => {
      const mesh = new THREE.Mesh(geometry, this.materials[part]);
      mesh.renderOrder = at;
      this.group.add(mesh);
      return mesh;
    };
    this.meshes = { edge: place('edge', order - 1), line: place('line', order), ghost: place('ghost', order + 1) };
  }

  public setLook(look: StrokeLook) {
    const isLight = look.ink === 'light';
    const { edge, line, ghost } = this.materials;
    const set = (material: THREE.ShaderMaterial, name: string, value: number) => {
      material.uniforms[name]!.value = value;
    };
    line.uniforms['uColor']!.value.copy(look.color);
    set(line, 'uIsLight', isLight ? 1 : 0);
    set(line, 'uAlpha', look.alpha);
    set(line, 'uBrightness', look.brightness);
    set(line, 'uBloom', look.bloom);
    set(line, 'uSpeed', look.speed);
    // 三层共用的那一份
    set(line, 'uMinPx', look.minPx);

    set(edge, 'uAlpha', isLight ? 0 : look.edge);
    this.meshes.edge.visible = !isLight && look.edge > 0;

    const veil = look.color.clone().lerp(new THREE.Color(isLight ? '#2f3a38' : '#9ff3e6'), isLight ? 0.35 : 0.45);
    this.veil.copy(isLight ? veil : veil.multiplyScalar(0.18));
    ghost.blending = isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
    this.look = look;
    this.setReveal(0);
  }

  /** 被身体挡住的一段画多清楚：0 是淡影，1 接近露在外面的样子 */
  public setReveal(amount: number) {
    if (!this.look) return;
    const { color, ghost } = this.look;
    const { uColor, uAlpha } = this.materials.ghost.uniforms;
    uColor!.value.copy(this.veil).lerp(color, amount);
    uAlpha!.value = ghost + (0.62 - ghost) * amount;
    this.meshes.ghost.visible = uAlpha!.value > 0;
  }

  public dispose() {
    this.geometry.dispose();
    for (const material of Object.values(this.materials)) material.dispose();
  }
}

const TUBE_SIDES = 7;

/** 沿贴面折线扫出的细管，uv.x 为弧长。截面的朝向取自体表法向，转弯处不会拧 */
export function surfaceTube({ points, normals, lengths }: SurfacePath, radius: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const outward: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const v = new THREE.Vector3();
  const last = points.length - 1;
  points.forEach((point, i) => {
    tangent.copy(points[Math.min(last, i + 1)]!).sub(points[Math.max(0, i - 1)]!).normalize();
    side.crossVectors(tangent, normals[i]!).normalize();
    up.crossVectors(side, tangent).normalize();
    for (let j = 0; j <= TUBE_SIDES; j++) {
      const a = (j / TUBE_SIDES) * Math.PI * 2;
      v.copy(up).multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a));
      outward.push(v.x, v.y, v.z);
      // 管心抬到皮肤外一点，露出大半圈
      v.multiplyScalar(radius).add(point).addScaledVector(normals[i]!, radius * 0.7);
      positions.push(v.x, v.y, v.z);
      uvs.push(lengths[i]!, j / TUBE_SIDES);
      if (i === last || j === TUBE_SIDES) continue;
      const p = i * (TUBE_SIDES + 1) + j;
      const q = p + TUBE_SIDES + 1;
      indices.push(p, p + 1, q, q, p + 1, q + 1);
    }
  });
  return meshGeometry(positions, outward, uvs, indices);
}

const RIBBON_COLUMNS = 7;

/** 贴着皮肤起伏的宽带，每个顶点都落在体表上。halfWidth 按走过的比例（0..1）给出半宽 */
export function surfaceRibbon(
  { points, normals, lengths }: SurfacePath,
  surface: SurfaceIndex,
  halfWidth: (t: number) => number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const outward: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const last = points.length - 1;
  const total = lengths[last]! || 1;
  points.forEach((point, i) => {
    tangent.copy(points[Math.min(last, i + 2)]!).sub(points[Math.max(0, i - 2)]!).normalize();
    side.crossVectors(tangent, normals[i]!).normalize();
    const half = halfWidth(lengths[i]! / total);
    for (let j = 0; j < RIBBON_COLUMNS; j++) {
      const across = (j / (RIBBON_COLUMNS - 1)) * 2 - 1;
      const p = point.clone().addScaledVector(side, across * half);
      const n = normals[i]!.clone();
      surface.snap(p, n);
      p.addScaledVector(n, 0.005);
      positions.push(p.x, p.y, p.z);
      outward.push(n.x, n.y, n.z);
      uvs.push(lengths[i]!, across);
      if (i === last || j === RIBBON_COLUMNS - 1) continue;
      const a = i * RIBBON_COLUMNS + j;
      const b = a + RIBBON_COLUMNS;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  });
  return meshGeometry(positions, outward, uvs, indices);
}

function meshGeometry(positions: number[], normals: number[], uvs: number[], indices: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

const RIBBON_FRAGMENT = `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vKey;
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uLength;
  uniform float uAlpha;
  uniform float uIsLight;
  uniform float uFibers;
  uniform float uActive;
  /** 一排纤维的明暗，略有起伏；远处一像素盖过一根时收平，免得闪 */
  float fibres(float across, float sway, float amount) {
    float f = 0.5 + 0.5 * cos((across + amount * sin(sway)) * 6.2831853);
    return mix(f, 0.5, smoothstep(0.24, 0.55, fwidth(across)));
  }
  void main() {
    float s = vUv.x;
    float inset = 1.0 - abs(vUv.y);
    // 顺着走向的纤维分两层：远看是几股，近看每股里还有细丝
    float strands = fibres(vUv.y * uFibers, s * 9.0 + vUv.y * 3.0, 0.10);
    float threads = fibres(vUv.y * uFibers * 4.3 + 0.37, s * 23.0 + vUv.y * 9.0, 0.16);
    float lit = 0.80 + 0.34 * dot(normalize(vNormal), normalize(vKey));
    vec3 col = uColor * mix(0.70, 1.20, strands) * mix(0.84, 1.14, threads) * mix(0.62, 1.0, smoothstep(0.0, 0.42, inset)) * lit;
    // 流光头尾都是软的，宽带上才不会显出一道道横断面
    float along = fract(s / 0.62 - uTime * 0.22);
    float pulse = uActive * smoothstep(0.15, 0.80, along) * (1.0 - smoothstep(0.80, 1.0, along));
    col *= 1.0 + 0.42 * pulse;
    float ends = smoothstep(0.0, 0.035, s) * smoothstep(0.0, 0.035, uLength - s);
    float alpha = uAlpha * smoothstep(0.0, 0.16, inset) * ends * mix(0.84, 1.0, strands);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(min(vec3(2.0), col), alpha);
    ${INK_OUTPUT}
  }
`;

const RIBBON_VERTEX = `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vKey;
  void main() {
    vUv = uv;
    vNormal = normalize(normalMatrix * normal);
    vKey = (viewMatrix * vec4(-0.35, 0.60, 0.71, 0.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** 经筋：一束贴在皮肤上的筋纹宽带 */
export class SinewBand {
  public readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.BufferGeometry;

  constructor(geometry: THREE.BufferGeometry, length: number, fibers: number, time: { value: number }) {
    this.geometry = geometry;
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
      // 体表网格稀的地方，拟合的曲面会比三角面低一点，往镜头方向让一让
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
      vertexShader: RIBBON_VERTEX,
      fragmentShader: RIBBON_FRAGMENT,
      uniforms: {
        uColor: { value: new THREE.Color() },
        uTime: time,
        uLength: { value: length },
        uAlpha: { value: 1 },
        uIsLight: { value: 0 },
        uFibers: { value: fibers },
        uActive: { value: 1 },
      },
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
  }

  public setLook(color: THREE.Color, ink: SceneTheme, active: boolean) {
    const u = this.material.uniforms;
    u['uColor']!.value.copy(color);
    u['uIsLight']!.value = ink === 'light' ? 1 : 0;
    u['uActive']!.value = active ? 1 : 0;
    u['uAlpha']!.value = active ? 0.9 : 0.24;
    this.mesh.renderOrder = active ? 25 : 22;
  }

  public dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
