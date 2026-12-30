import * as THREE from 'three';
import type { SceneTheme } from '../types.ts';
import { INK_OUTPUT } from './ink.ts';
import { quadGeometry, setInstances } from './instances.ts';

/** 部位圆点、他经参照穴 △、经外奇穴 ◇、经筋结聚双环 */
export type GlyphShape = 'dot' | 'triangle' | 'diamond' | 'knot';

const SHAPE: Record<GlyphShape, { code: number; radius: number }> = {
  dot: { code: 0, radius: 0.012 },
  triangle: { code: 1, radius: 0.018 },
  diamond: { code: 2, radius: 0.017 },
  knot: { code: 3, radius: 0.040 },
};

const COLORS: Record<GlyphShape, Record<SceneTheme, string>> = {
  dot: { light: '#8c2f1e', dark: '#e8c66a' },
  triangle: { light: '#3c4956', dark: '#b7d4e8' },
  diamond: { light: '#a02a20', dark: '#f2c76b' },
  knot: { light: '#8a1f18', dark: '#ffd982' },
};

export interface Glyph {
  shape: GlyphShape;
  position: THREE.Vector3;
  normal: THREE.Vector3;
  /** 体内的标记不受体表遮挡 */
  internal?: boolean;
}

const VERTEX = `
  attribute vec3 aCentre;
  attribute vec4 aNormal;
  attribute vec2 aShape;
  attribute vec3 aColor;
  uniform vec2 uViewport;
  varying vec2 vPos;
  varying float vRadius;
  varying float vShape;
  varying float vShow;
  varying vec3 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(aCentre, 1.0);
    float ppu = uViewport.y * projectionMatrix[1][1] / (2.0 * max(0.1, -mv.z));
    vShape = aShape.x;
    vColor = aColor;
    vRadius = clamp(aShape.y * ppu, vShape > 2.5 ? 7.0 : vShape > 0.5 ? 5.4 : 4.2, vShape > 2.5 ? 17.0 : 11.0);
    float facing = dot(normalize(normalMatrix * aNormal.xyz), normalize(-mv.xyz));
    vShow = max(aNormal.w, smoothstep(-0.12, 0.14, facing));
    // 朝镜头挪开一个半径，标记才不会有半边陷进弯曲的体表
    mv.xyz += normalize(-mv.xyz) * (vRadius / ppu + 0.012);
    vPos = position.xy * (vRadius + 1.5);
    mv.xy += vPos / ppu;
    gl_Position = projectionMatrix * mv;
    if (aNormal.w > 0.5) gl_Position.z = -0.95 * gl_Position.w;
  }
`;

const FRAGMENT = `
  uniform float uIsLight;
  uniform float uTime;
  varying vec2 vPos;
  varying float vRadius;
  varying float vShape;
  varying float vShow;
  varying vec3 vColor;
  float triangle(vec2 p, float r) {
    const float k = 1.7320508;
    p.x = abs(p.x) - r;
    p.y += r / k;
    if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.0;
    p.x -= clamp(p.x, -2.0 * r, 0.0);
    return -length(p) * sign(p.y);
  }
  /** 距离场（像素）转成覆盖率 */
  float cover(float d) { return clamp(0.5 - d, 0.0, 1.0); }
  float ring(float r, float at, float width) { return cover(abs(r - at) - width * 0.5); }
  void main() {
    vec3 paper = mix(vec3(0.020, 0.018, 0.016), vec3(0.99, 0.98, 0.95), uIsLight);
    vec3 ink = vColor * mix(1.25, 0.62, uIsLight);
    float r = length(vPos);
    float core;
    float rim;
    if (vShape > 2.5) {
      float breathe = 1.0 + 0.05 * sin(uTime * 3.1);
      float inner = ring(r, vRadius * 0.46, max(1.8, vRadius * 0.17));
      float outer = ring(r, vRadius * 0.86 * breathe, max(1.1, vRadius * 0.08));
      core = max(inner, outer * 0.85);
      rim = max(ring(r, vRadius * 0.46, max(4.0, vRadius * 0.34)) * 0.75, ring(r, vRadius * 0.86 * breathe, max(2.8, vRadius * 0.2)) * 0.45);
    } else if (vShape > 1.5) {
      float d = (abs(vPos.x) + abs(vPos.y) - vRadius * 0.98) * 0.7071;
      core = cover(d + vRadius * 0.26);
      rim = cover(d) * 0.9;
    } else if (vShape > 0.5) {
      float d = triangle(vPos + vec2(0.0, vRadius * 0.16), vRadius * 0.80);
      core = cover(abs(d) - 0.8);
      rim = cover(d - 1.6) * 0.72;
    } else {
      core = cover(r - vRadius * 0.62);
      rim = cover(r - vRadius) * 0.85;
    }
    float alpha = max(core, rim) * vShow;
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(mix(paper, ink, core), alpha);
    ${INK_OUTPUT}
  }
`;

/** 压在人偶上的小标记，合成一批画 */
export class GlyphBatch {
  public readonly mesh: THREE.Mesh;
  private readonly geometry = quadGeometry();
  private readonly material: THREE.ShaderMaterial;

  constructor(viewport: { value: THREE.Vector2 }, time: { value: number }) {
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uViewport: viewport, uTime: time, uIsLight: { value: 0 } },
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.renderOrder = 42;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  public set(glyphs: readonly Glyph[], ink: SceneTheme) {
    this.mesh.visible = glyphs.length > 0;
    this.material.uniforms['uIsLight']!.value = ink === 'light' ? 1 : 0;
    setInstances(this.geometry, glyphs, {
      aCentre: [3, (g) => g.position.toArray()],
      aNormal: [4, (g) => [...g.normal.toArray(), g.internal ? 1 : 0]],
      aShape: [2, (g) => [SHAPE[g.shape].code, SHAPE[g.shape].radius]],
      aColor: [3, (g) => new THREE.Color(COLORS[g.shape][ink]).toArray()],
    });
  }

  public dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
