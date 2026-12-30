import * as THREE from 'three';
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
} from 'postprocessing';
import type { QualityTier, SceneTheme } from '../types.ts';

/**
 * 明暗自适应后处理渲染器：
 * - 暗景（铜镜玄夜）：EffectComposer + Bloom + SMAA
 * - 明景（素纸明景）：直接启用硬件抗锯齿直出，清透锐利、绝不把浅纸底洗灰
 */
export class PostProcessingSystem {
  public readonly renderer: THREE.WebGLRenderer;
  public composer: EffectComposer | null = null;
  /** 主场景之前要先画好的东西（体内路线的透视遮罩）。连续渲染、暂停时补画和截图都走这里 */
  public beforeRender: (() => void) | null = null;

  private scene: THREE.Scene;
  private camera: THREE.Camera;
  private bloomEffect: BloomEffect | null = null;
  private smaaEffect: SMAAEffect | null = null;

  private currentTier: QualityTier;
  private theme: SceneTheme;
  private width = 800;
  private height = 560;

  constructor(
    container: HTMLElement,
    scene: THREE.Scene,
    camera: THREE.Camera,
    initialTier: QualityTier,
    initialTheme: SceneTheme,
    initialWidth = 640,
    initialHeight = 480,
  ) {
    this.scene = scene;
    this.camera = camera;
    this.currentTier = initialTier;
    this.theme = initialTheme;
    this.width = Math.max(1, initialWidth);
    this.height = Math.max(1, initialHeight);

    this.renderer = new THREE.WebGLRenderer({
      powerPreference: 'high-performance',
      antialias: true,
      stencil: false,
      depth: true,
      alpha: false,
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = initialTheme === 'light' ? 1.05 : 1.0;

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.setSize(this.width, this.height, false);
    container.append(this.renderer.domElement);

    this.initComposer();
    this.setQuality(initialTier);
  }

  private initComposer() {
    try {
      this.composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType });
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomEffect = new BloomEffect({
        intensity: 0.78,
        // 只让线与穴点发光：肤色与铜面的高光都在这条线以下
        luminanceThreshold: 0.86,
        luminanceSmoothing: 0.16,
        mipmapBlur: true,
        radius: 0.65,
      });
      this.smaaEffect = new SMAAEffect({ preset: SMAAPreset.MEDIUM });
      this.rebuildPasses();
    } catch {
      this.composer = null;
    }
  }

  public setTheme(theme: SceneTheme) {
    this.theme = theme;
    this.renderer.toneMappingExposure = theme === 'light' ? 1.04 : 1.0;
  }

  public setQuality(tier: QualityTier) {
    this.currentTier = tier;
    const maxDpr = tier === 'high' ? 2 : tier === 'medium' ? 1.5 : 1;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    if (this.composer) {
      this.composer.setSize(this.width, this.height, false);
      this.rebuildPasses();
    }
  }

  private rebuildPasses() {
    if (!this.composer || !this.bloomEffect || !this.smaaEffect) return;
    while (this.composer.passes.length > 1) {
      this.composer.removePass(this.composer.passes[1]!);
    }
    const effects = [];
    if (this.currentTier !== 'low') effects.push(this.bloomEffect);
    if (this.currentTier === 'high') effects.push(this.smaaEffect);
    if (!effects.length) return;
    this.composer.addPass(new EffectPass(this.camera, ...effects));
  }

  public resize(width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setSize(this.width, this.height, false);
    this.composer?.setSize(this.width, this.height, false);
  }

  public render() {
    this.beforeRender?.();
    if (this.theme === 'dark' && this.composer && this.currentTier !== 'low') {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  /** 在上下文回收前输出静态预览图，避免滚回时闪烁白屏 */
  public captureSnapshot(): string | null {
    try {
      this.render();
      return this.renderer.domElement.toDataURL('image/webp', 0.78);
    } catch {
      return null;
    }
  }

  public dispose() {
    this.composer?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
