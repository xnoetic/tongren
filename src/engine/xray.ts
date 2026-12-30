import * as THREE from 'three';
import type { SceneTheme } from '../types.ts';
import { quadGeometry, setInstances } from './instances.ts';

/** 透视窗上的一块柔边圆斑，radius 为世界尺寸 */
export interface WindowSpot {
  position: THREE.Vector3;
  radius: number;
  /** 中心打开多少，1 为全开 */
  weight?: number;
}

/** 体内线、站点与脏腑共用的着色参数 */
export interface XrayUniforms {
  uViewport: { value: THREE.Vector2 };
  uTime: { value: number };
  /** 窗里的底色，也是线的描边色 */
  uWindow: { value: THREE.Color };
  uIsLight: { value: number };
  uFade: { value: number };
  uMask: { value: THREE.Texture };
  uMaskTexel: { value: THREE.Vector2 };
  [name: string]: { value: unknown };
}

/** 沿一条体内线铺窗：斑距小于半径，连成一条宽带 */
const SPOT_STEP = 0.045;
const SPOT_RADIUS = 0.25;
/** 头面结构细，窗开小一些，五官还认得出 */
const HEAD_RADIUS = 0.16;

export function spotsAlong(curve: THREE.Curve<THREE.Vector3>): WindowSpot[] {
  const n = Math.max(2, Math.ceil(curve.getLength() / SPOT_STEP));
  return curve.getSpacedPoints(n).map((position) => ({
    position,
    radius: THREE.MathUtils.lerp(SPOT_RADIUS, HEAD_RADIUS, THREE.MathUtils.smoothstep(position.y, 1.95, 2.2)),
  }));
}

const WINDOW_VERTEX = `
  attribute vec4 aCentre;
  attribute float aWeight;
  varying vec2 vPos;
  varying float vWeight;
  void main() {
    vPos = position.xy;
    vWeight = aWeight;
    vec4 mv = modelViewMatrix * vec4(aCentre.xyz, 1.0);
    mv.xy += position.xy * aCentre.w;
    gl_Position = projectionMatrix * mv;
  }
`;

const WINDOW_FRAGMENT = `
  varying vec2 vPos;
  varying float vWeight;
  void main() {
    float r = length(vPos);
    gl_FragColor = vec4((1.0 - smoothstep(0.12, 1.0, r)) * vWeight, 0.0, 0.0, 1.0);
  }
`;

/**
 * 人体上的透视窗。体内的线与脏腑各自登记要打开的圆斑，合成一张低分辨率的柔边遮罩，
 * 人体材质按它让开体表，脏腑按它收边。
 */
export class XrayLayer {
  public readonly target: THREE.WebGLRenderTarget;
  public readonly uniforms: XrayUniforms;

  private readonly scene = new THREE.Scene();
  private readonly material: THREE.ShaderMaterial;
  private readonly reducedMotion: boolean;
  /** 开合的进度，切换时渐变，不突然开一个洞 */
  private open = 0;
  private lastTime = -1;

  constructor(reducedMotion: boolean) {
    this.reducedMotion = reducedMotion;
    this.target = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false, generateMipmaps: false });
    this.uniforms = {
      uViewport: { value: new THREE.Vector2(900, 600) },
      uTime: { value: 0 },
      uWindow: { value: new THREE.Color() },
      uIsLight: { value: 0 },
      uFade: { value: 1 },
      uMask: { value: this.target.texture },
      uMaskTexel: { value: new THREE.Vector2(1, 1) },
    };
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      toneMapped: false,
      vertexShader: WINDOW_VERTEX,
      fragmentShader: WINDOW_FRAGMENT,
    });
  }

  /** 登记一组圆斑，返回的网格用 visible 开关，用完交回 remove */
  public add(spots: readonly WindowSpot[]): THREE.Mesh {
    const geometry = quadGeometry();
    setInstances(geometry, spots, {
      aCentre: [4, (s) => [...s.position.toArray(), s.radius]],
      aWeight: [1, (s) => [s.weight ?? 1]],
    });
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    return mesh;
  }

  public remove(mesh: THREE.Mesh) {
    this.scene.remove(mesh);
    mesh.geometry.dispose();
  }

  /** 人体材质应当打开多少 */
  public get openness(): number {
    return this.open;
  }

  private get wanted(): boolean {
    return this.scene.children.some((mesh) => mesh.visible);
  }

  /** ink 为压在人偶身上的线该取的那套颜色，window 为窗里露出的底色 */
  public setInk(ink: SceneTheme, window: THREE.Color) {
    this.uniforms.uIsLight.value = ink === 'light' ? 1 : 0;
    this.uniforms.uWindow.value.copy(window);
  }

  public setViewportSize(width: number, height: number) {
    this.uniforms.uViewport.value.set(width, height);
  }

  public update(timeSec: number) {
    const goal = this.wanted ? 1 : 0;
    // 首帧直接就位，之后开关才走渐变
    const instant = this.reducedMotion || this.lastTime < 0;
    const dt = Math.min(0.1, Math.max(0, timeSec - this.lastTime));
    this.lastTime = timeSec;
    this.open = instant ? goal : goal + (this.open - goal) * Math.exp(-dt * 9);
    if (Math.abs(this.open - goal) < 0.004) this.open = goal;
    this.uniforms.uFade.value = this.open;
    // 走得慢：一段虚线约一秒走过自身长度，看得出方向又不催人
    this.uniforms.uTime.value = this.reducedMotion ? 0 : (timeSec * 0.085) % 368;
  }

  /** 每帧主场景之前画一次。遮罩本身是软边，四分之一分辨率足够 */
  public render(renderer: THREE.WebGLRenderer, camera: THREE.Camera, buffer: THREE.Vector2) {
    this.uniforms.uMaskTexel.value.set(1 / buffer.x, 1 / buffer.y);
    // 关上的过程里沿用最后一张遮罩
    if (!this.wanted) return;
    this.target.setSize(Math.max(4, Math.round(buffer.x / 4)), Math.max(4, Math.round(buffer.y / 4)));
    const previous = renderer.getRenderTarget();
    const clearColor = renderer.getClearColor(new THREE.Color());
    const clearAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    renderer.render(this.scene, camera);
    renderer.setRenderTarget(previous);
    renderer.setClearColor(clearColor, clearAlpha);
  }

  public dispose() {
    for (const mesh of [...this.scene.children]) this.remove(mesh as THREE.Mesh);
    this.material.dispose();
    this.target.dispose();
  }
}
