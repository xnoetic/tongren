import * as THREE from 'three';
import type { RouteOverlay, RouteOverlayMarker, SceneTheme, Vec3, ViewportInsets } from '../types.ts';
import { INK_OUTPUT } from './ink.ts';
import { easeInOutCubic, facesCamera, linksBetween, nearestMarker, placeLabel, splitName, traceDurationMs, type ScreenBox } from './math.ts';
import { StrandBundle, strandColor } from './strands.ts';
import { spotsAlong, type XrayLayer } from './xray.ts';

const POINT_WORLD_SIZE = 0.024;
const RING_RADIUS = 0.028;
const RING_TUBE = 0.005;
const RING_OFFSET = 0.005;
const LINK_RADIUS = 0.0046;
/** 看全身时线比一个像素还细，撑到这么多像素（半径）才看得清 */
const LINK_MIN_PX = 1.1;
/** 单独一处体内关窍四周的透视窗 */
const CAVITY_WINDOW = 0.32;
const DASH_SIZE = 0.036;
const GAP_SIZE = 0.024;
const BREATHE_HZ = 0.78;
/** 画布右上角「显示设置」与「全屏」两个按钮占的地方 */
const TOOLBAR = { width: 92, height: 46 };

interface MarkerVisual {
  station: number;
  main: THREE.Mesh;
  ghost: THREE.Mesh;
  mainUniforms: THREE.ShaderMaterial['uniforms'] | null;
  ghostUniforms: THREE.ShaderMaterial['uniforms'] | null;
}

interface LinkVisual {
  from: number;
  to: number;
  curve: THREE.CatmullRomCurve3;
  length: number;
  dot: THREE.Mesh;
}

/** 在身体里的一段：与体内循行同一种线和圈，沿途打开透视窗 */
interface InnerVisual {
  stations: readonly number[];
  bundle: StrandBundle;
  window: THREE.Mesh;
}

interface TraceVisual {
  link: LinkVisual;
  start: number;
  duration: number;
}

export interface RouteStationCandidate {
  station: number;
  label: string;
  screenX: number;
  screenY: number;
}

/**
 * 自定义路线与丹道内景关窍：
 * - 只走体表的路线：穴位画实心点，部位画贴体表的圆环，连线贴着身体走
 * - 有体内关窍（cavity）的路线：整条用体内循行的画法，不被体表盖住；体内的关窍实心，体表的带圈
 * - 连线支持 dashed 虚线与 flow 流光实线，loop=true 时另有三颗光点循环一周天
 * - 支持直接 3D 拾取站点
 */
export class RouteSystem {
  public readonly group = new THREE.Group();

  private readonly reducedMotion: boolean;
  private readonly xray: XrayLayer;
  private ink: SceneTheme;

  private overlay: RouteOverlay | null = null;
  private focusIndex: number | null = null;

  private markers: MarkerVisual[] = [];
  private links: LinkVisual[] = [];
  private inner: InnerVisual[] = [];
  private traces: TraceVisual[] = [];
  private loopDots: Array<{ mesh: THREE.Mesh; phase: number }> = [];
  private loopCurves: THREE.CatmullRomCurve3[] = [];
  private loopCumulative: number[] = [];
  private loopTotalLength = 0;

  private insets: ViewportInsets = { top: 0, right: 0, bottom: 0, left: 0 };

  private label: HTMLDivElement;
  private labelName = document.createElement('span');
  private labelNote = document.createElement('span');

  private readonly viewportUniform = { value: new THREE.Vector2(900, 600) };
  private readonly timeUniform = { value: 0 };
  private readonly pointGeometry = new THREE.PlaneGeometry(1, 1);
  private readonly ringGeometry = new THREE.TorusGeometry(RING_RADIUS, RING_TUBE, 8, 32);
  private readonly dotGeometry = new THREE.SphereGeometry(0.015, 16, 12);
  private readonly dotMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  private ownedGeometries: THREE.BufferGeometry[] = [];
  private ownedMaterials: THREE.Material[] = [];

  private readonly scratch = new THREE.Vector3();
  private readonly ringAxis = new THREE.Vector3(0, 0, 1);

  constructor(container: HTMLElement, xray: XrayLayer, reducedMotion: boolean, initialInk: SceneTheme = 'dark') {
    this.xray = xray;
    this.reducedMotion = reducedMotion;
    this.ink = initialInk;
    this.group.name = 'RouteSystem';

    this.label = document.createElement('div');
    this.label.className = 'dx-atlas-route-label';
    this.label.setAttribute('aria-hidden', 'true');

    this.labelName.className = 'dx-atlas-route-label-name';
    this.labelNote.className = 'dx-atlas-route-label-note';
    this.label.append(this.labelName, this.labelNote);
    container.append(this.label);

    this.setInk(initialInk);
  }

  public setInk(ink: SceneTheme) {
    this.ink = ink;
    const isLight = ink === 'light';
    this.dotMaterial.color.set(isLight ? '#b83227' : '#fff4d6');
    if (!isLight) this.dotMaterial.color.multiplyScalar(2.2);
    if (this.overlay) {
      const idx = this.focusIndex;
      this.setOverlay(this.overlay);
      if (idx !== null) this.focus(idx);
    }
  }

  public setOverlay(overlay: RouteOverlay | null): void {
    this.stopTrace();
    this.focusIndex = null;
    this.clearOverlayObjects();
    this.overlay = overlay;
    this.hideLabel();
    if (!overlay) return;

    const isLight = this.ink === 'light';
    const rawColor = new THREE.Color(overlay.color);
    // 明色底上自动保证路线与关窍有足够深沉的对比度
    const color = isLight ? rawColor.clone().multiplyScalar(0.68) : rawColor;
    if (isLight) {
      const hsl = { h: 0, s: 0, l: 0 };
      rawColor.getHSL(hsl);
      color.setHSL(hsl.h, Math.min(0.85, Math.max(0.48, hsl.s)), Math.min(0.42, hsl.l));
    }
    const ghostColor = color.clone().lerp(new THREE.Color(isLight ? '#667572' : '#9ff3e6'), 0.45);

    for (const link of overlay.links) {
      if (link.points.length >= 2) this.links.push(this.buildLink(link.from, link.to, link.points));
    }

    const cavities = overlay.stations.flatMap((s, i) => (s.kind === 'cavity' ? [i] : []));
    // 图里写的是给暗底用的亮金、亮青，画在浅底上要沉得多，否则线与底的对比不到 3:1
    const innerInk = isLight ? color.clone().multiplyScalar(0.2) : strandColor(overlay.color, 'dark');
    if (this.links.length && cavities.length) {
      // 一处入里，前后几段就是连通的一路，整条同一种画法才看得出来龙去脉
      this.addInner(overlay.stations.map((_, i) => i), this.links.map((l) => l.curve), innerInk);
    } else {
      for (const i of cavities) this.addInner([i], [], innerInk);
      overlay.stations.forEach((station, i) => {
        if (station.kind === 'cavity') return;
        for (const marker of station.markers) this.markers.push(this.buildMarker(i, marker, color, ghostColor));
      });
      for (const link of this.links) this.addSurfaceLine(link, color, ghostColor, overlay.style);
    }

    // 闭环/流光模式（如丹道小周天河车）：沿全链路布置 3 颗缓慢循环的气机微光点
    if (overlay.loop && this.links.length >= 2 && !this.reducedMotion) {
      this.loopCurves = this.links.map((l) => l.curve);
      this.loopCumulative = [0];
      let acc = 0;
      for (const l of this.links) {
        acc += l.length;
        this.loopCumulative.push(acc);
      }
      this.loopTotalLength = acc;
      const dotCount = 3;
      for (let i = 0; i < dotCount; i++) {
        const m = new THREE.Mesh(this.dotGeometry, this.dotMaterial);
        m.scale.setScalar(0.82);
        m.renderOrder = 44;
        this.group.add(m);
        this.loopDots.push({ mesh: m, phase: i / dotCount });
      }
    }
    this.applyFocus();
  }

  public focus(index: number | null): void {
    this.focusIndex = index;
    if (index === null) {
      this.hideLabel();
      this.applyFocus();
      return;
    }
    const station = this.overlay?.stations[index];
    if (station) {
      const { name, note } = splitName(station.label);
      this.labelName.textContent = name;
      this.labelNote.textContent = note;
    }
    this.applyFocus();
  }

  public startTrace(from: number, to: number): boolean {
    this.stopTrace();
    if (this.reducedMotion || !this.overlay) return false;
    if (linksBetween(this.overlay, from, to).length === 0) return false;
    const visuals = this.links.filter((l) => l.from === from && l.to === to);
    if (visuals.length === 0) return false;
    const duration = traceDurationMs(visuals.map((l) => l.length));
    const start = performance.now();
    for (const link of visuals) {
      link.dot.visible = true;
      link.dot.position.copy(link.curve.getPointAt(0));
      this.traces.push({ link, start, duration });
    }
    return true;
  }

  public stopTrace(): void {
    for (const tr of this.traces) tr.link.dot.visible = false;
    this.traces = [];
  }

  public setInsets(insets: ViewportInsets): void {
    this.insets = { ...insets };
  }

  /** 返回当前全部路线站点在屏幕上的投影坐标，用于 3D 直接点选与悬停 */
  public projectStations(camera: THREE.Camera, width: number, height: number): RouteStationCandidate[] {
    if (!this.overlay) return [];
    const result: RouteStationCandidate[] = [];
    this.overlay.stations.forEach((station, index) => {
      if (!this.isShown(index)) return;
      for (const marker of station.markers) {
        this.scratch.set(...marker.position).project(camera);
        if (this.scratch.z > 1) continue;
        result.push({
          station: index,
          label: station.label,
          screenX: (this.scratch.x * 0.5 + 0.5) * width,
          screenY: (-this.scratch.y * 0.5 + 0.5) * height,
        });
      }
    });
    return result;
  }

  /** 各步各讲一处的关窍只在讲到时露面，不然别的步骤里会冒出一个没有名字的点 */
  private isShown(station: number): boolean {
    return !this.overlay?.focusedOnly || station === this.focusIndex;
  }

  public update(timeSec: number): void {
    if (!this.overlay) return;
    const t = this.reducedMotion ? 0 : timeSec;
    this.timeUniform.value = t;
    if (this.focusIndex !== null) this.applyFocus(t);

    // 闭环气机流点
    if (this.loopDots.length > 0 && this.loopTotalLength > 0.01) {
      const speed = 0.085; // 每 ~12 秒一周天
      for (const ld of this.loopDots) {
        const u = ((t * speed + ld.phase) % 1) * this.loopTotalLength;
        let seg = 0;
        while (seg + 1 < this.loopCurves.length && this.loopCumulative[seg + 1]! < u) seg++;
        const startLen = this.loopCumulative[seg]!;
        const segLen = Math.max(1e-4, this.loopCumulative[seg + 1]! - startLen);
        const localT = Math.min(1, Math.max(0, (u - startLen) / segLen));
        this.loopCurves[seg]!.getPointAt(localT, ld.mesh.position);
      }
    }

    if (this.traces.length > 0) {
      const now = performance.now();
      for (let i = this.traces.length - 1; i >= 0; i--) {
        const tr = this.traces[i]!;
        const p = Math.min(1, Math.max(0, (now - tr.start) / tr.duration));
        tr.link.curve.getPointAt(easeInOutCubic(p), tr.link.dot.position);
        if (p >= 1) {
          tr.link.dot.visible = false;
          this.traces.splice(i, 1);
        }
      }
    }
  }

  /** taken 是画面上已经写了字的地方，名字要让开 */
  public updateLabel(camera: THREE.PerspectiveCamera, width: number, height: number, taken: readonly ScreenBox[]): void {
    this.viewportUniform.value.set(width, height);
    if (!this.overlay) return;
    const station = this.focusIndex === null ? undefined : this.overlay.stations[this.focusIndex];
    if (!station) {
      this.hideLabel();
      return;
    }
    const eye: Vec3 = [camera.position.x, camera.position.y, camera.position.z];
    const marker = nearestMarker(station.markers, eye);
    // 体表的位置转到背面就不标了，否则睛明会标在后颈上；体内的关窍从哪面看都标
    if (!marker || (marker.kind !== 'cavity' && !facesCamera(marker, eye))) {
      this.hideLabel();
      return;
    }
    this.scratch.set(...marker.position).project(camera);
    if (this.scratch.z > 1) {
      this.hideLabel();
      return;
    }
    const anchor = {
      x: (this.scratch.x * 0.5 + 0.5) * width,
      y: (-this.scratch.y * 0.5 + 0.5) * height,
    };
    const pos = placeLabel(
      anchor,
      { width: this.label.offsetWidth || 120, height: this.label.offsetHeight || 32 },
      { width, height },
      {
        top: this.insets.top,
        right: this.insets.right + 16,
        bottom: this.insets.bottom + 54,
        left: this.insets.left + 12,
      },
      [...taken, { x: width - TOOLBAR.width, y: 0, ...TOOLBAR }],
    );
    this.label.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
    this.label.classList.add('visible');
  }

  public dispose(): void {
    this.stopTrace();
    this.clearOverlayObjects();
    this.overlay = null;
    this.label.remove();
    this.pointGeometry.dispose();
    this.ringGeometry.dispose();
    this.dotGeometry.dispose();
    this.dotMaterial.dispose();
  }

  private buildMarker(station: number, marker: RouteOverlayMarker, color: THREE.Color, ghostColor: THREE.Color): MarkerVisual {
    const pos = new THREE.Vector3(...marker.position);
    const normal = new THREE.Vector3(...marker.normal).normalize();
    const isLight = this.ink === 'light';

    if (marker.kind === 'landmark') {
      const mainMat = new THREE.MeshBasicMaterial({
        color: isLight ? color.clone() : color.clone().multiplyScalar(1.4),
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        depthTest: true,
        depthFunc: THREE.LessEqualDepth,
        toneMapped: false,
      });
      const ghostMat = new THREE.MeshBasicMaterial({
        color: ghostColor,
        transparent: true,
        opacity: isLight ? 0.28 : 0.22,
        blending: isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        depthFunc: THREE.GreaterDepth,
        toneMapped: false,
      });
      const q = new THREE.Quaternion().setFromUnitVectors(this.ringAxis, normal);
      const center = pos.clone().addScaledVector(normal, RING_OFFSET);
      const main = new THREE.Mesh(this.ringGeometry, mainMat);
      const ghost = new THREE.Mesh(this.ringGeometry, ghostMat);
      main.position.copy(center);
      main.quaternion.copy(q);
      ghost.position.copy(center);
      ghost.quaternion.copy(q);
      main.renderOrder = 42;
      ghost.renderOrder = 43;
      this.group.add(main, ghost);
      this.ownedMaterials.push(mainMat, ghostMat);
      return { station, main, ghost, mainUniforms: null, ghostUniforms: null };
    }

    const mainMat = this.buildPointMat(color, false);
    const ghostMat = this.buildPointMat(ghostColor, true);
    const main = new THREE.Mesh(this.pointGeometry, mainMat);
    const ghost = new THREE.Mesh(this.pointGeometry, ghostMat);
    main.position.copy(pos);
    ghost.position.copy(pos);
    main.renderOrder = 42;
    ghost.renderOrder = 43;
    this.group.add(main, ghost);
    this.ownedMaterials.push(mainMat, ghostMat);
    return { station, main, ghost, mainUniforms: mainMat.uniforms, ghostUniforms: ghostMat.uniforms };
  }

  /** 着色器画的线与点直接压在肤色上，比图例沉一档 */
  private deepen(color: THREE.Color): THREE.Color {
    return this.ink === 'light' ? color.clone().multiplyScalar(0.45) : color;
  }

  private buildPointMat(color: THREE.Color, ghost: boolean): THREE.ShaderMaterial {
    const isLight = this.ink === 'light';
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: ghost ? THREE.GreaterDepth : THREE.LessEqualDepth,
      toneMapped: false,
      uniforms: {
        uColor: { value: this.deepen(color) },
        uBrightness: { value: ghost ? 0.22 : 1.0 },
        uScale: { value: 1 },
        uWorldSize: { value: POINT_WORLD_SIZE },
        uViewportSize: this.viewportUniform,
        uIsLight: { value: isLight ? 1.0 : 0.0 },
      },
      vertexShader: `
        uniform vec2 uViewportSize;
        uniform float uWorldSize;
        uniform float uScale;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float pxPerUnit = (uViewportSize.y * projectionMatrix[1][1]) / (2.0 * max(0.1, -mv.z));
          float clampedPx = clamp(uWorldSize * pxPerUnit, 6.0, 18.0) * uScale;
          mv.xy += position.xy * (clampedPx / pxPerUnit);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: ghost
        ? `
        uniform vec3 uColor;
        uniform float uBrightness;
        varying vec2 vUv;
        void main() {
          float d = length(vUv - vec2(0.5));
          if (d > 0.5) discard;
          gl_FragColor = vec4(uColor * uBrightness, smoothstep(0.5, 0.0, d) * uBrightness);
          ${INK_OUTPUT}
        }
      `
        : `
        uniform vec3 uColor;
        uniform float uBrightness;
        uniform float uIsLight;
        varying vec2 vUv;
        void main() {
          float d = length(vUv - vec2(0.5));
          if (d > 0.5) discard;
          if (uIsLight > 0.5) {
            float core = smoothstep(0.28, 0.14, d);
            float rim = smoothstep(0.44, 0.26, d) * (1.0 - core);
            gl_FragColor = vec4(mix(vec3(1.0, 0.99, 0.96), uColor, core), clamp((core + rim * 0.7) * uBrightness, 0.0, 0.98));
          } else {
            float core = smoothstep(0.22, 0.0, d);
            float halo = smoothstep(0.5, 0.1, d) * 0.7;
            float intensity = (core * 1.5 + halo) * uBrightness;
            gl_FragColor = vec4(min(vec3(2.2), uColor * intensity * 1.55), min(1.0, (core + halo) * uBrightness * 1.2));
          }
          ${INK_OUTPUT}
        }
      `,
    });
  }

  private buildLink(from: number, to: number, points: readonly Vec3[]): LinkVisual {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    const dot = new THREE.Mesh(this.dotGeometry, this.dotMaterial);
    dot.renderOrder = 45;
    dot.visible = false;
    this.group.add(dot);
    return { from, to, curve, length: curve.getLength(), dot };
  }

  private addInner(stations: readonly number[], curves: THREE.CatmullRomCurve3[], ink: THREE.Color): void {
    const spots = stations.flatMap((key) =>
      this.overlay!.stations[key]!.markers.map((m) => ({
        key,
        position: new THREE.Vector3(...m.position),
        rank: m.kind === 'cavity' ? ('own' as const) : ('linked' as const),
      })),
    );
    const bundle = new StrandBundle(this.xray.uniforms, curves.map((curve) => ({ curve })), spots, this.overlay!.style === 'flow');
    bundle.setLook(ink);
    this.group.add(bundle.group);
    const window = this.xray.add(
      curves.length ? curves.flatMap(spotsAlong) : spots.map(({ position }) => ({ position, radius: CAVITY_WINDOW })),
    );
    this.inner.push({ stations, bundle, window });
  }

  private addSurfaceLine({ curve, length }: LinkVisual, color: THREE.Color, ghostColor: THREE.Color, style: 'dashed' | 'flow'): void {
    const isLight = this.ink === 'light';
    const geometry = new THREE.TubeGeometry(curve, Math.max(12, curve.points.length * 2), LINK_RADIUS, 6, false);
    const isDashed = style === 'dashed';
    const vertexShader = `
      uniform vec2 uViewport;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float pxPerUnit = uViewport.y * projectionMatrix[1][1] / (2.0 * max(0.1, -mv.z));
        mv.xyz += normalize(normalMatrix * normal) * max(0.0, ${LINK_MIN_PX.toFixed(1)} / pxPerUnit - ${LINK_RADIUS});
        gl_Position = projectionMatrix * mv;
      }
    `;
    const mainMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      toneMapped: false,
      uniforms: {
        uColor: { value: this.deepen(color) },
        uLength: { value: length },
        uTime: this.timeUniform,
        uIsLight: { value: isLight ? 1.0 : 0.0 },
        uViewport: this.viewportUniform,
      },
      vertexShader,
      fragmentShader: isDashed
        ? `
        uniform vec3 uColor;
        uniform float uLength;
        uniform float uIsLight;
        varying vec2 vUv;
        void main() {
          float s = mod(vUv.x * uLength, ${(DASH_SIZE + GAP_SIZE).toFixed(4)});
          if (s > ${DASH_SIZE.toFixed(4)}) discard;
          vec3 col = uIsLight > 0.5 ? uColor : min(vec3(2.2), uColor * 1.45);
          gl_FragColor = vec4(col, 0.92);
          ${INK_OUTPUT}
        }
      `
        : `
        uniform vec3 uColor;
        uniform float uLength;
        uniform float uTime;
        uniform float uIsLight;
        varying vec2 vUv;
        void main() {
          float pulse = pow(fract(vUv.x * uLength / 0.42 - uTime * 0.45), 5.0);
          if (uIsLight > 0.5) {
            gl_FragColor = vec4(mix(uColor, vec3(1.0, 0.95, 0.85), pulse * 0.55), 0.88);
          } else {
            gl_FragColor = vec4(min(vec3(2.2), uColor * (0.95 + pulse * 1.45)), 0.94);
          }
          ${INK_OUTPUT}
        }
      `,
    });

    const ghostMat = new THREE.ShaderMaterial({
      transparent: true,
      blending: isLight ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.GreaterDepth,
      toneMapped: false,
      uniforms: {
        uShadowColor: { value: this.deepen(ghostColor) },
        uLength: { value: length },
        uAlpha: { value: isLight ? 0.28 : 0.26 },
        uScale: { value: isLight ? 0.85 : 0.24 },
        uViewport: this.viewportUniform,
      },
      vertexShader,
      fragmentShader: isDashed
        ? `
        uniform vec3 uShadowColor;
        uniform float uLength;
        uniform float uAlpha;
        uniform float uScale;
        varying vec2 vUv;
        void main() {
          float s = mod(vUv.x * uLength, ${(DASH_SIZE + GAP_SIZE).toFixed(4)});
          if (s > ${DASH_SIZE.toFixed(4)}) discard;
          gl_FragColor = vec4(uShadowColor * uScale, uAlpha);
          ${INK_OUTPUT}
        }
      `
        : `
        uniform vec3 uShadowColor;
        uniform float uAlpha;
        uniform float uScale;
        varying vec2 vUv;
        void main() {
          gl_FragColor = vec4(uShadowColor * uScale, uAlpha);
          ${INK_OUTPUT}
        }
      `,
    });

    const main = new THREE.Mesh(geometry, mainMat);
    main.renderOrder = 26;
    const ghost = new THREE.Mesh(geometry, ghostMat);
    ghost.renderOrder = 27;
    this.group.add(main, ghost);
    this.ownedGeometries.push(geometry);
    this.ownedMaterials.push(mainMat, ghostMat);
  }

  private applyFocus(timeSec = 0): void {
    const breathe = 1 + (this.reducedMotion ? 0 : 0.15 * (1 + Math.sin(timeSec * Math.PI * 2 * BREATHE_HZ)));
    for (const v of this.markers) {
      const focused = v.station === this.focusIndex;
      const scale = focused ? breathe : 1;
      v.main.visible = v.ghost.visible = this.isShown(v.station);
      if (v.mainUniforms && v.ghostUniforms) {
        v.mainUniforms['uScale']!.value = v.ghostUniforms['uScale']!.value = scale;
        v.mainUniforms['uBrightness']!.value = focused ? 1.65 : 1.0;
        v.ghostUniforms['uBrightness']!.value = focused ? 0.34 : 0.2;
      } else {
        v.main.scale.setScalar(scale);
        v.ghost.scale.setScalar(scale);
      }
    }
    for (const { stations, bundle, window } of this.inner) {
      bundle.group.visible = window.visible = stations.some((i) => this.isShown(i));
      bundle.focus(this.focusIndex, timeSec);
    }
  }

  private hideLabel(): void {
    this.label.classList.remove('visible');
  }

  private clearOverlayObjects(): void {
    this.group.clear();
    for (const { bundle, window } of this.inner) {
      bundle.dispose();
      this.xray.remove(window);
    }
    this.inner = [];
    this.links = [];
    this.markers = [];
    this.traces = [];
    this.loopDots = [];
    this.loopCurves = [];
    this.loopCumulative = [];
    this.loopTotalLength = 0;

    for (const g of this.ownedGeometries) g.dispose();
    for (const m of this.ownedMaterials) m.dispose();
    this.ownedGeometries = [];
    this.ownedMaterials = [];
  }
}
