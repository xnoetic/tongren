import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { BodyStyle, SceneTheme } from '../types.ts';
import {
  createBodyUniforms,
  createBronzeMaterial,
  createEyeMaterial,
  createJadeMaterial,
  createSkinMaterial,
} from './body-materials.ts';
import { inkFor } from './ink.ts';
import { createStudioEnvironment } from './studio.ts';
import { SurfaceIndex } from './surface.ts';

/** 眼球按睑缘实测点拟合（半径 0.040），收小一点让睑缘压在外面 */
const EYE = { radius: 0.0394, x: 0.1087, y: 2.4845, z: 0.2901 };

interface ThemeLighting {
  key: number;
  fill: number;
  back: number;
  rim: number;
  rimRight: number;
  ambient: number;
  fillColor: string;
  rimColor: string;
  rimRightColor: string;
  /** 铜面上的轮廓光：青光照在铜上像铜锈，用中性色 */
  bronzeRimColor: string;
  skinEnv: number;
  bronzeEnv: number;
}

const LIGHTING: Record<SceneTheme, ThemeLighting> = {
  light: {
    key: 2.35, fill: 0.42, back: 0.6, rim: 0.3, rimRight: 0.3, ambient: 0.2,
    fillColor: '#e3ebf5', rimColor: '#dfeae8', rimRightColor: '#f7ead6', bronzeRimColor: '#efece6',
    skinEnv: 0.6, bronzeEnv: 1.15,
  },
  dark: {
    key: 2.1, fill: 0.32, back: 0.9, rim: 1.1, rimRight: 0.8, ambient: 0.12,
    fillColor: '#c4d8f2', rimColor: '#8fe0d6', rimRightColor: '#f0cf86', bronzeRimColor: '#d3dbe2',
    skinEnv: 0.45, bronzeEnv: 0.95,
  },
};

const WINDOW_COLORS: Record<BodyStyle, Record<SceneTheme, string>> = {
  realistic: { light: '#f6e6d8', dark: '#141a1b' },
  jade: { light: '#eff4f2', dark: '#0b1d20' },
  bronze: { light: '#150f0a', dark: '#130e0a' },
};

const JADE_COLORS: Record<SceneTheme, { inner: string; rim: string }> = {
  light: { inner: '#b8ccc8', rim: '#3d6266' },
  dark: { inner: '#0c2d31', rim: '#9ff3e6' },
};

/** 每隔 0.1 单位高度量一次的体宽与前后厚度，标注用它把字排到人形外面 */
interface BodyProfile {
  bottom: number;
  step: number;
  /** 每格三个数：左右半宽、最后、最前 */
  extents: Float32Array;
}

interface SharedBody {
  geometry: THREE.BufferGeometry;
  matrixWorld: THREE.Matrix4;
  profile: BodyProfile;
  surface: SurfaceIndex;
}

// 全局共享已加载的 GLTF 几何，避免多张图重复解码 body.glb
const sharedGeometryCache = new Map<string, Promise<SharedBody>>();

function measureProfile(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4): BodyProfile {
  const bottom = -2.8;
  const step = 0.1;
  const bins = 58;
  const extents = new Float32Array(bins * 3);
  const position = geometry.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(matrix);
    const bin = Math.max(0, Math.min(bins - 1, Math.floor((v.y - bottom) / step))) * 3;
    extents[bin] = Math.max(extents[bin]!, Math.abs(v.x));
    extents[bin + 1] = Math.min(extents[bin + 1]!, v.z);
    extents[bin + 2] = Math.max(extents[bin + 2]!, v.z);
  }
  return { bottom, step, extents };
}

function constantAttribute(count: number, values: readonly number[]): THREE.BufferAttribute {
  const array = new Uint8Array(count * values.length);
  for (let i = 0; i < array.length; i++) array[i] = values[i % values.length]!;
  return new THREE.BufferAttribute(array, values.length, true);
}

/** 旧版 body.glb 没有细节属性，补成「平坦、厚实、无血色、无毛发」，材质照常可用 */
function ensureDetail(geometry: THREE.BufferGeometry) {
  const count = geometry.getAttribute('position').count;
  if (!geometry.hasAttribute('_detail')) geometry.setAttribute('_detail', constantAttribute(count, [138, 255, 0, 0]));
  if (!geometry.hasAttribute('color')) geometry.setAttribute('color', constantAttribute(count, [255, 255, 255, 255]));
}

export function loadSharedBodyGeometry(modelUrl: string) {
  let promise = sharedGeometryCache.get(modelUrl);
  if (!promise) {
    promise = (async () => {
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      const gltf = await loader.loadAsync(modelUrl);
      gltf.scene.updateMatrixWorld(true);
      let source: THREE.Mesh | null = null;
      gltf.scene.traverse((obj) => {
        if (!source && (obj as THREE.Mesh).isMesh) source = obj as THREE.Mesh;
      });
      if (!source) throw new Error('No mesh found in body.glb');
      const mesh: THREE.Mesh = source;
      ensureDetail(mesh.geometry);
      const matrixWorld = mesh.matrixWorld.clone();
      return {
        geometry: mesh.geometry,
        matrixWorld,
        profile: measureProfile(mesh.geometry, matrixWorld),
        surface: new SurfaceIndex(mesh.geometry, matrixWorld),
      };
    })().catch((err) => {
      sharedGeometryCache.delete(modelUrl);
      throw err;
    });
    sharedGeometryCache.set(modelUrl, promise);
  }
  return promise;
}

/** 眼球几何。gaze 版在细节属性里存球面方向，供眼睛材质画虹膜；另一版与身体同质 */
function createEyeGeometry(gaze: boolean): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(EYE.radius, 32, 24);
  const normal = geometry.getAttribute('normal');
  geometry.setAttribute('color', constantAttribute(normal.count, [225, 225, 225, 255]));
  if (!gaze) {
    geometry.setAttribute('_detail', constantAttribute(normal.count, [138, 255, 0, 0]));
    return geometry;
  }
  const direction = new Float32Array(normal.count * 4);
  for (let i = 0; i < normal.count; i++) {
    direction.set([normal.getX(i) * 0.5 + 0.5, normal.getY(i) * 0.5 + 0.5, normal.getZ(i) * 0.5 + 0.5, 0], i * 4);
  }
  geometry.setAttribute('_detail', new THREE.BufferAttribute(direction, 4));
  return geometry;
}

/**
 * 人偶。三种外观共用同一副几何，先写一遍深度再着色，透明时也只看见最前面一层：
 * - realistic（写实）：肤色分区、皮下散射、发际与眉
 * - jade（玉质）：暗底深青玉透影加扫描光带，明底清透青白素玉
 * - bronze（铜质）：铸铜人像，凸处磨亮、平处包浆、凹处积铜绿
 */
export class BodySystem {
  public readonly group = new THREE.Group();
  /** 载入完成后给出体表查询 */
  public readonly modelReady: Promise<SurfaceIndex>;

  private readonly uniforms;
  private readonly depthMaterial = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  private readonly skinMaterial: THREE.MeshPhysicalMaterial;
  private readonly bronzeMaterial: THREE.MeshPhysicalMaterial;
  private readonly eyeMaterial: THREE.MeshPhysicalMaterial;
  private readonly jadeMaterial: THREE.ShaderMaterial;
  private readonly layers: Record<BodyStyle, THREE.Group> = {
    realistic: new THREE.Group(),
    jade: new THREE.Group(),
    bronze: new THREE.Group(),
  };
  private readonly eyeGeometry = createEyeGeometry(false);
  private readonly gazeGeometry = createEyeGeometry(true);

  private readonly keyLight = new THREE.DirectionalLight('#fff0e0');
  private readonly fillLight = new THREE.DirectionalLight();
  private readonly backLight = new THREE.DirectionalLight('#ffe8d4');
  private readonly rimLight = new THREE.DirectionalLight();
  private readonly rimRightLight = new THREE.DirectionalLight();
  private readonly ambientLight = new THREE.HemisphereLight('#fff6ec', '#6d5a4c');

  private envTarget: THREE.WebGLRenderTarget | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private style: BodyStyle;
  private theme: SceneTheme;
  private profile: BodyProfile | null = null;
  private disposed = false;

  constructor(
    modelUrl: string,
    initialOpacity = 0.72,
    private readonly reducedMotion = false,
    initialStyle: BodyStyle = 'realistic',
    initialTheme: SceneTheme = 'dark',
  ) {
    this.style = initialStyle;
    this.theme = initialTheme;
    this.group.name = 'BodySystem';
    this.uniforms = createBodyUniforms(initialOpacity);
    this.skinMaterial = createSkinMaterial(this.uniforms);
    this.bronzeMaterial = createBronzeMaterial(this.uniforms);
    this.eyeMaterial = createEyeMaterial(this.uniforms);
    this.jadeMaterial = createJadeMaterial(this.uniforms, reducedMotion);

    this.group.add(this.layers.realistic, this.layers.jade, this.layers.bronze);
    this.addLights();
    this.setOpacity(initialOpacity);
    this.setTheme(initialTheme);
    this.applyStyleVisibility();
    this.modelReady = this.loadModel(modelUrl);
  }

  /** 环境反射与主光投影都要用到渲染器，画布建好后调用一次 */
  public initEnvironment(renderer: THREE.WebGLRenderer) {
    if (this.renderer) return;
    this.renderer = renderer;
    // 人偶和灯都不动，影子只在模型就绪时画一次
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    this.relight();
  }

  /** 反射环境与影子都只画一次，存在显存里；画布被系统收回再还来时要重画，不然人偶是黑的 */
  public relight() {
    if (!this.renderer || this.disposed) return;
    this.envTarget?.dispose();
    this.envTarget = createStudioEnvironment(this.renderer);
    for (const material of [this.skinMaterial, this.bronzeMaterial, this.eyeMaterial]) {
      material.envMap = this.envTarget.texture;
      material.needsUpdate = true;
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  private addLights() {
    this.keyLight.position.set(-3.2, 5.5, 6.5);
    this.fillLight.position.set(5.5, 1.2, 3.0);
    this.backLight.position.set(2.5, 5.0, -6.0);
    this.rimLight.position.set(-6.0, 2.5, -4.0);
    this.rimRightLight.position.set(6.5, 1.0, -3.5);
    this.group.add(this.keyLight, this.fillLight, this.backLight, this.rimLight, this.rimRightLight, this.ambientLight);

    const shadow = this.keyLight.shadow;
    shadow.mapSize.set(2048, 2048);
    shadow.camera.left = -1.75;
    shadow.camera.right = 1.75;
    shadow.camera.top = 2.95;
    shadow.camera.bottom = -2.95;
    shadow.camera.near = 4;
    shadow.camera.far = 14;
    shadow.bias = -0.0012;
    shadow.radius = 3.2;
    this.keyLight.castShadow = true;
  }

  private async loadModel(modelUrl: string): Promise<SurfaceIndex> {
    const { geometry, matrixWorld, profile, surface } = await loadSharedBodyGeometry(modelUrl);
    if (this.disposed) return surface;
    this.profile = profile;

    const place = (parent: THREE.Group, material: THREE.Material, order: number, eyes: THREE.BufferGeometry, eyeMaterial = material) => {
      const body = new THREE.Mesh(geometry, material);
      body.matrixAutoUpdate = false;
      body.matrix.copy(matrixWorld);
      const meshes = [body];
      for (const side of [1, -1]) {
        const eye = new THREE.Mesh(eyes, eyeMaterial);
        eye.position.set(EYE.x * side, EYE.y, EYE.z);
        meshes.push(eye);
      }
      for (const mesh of meshes) {
        mesh.renderOrder = order;
        parent.add(mesh);
      }
      return meshes;
    };

    for (const mesh of place(this.group, this.depthMaterial, 10, this.eyeGeometry)) mesh.castShadow = true;
    for (const mesh of place(this.layers.realistic, this.skinMaterial, 11, this.gazeGeometry, this.eyeMaterial)) mesh.receiveShadow = true;
    place(this.layers.jade, this.jadeMaterial, 12, this.eyeGeometry);
    for (const mesh of place(this.layers.bronze, this.bronzeMaterial, 13, this.eyeGeometry)) mesh.receiveShadow = true;
    if (this.renderer) this.renderer.shadowMap.needsUpdate = true;
    return surface;
  }

  public setTheme(theme: SceneTheme) {
    this.theme = theme;
    this.uniforms.uIsLight.value = theme === 'light' ? 1 : 0;
    const jade = JADE_COLORS[theme];
    (this.jadeMaterial.uniforms['uInnerColor'] as { value: THREE.Color }).value.set(jade.inner);
    (this.jadeMaterial.uniforms['uRimColor'] as { value: THREE.Color }).value.set(jade.rim);
    const l = LIGHTING[theme];
    this.keyLight.intensity = l.key;
    this.fillLight.intensity = l.fill;
    this.fillLight.color.set(l.fillColor);
    this.backLight.intensity = l.back;
    this.rimLight.intensity = l.rim;
    this.rimRightLight.intensity = l.rimRight;
    this.rimRightLight.color.set(l.rimRightColor);
    this.ambientLight.intensity = l.ambient;
    this.skinMaterial.envMapIntensity = l.skinEnv;
    this.eyeMaterial.envMapIntensity = l.skinEnv;
    this.bronzeMaterial.envMapIntensity = l.bronzeEnv;
    this.applyStyleColors();
  }

  public setOpacity(opacity: number) {
    this.uniforms.uOpacity.value = Math.max(0.15, Math.min(1.0, opacity));
  }

  /** 体内路线的透视窗：遮罩贴图、画布像素尺寸、开合程度 */
  public setWindow(map: THREE.Texture, buffer: THREE.Vector2, amount: number) {
    this.uniforms.uXrayMap.value = map;
    this.uniforms.uXrayTexel.value.set(1 / buffer.x, 1 / buffer.y);
    this.uniforms.uXrayAmount.value = amount;
  }

  /** 透视窗里的底色：纸面与玉色取浅底配深线，铜面与暗底取深底配亮线 */
  public get windowColor(): THREE.Color {
    return this.uniforms.uXrayColor.value;
  }

  /** 某个高度上人形沿画面横向（right 为镜头右方向）的半宽 */
  public halfWidthAt(y: number, right: THREE.Vector3): number {
    if (!this.profile) return 1;
    const { bottom, step, extents } = this.profile;
    const bin = Math.max(0, Math.min(extents.length / 3 - 1, Math.floor((y - bottom) / step))) * 3;
    return Math.abs(right.x) * extents[bin]! + Math.abs(right.z) * Math.max(-extents[bin + 1]!, extents[bin + 2]!);
  }

  public setStyle(style: BodyStyle) {
    this.style = style;
    this.applyStyleVisibility();
  }

  private applyStyleVisibility() {
    for (const [style, layer] of Object.entries(this.layers)) layer.visible = style === this.style;
    this.applyStyleColors();
  }

  /** 既随页面明暗、又随人偶外观变的几处颜色 */
  private applyStyleColors() {
    const l = LIGHTING[this.theme];
    this.rimLight.color.set(this.style === 'bronze' ? l.bronzeRimColor : l.rimColor);
    this.uniforms.uXrayColor.value.set(WINDOW_COLORS[this.style][this.theme]);
    if (inkFor(this.theme, this.style) === 'light') this.uniforms.uXrayRelief.value.set(0.20, 1.12);
    else this.uniforms.uXrayRelief.value.set(0.55, 2.2);
  }

  public update(timeSec: number) {
    if (!this.reducedMotion) (this.jadeMaterial.uniforms['uTime'] as { value: number }).value = timeSec;
  }

  public dispose() {
    this.disposed = true;
    this.skinMaterial.dispose();
    this.bronzeMaterial.dispose();
    this.eyeMaterial.dispose();
    this.jadeMaterial.dispose();
    this.depthMaterial.dispose();
    this.eyeGeometry.dispose();
    this.gazeGeometry.dispose();
    this.keyLight.shadow.dispose();
    this.envTarget?.dispose();
    // 人体几何在 sharedGeometryCache 中跨实例复用，不在此销毁
  }
}
