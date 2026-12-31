// 灯下三维经脉人偶的交互层：零框架、纯 DOM，人偶直接站在纸面上，嵌入与全屏共用一棵节点；没有 WebGL 时留下文字。

import type {
  AtlasData,
  BodyStyle,
  MeridianArtifactSpec,
  MeridianMode,
  MeridianPathSpec,
  MeridianStepSpec,
  SceneTheme,
  Side,
  TcmAtlasData,
  Vec3,
  ViewPreset,
} from './types.ts';
import { createMeridianEngine, type MeridianEngine } from './engine/engine.ts';
import { BLADDER_BRANCH_LABELS, meridianColor } from './palette.ts';
import { getMeridian, getMeridianPointIds, searchPoints, sideIndex } from './query.ts';
import { buildStepRouteOverlay, pointsBeyondCloseup } from './landmarks.ts';
import { restingOpacity } from './solidity.ts';
import { resolveTcmNode, specNeedsTcmData } from './tcm.ts';
import { createTourState, ringFraction, updateTour, type TourState } from './tour.ts';
import { ChimeSynth, pitchForMeridian } from './audio/chime.ts';
import { createAudioEngine } from './audio/voice.ts';
import type { AudioEngine } from './audio/types.ts';

const DEFAULT_DISCLAIMER = '学习示意，不作取穴、诊疗或修炼依据。';
const MAX_ACTIVE_WEBGL = 2;

export interface MountConfig {
  atlasUrl: string;
  modelUrl: string;
  tcmUrl?: string;
  /** 原书扫描图对照的媒体路径前缀，默认 '/media/' */
  mediaBaseUrl?: string;
  /** 可选 361 穴语音目录 URL（含 manifest.json）；配置后打开声音并点穴时播报穴名 */
  voiceBaseUrl?: string;
}

function resolvePlateSrc(src: string, mediaBaseUrl?: string): string {
  if (/^(?:https?:)?\//.test(src)) return src;
  const base = mediaBaseUrl ?? '/media/';
  return base.endsWith('/') ? `${base}${src}` : `${base}/${src}`;
}

// ---- 全局共享数据缓存、主题观察与 WebGL 活跃池 ----

let atlasDataPromise: Promise<AtlasData> | null = null;
function loadAtlasData(url: string): Promise<AtlasData> {
  if (!atlasDataPromise) {
    atlasDataPromise = fetch(url).then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<AtlasData>;
    }).catch((err) => {
      atlasDataPromise = null;
      throw err;
    });
  }
  return atlasDataPromise;
}

let tcmDataPromise: Promise<TcmAtlasData | null> | null = null;
function loadTcmData(url?: string): Promise<TcmAtlasData | null> {
  if (!url) return Promise.resolve(null);
  if (!tcmDataPromise) {
    tcmDataPromise = fetch(url).then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<TcmAtlasData>;
    }).catch(() => {
      tcmDataPromise = null;
      return null;
    });
  }
  return tcmDataPromise;
}

function detectPageTheme(): SceneTheme {
  const explicit = document.documentElement.getAttribute('data-theme');
  if (explicit === 'dark') return 'dark';
  if (explicit === 'light') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

const themeListeners = new Set<(theme: SceneTheme) => void>();
let themeWatcherReady = false;
function subscribePageTheme(fn: (theme: SceneTheme) => void): () => void {
  if (!themeWatcherReady) {
    themeWatcherReady = true;
    const notify = () => {
      const t = detectPageTheme();
      for (const cb of themeListeners) cb(t);
    };
    const mo = new MutationObserver(notify);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-pure'] });
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', notify);
  }
  themeListeners.add(fn);
  return () => themeListeners.delete(fn);
}

interface PoolEntry {
  lastUsed: number;
  pinned: () => boolean;
  evict: () => void;
}
const activePool: PoolEntry[] = [];

function claimWebGLSlot(entry: PoolEntry) {
  entry.lastUsed = performance.now();
  if (!activePool.includes(entry)) activePool.push(entry);
  while (activePool.length > MAX_ACTIVE_WEBGL) {
    const victims = activePool.filter((e) => e !== entry && !e.pinned()).sort((a, b) => a.lastUsed - b.lastUsed);
    const victim = victims[0];
    if (!victim) break;
    activePool.splice(activePool.indexOf(victim), 1);
    victim.evict();
  }
}

function releaseWebGLSlot(entry: PoolEntry) {
  const idx = activePool.indexOf(entry);
  if (idx >= 0) activePool.splice(idx, 1);
}

let webglOk: boolean | null = null;
function webglAvailable(): boolean {
  if (webglOk !== null) return webglOk;
  try {
    // three 只认 WebGL2；探测用的上下文当场释放，不占浏览器的名额
    const gl = document.createElement('canvas').getContext('webgl2');
    webglOk = Boolean(gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    webglOk = false;
  }
  return webglOk;
}

// ---- DOM 与 SVG 极简构建辅助（零 innerHTML） ----

const SVG_NS = 'http://www.w3.org/2000/svg';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | null | undefined> = {},
  ...children: Array<Node | string | null | undefined | false>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = String(v);
    else if (k === 'text') node.textContent = String(v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) {
    if (c !== null && c !== undefined && c !== false) node.append(c);
  }
  return node;
}

function icon(paths: string[], size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

const ICONS = {
  play: ['M8 5.5v13l10.5-6.5z'],
  pause: ['M8.5 6v12', 'M15.5 6v12'],
  prev: ['M15 6l-6 6 6 6'],
  next: ['M9 6l6 6-6 6'],
  tune: ['M4 8h9', 'M19 8h1', 'M4 16h1', 'M11 16h9', 'M16 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', 'M8 13.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'],
  expand: ['M14.5 4H20v5.5', 'M9.5 20H4v-5.5', 'M20 4l-6.5 6.5', 'M4 20l6.5-6.5'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  plus: ['M12 5v14', 'M5 12h14'],
  minus: ['M5 12h14'],
  eye: ['M2.5 12s3.6-6 9.5-6 9.5 6 9.5 6-3.6 6-9.5 6-9.5-6-9.5-6z', 'M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z'],
  eyeOff: ['M2.5 12s3.6 6 9.5 6 9.5-6 9.5-6'],
  search: ['M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z', 'M20 20l-4.8-4.8'],
  down: ['M7 10l5 5 5-5'],
  plate: ['M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z', 'M4 15.5l4.5-4.5 3.5 3.5 2.5-2.5 5.5 5.5', 'M9 9a1 1 0 1 0 0 .01'],
};

/** WHO 译文里的穴位编号换成穴名，B-cun（骨度分寸）写作「寸」，f-cun（手指同身寸）写作「指寸」。 */
function readableLocation(data: AtlasData, text: string): string {
  return text
    .replace(/\s*B-cun/g, ' 寸')
    .replace(/\s*f-cun/g, ' 指寸')
    .replace(/\s*\b([A-Z]{2}\d{1,2})\b\s*/g, (all, id: string) => data.points[id]?.name ?? all);
}

/** 画布要和它所在的纸面同色：沿祖先找到第一个不透明的底色，换算成 sRGB 十六进制。 */
function surfaceColor(from: HTMLElement): string {
  const probe = document.createElement('canvas');
  probe.width = probe.height = 1;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '#ffffff';
  for (let node: HTMLElement | null = from; node; node = node.parentElement) {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = 'rgba(0,0,0,0)';
    ctx.fillStyle = getComputedStyle(node).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    if (a === 255) return `#${[r!, g!, b!].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  }
  return detectPageTheme() === 'dark' ? '#111a1a' : '#ffffff';
}

const WIDE_FROM = 680;

// ---- 单实例 3D 经脉交互组件 ----

/**
 * 一张图只有三样东西：站在纸面上的人偶、一段随步骤更换的文字、一条走步条。
 * 说明区同一时刻只讲一件事（步骤 / 穴位 / 经脉 / 步骤目录）；显示设置收进一个按钮，查穴与经脉清单只在全屏里打开。
 */
export function mountMeridianArtifact(
  mount: HTMLElement,
  detailBox: HTMLElement,
  spec: MeridianArtifactSpec,
  config: MountConfig,
) {
  detailBox.hidden = true;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const audio = new ChimeSynth();
  audio.setMuted(true);
  let voiceAudio: AudioEngine | null = null;
  let voiceEnabled = false;

  // 状态。当前步骤只存在 tour.index 里，不另存一份，前后翻与点选才不会错位。
  type CaptionMode = 'step' | 'point' | 'extra' | 'meridian' | 'list';
  let atlasData: AtlasData | null = null;
  let tcmData: TcmAtlasData | null = null;
  let engine: MeridianEngine | null = null;
  let fallbackReason: string | null = null;
  let isVisible = false;
  let isFullscreen = false;
  let isWide = false;
  let drawerOpen = false;

  const artifactMode: MeridianMode = spec.mode ?? 'meridian';
  let mode: CaptionMode = 'step';
  let bodyStyle: BodyStyle = spec.style ?? (spec.preset === 'rendu' || artifactMode === 'divergent' ? 'jade' : 'realistic');
  let bodyOpacity = restingOpacity(bodyStyle, artifactMode, spec.opacity);
  let opacityTouched = false;
  let side: Side = spec.side === 'right' ? 'right' : 'left';
  let showInternal = spec.showInternal ?? (spec.preset === 'twelve' || artifactMode === 'divergent');
  let showGuides = spec.showGuides ?? (artifactMode === 'meridian');
  let visibleMeridians: string[] = [...spec.meridians];
  let currentMeridian: string = spec.focusMeridian || visibleMeridians[0] || 'lu';
  /** 这一步同时讲到的、读者自己点开的几条经，与当前经脉一样要画清楚 */
  let litMeridians: string[] = [];
  let selectedPointId: string | null = null;
  let selectedExtraId: string | null = null;
  let tour: TourState = createTourState(8);
  let tourRaf = 0;
  let tourLastTime = 0;

  let routeStepToStation = new Map<number, number>();
  let routeStationToStep = new Map<number, number>();
  let routeStationViews: Array<{ position: [number, number, number]; target: [number, number, number] } | null> = [];

  const steps = spec.steps;

  // ---- DOM ----

  const root = el('div', { class: 'dx-ma', lang: 'zh-Hans' });
  mount.replaceChildren(root);

  const canvasHost = el('div', { class: 'dx-ma-canvas', tabindex: '0', role: 'application', 'aria-label': '经脉人偶，可拖动旋转、点选穴位；左右方向键换步，空格播放' });
  const placeholder = el('div', { class: 'dx-ma-placeholder' }, el('span', { class: 'dx-ma-spinner', role: 'status', 'aria-label': '人偶载入中' }));
  const stage = el('div', { class: 'dx-ma-stage' }, canvasHost, placeholder);

  const iconBtn = (cls: string, label: string, paths: string[], attrs: Record<string, string> = {}) =>
    el('button', { type: 'button', class: `dx-ma-icon ${cls}`, 'aria-label': label, title: label, ...attrs }, icon(paths, 18));

  const findBtn = iconBtn('dx-ma-find', '查穴位与经脉', ICONS.search, { 'aria-expanded': 'false' });
  const origBtn = spec.originalPlate
    ? el('button', { type: 'button', class: 'dx-ma-orig-btn', 'aria-label': '对照原书图版', title: '对照原书图版' }, icon(ICONS.plate, 16), el('span', { text: '原图' }))
    : null;
  const tuneBtn = iconBtn('dx-ma-tune', '显示设置', ICONS.tune, { 'aria-expanded': 'false' });
  const fullBtn = iconBtn('dx-ma-full', '全屏', ICONS.expand);
  const fsTitle = el('p', { class: 'dx-ma-fs-title', text: mount.closest('.artifact')?.querySelector('.artifact-title')?.textContent?.trim() || '经脉人偶' });
  const barStart = el('div', { class: 'dx-ma-bar-start' }, findBtn, fsTitle);
  const barEnd = el('div', { class: 'dx-ma-bar-end' }, origBtn, tuneBtn, fullBtn);
  const settings = el('div', { class: 'dx-ma-settings', hidden: true, role: 'group', 'aria-label': '显示设置' });

  const caption = el('div', { class: 'dx-ma-caption' });
  const prevBtn = iconBtn('dx-ma-prev', '上一步', ICONS.prev);
  const playBtn = iconBtn('dx-ma-play', '播放', ICONS.play);
  const nextBtn = iconBtn('dx-ma-next', '下一步', ICONS.next);
  const ticks = el('div', { class: 'dx-ma-ticks', role: 'group', 'aria-label': '步骤' });
  const tickButtons = steps.map((st, i) => {
    const b = el('button', { type: 'button', class: 'dx-ma-tick', 'aria-label': `第 ${i + 1} 步，${st.label}`, title: st.label }, el('span', {}));
    b.addEventListener('click', () => dispatchTour({ type: 'SEEK', index: i }));
    return b;
  });
  ticks.append(...tickButtons);
  const walk = el('div', { class: 'dx-ma-walk', role: 'group', 'aria-label': '循行' }, prevBtn, playBtn, nextBtn, ticks);
  const note = el('p', { class: 'dx-ma-note', text: spec.disclaimer || DEFAULT_DISCLAIMER });
  const sidePanel = el('div', { class: 'dx-ma-side' }, caption, walk, note);

  const drawer = el('aside', { class: 'dx-ma-drawer', hidden: true, 'aria-label': '穴位与经脉' });
  const searchInput = el('input', { type: 'search', class: 'dx-ma-search', placeholder: '穴名、拼音或编号', 'aria-label': '查穴位' });
  const drawerBody = el('div', { class: 'dx-ma-drawer-body' });
  drawer.append(searchInput, drawerBody);

  // 嵌入与全屏用同一棵节点，进出全屏只搬位置，不重建画布
  const layout = el('div', { class: 'dx-ma-layout' }, stage, sidePanel, drawer, barStart, barEnd, settings);
  root.append(layout);

  const dialog = el('dialog', { class: 'dx-ma-dialog', 'aria-label': fsTitle.textContent, lang: 'zh-Hans' });
  document.body.append(dialog);

  // ---- 原书扫描图对照弹窗（按需懒加载 /media/<src>，保留原有权限隔离） ----
  let origDialog: HTMLDialogElement | null = null;
  function openOriginalPlate() {
    const plate = spec.originalPlate;
    if (!plate) return;
    if (!origDialog) {
      const closeOrig = iconBtn('dx-ma-orig-close', '关闭原图', ICONS.close);
      const zoomOrig = el('button', { type: 'button', class: 'dx-ma-orig-zoom', text: '放大细看', 'aria-pressed': 'false' });
      const meta = el('div', { class: 'dx-ma-orig-meta' },
        el('strong', { text: fsTitle.textContent || plate.alt }),
        plate.scene ? el('span', { text: plate.scene }) : null,
      );
      const img = el('img', {
        class: 'dx-ma-orig-img',
        src: resolvePlateSrc(plate.src, config.mediaBaseUrl),
        alt: plate.alt,
        width: String(plate.width),
        height: String(plate.height),
        decoding: 'async',
      });
      const imgStage = el('div', { class: 'dx-ma-orig-stage' }, img);
      const head = el('header', { class: 'dx-ma-orig-head' }, meta, el('div', { class: 'dx-ma-orig-actions' }, zoomOrig, closeOrig));
      const box = el('div', { class: 'dx-ma-orig-box' }, head, imgStage);
      origDialog = el('dialog', { class: 'dx-ma-orig-dialog', 'aria-label': `原书图版：${plate.alt}`, lang: 'zh-Hans' }, box);
      document.body.append(origDialog);

      const setZoom = (zoomed: boolean) => {
        imgStage.classList.toggle('is-zoomed', zoomed);
        zoomOrig.setAttribute('aria-pressed', String(zoomed));
        zoomOrig.textContent = zoomed ? '适合屏幕' : '放大细看';
      };
      zoomOrig.addEventListener('click', () => setZoom(!imgStage.classList.contains('is-zoomed')));
      img.addEventListener('click', () => setZoom(!imgStage.classList.contains('is-zoomed')));
      closeOrig.addEventListener('click', () => origDialog?.close());
      origDialog.addEventListener('click', (e) => {
        if (e.target === origDialog) origDialog?.close();
      });
      origDialog.addEventListener('close', () => origBtn?.focus({ preventScroll: true }));
    }
    if (typeof origDialog.showModal === 'function') origDialog.showModal();
    else origDialog.setAttribute('open', '');
  }
  origBtn?.addEventListener('click', openOriginalPlate);

  // ---- 布局 ----

  function syncLayout() {
    const w = layout.clientWidth;
    if (!w) return;
    isWide = w >= WIDE_FROM && !fallbackReason;
    layout.classList.toggle('is-wide', isWide);
    layout.classList.toggle('is-fallback', Boolean(fallbackReason));
    // 宽版文字压在画布右侧，人偶在剩下的空当里居中
    engine?.setViewportInsets({
      top: 0,
      bottom: 0,
      left: isWide && drawerOpen ? drawer.offsetWidth : 0,
      right: isWide ? sidePanel.offsetWidth : 0,
    });
  }
  const layoutObserver = new ResizeObserver(syncLayout);
  layoutObserver.observe(layout);

  function syncTheme() {
    const surface = surfaceColor(stage);
    layout.style.setProperty('--ma-surface', surface);
    engine?.setTheme(detectPageTheme(), surface);
  }

  /** 只有看得见（或全屏）且不在纯净阅读里才渲染 */
  function syncPaused() {
    const pure = document.documentElement.dataset.pure === '1';
    engine?.setPaused(!isFullscreen && (pure || !isVisible));
  }

  const unsubTheme = subscribePageTheme(() => {
    syncTheme();
    syncPaused();
    if (drawerOpen) renderDrawer();
  });

  // ---- 步骤与选中 ----

  const activeStep = (): MeridianStepSpec | undefined => steps[tour.index];

  function rebuildRouteOverlay() {
    if (!atlasData) return;
    const { overlay, stepToStation, stationViews } = buildStepRouteOverlay(atlasData, steps, side, {
      color: spec.routeColor || (spec.preset === 'rendu' ? '#e8c66a' : '#7fe7d8'),
      style: spec.routeStyle ?? (steps.some((s) => Boolean(s.landmark)) ? 'flow' : 'none'),
      loop: Boolean(spec.routeLoop),
    });
    routeStepToStation = stepToStation;
    routeStationToStep = new Map();
    for (const [k, v] of stepToStation) routeStationToStep.set(v, k);
    routeStationViews = stationViews;
    engine?.setRouteOverlay(overlay);
  }

  function frameOverview(presetView?: ViewPreset | null, fly = true) {
    // 任督 / 小周天 / 闭环丹道图采用 3/4 侧前斜角，使背侧督脉与胸腹任脉在三维景深上自然分离
    const isSagittalOrbit = spec.preset === 'rendu' || Boolean(spec.routeLoop);
    if (isSagittalOrbit && (!presetView || presetView === 'front' || presetView === 'left')) {
      engine?.setOverview([0.76, 0.08, 0.64], 1.06, fly);
      return;
    }
    if (isSagittalOrbit && presetView === 'right') {
      engine?.setOverview([-0.76, 0.08, 0.64], 1.06, fly);
      return;
    }
    engine?.setView(presetView ?? spec.view ?? 'front', fly);
  }

  /** 把散在各处的几个位置一起收进画面；上下拉开大半个人高时就看全身，不把头脚切掉 */
  function frameSpread(targets: readonly Vec3[], view: ViewPreset, fly: boolean) {
    const heights = targets.map((p) => p[1]);
    const span = Math.max(...heights) - Math.min(...heights);
    if (atlasData && span > atlasData.model.height * 0.7) engine?.setView(view, fly);
    else engine?.frameTargets(targets, view, 1.2, fly);
  }

  function chime() {
    if (atlasData) audio.play(pitchForMeridian(getMeridian(atlasData, currentMeridian)));
  }

  function ensureVoiceAudio(): AudioEngine | null {
    if (!config.voiceBaseUrl || !atlasData) return null;
    if (!voiceAudio) {
      voiceAudio = createAudioEngine({
        data: atlasData,
        voiceBaseUrl: config.voiceBaseUrl,
        settings: { muted: !voiceEnabled, chime: false, voice: voiceEnabled, volume: 0.85 },
      });
    }
    return voiceAudio;
  }

  function announcePointVoice(pointId: string) {
    if (!voiceEnabled || !config.voiceBaseUrl) return;
    const va = ensureVoiceAudio();
    if (!va) return;
    void va.unlock().then(() => va.announcePoint(pointId));
  }

  /** 体内路线旁边要画脏腑的样子，脏腑数据等到用时才取；取不到就只画线 */
  function loadOrgans() {
    if (!showInternal || tcmData) return;
    void loadTcmData(config.tcmUrl).then((loaded) => {
      if (!loaded || disposed || tcmData) return;
      tcmData = loaded;
      engine?.setTcmData(loaded);
    });
  }

  function showInternalRoutes(visible: boolean) {
    showInternal = visible;
    engine?.setInternalVisible(visible);
    loadOrgans();
  }

  /** 把 tour.index 指着的那一步画出来 */
  function applyStep(opts: { fly?: boolean; trace?: boolean; chime?: boolean; initial?: boolean } = {}) {
    const st = activeStep();
    if (!st) return;
    mode = 'step';

    const hasCustomMeridians = st.meridians !== undefined && st.meridians !== null;
    const stMeridians = hasCustomMeridians ? st.meridians! : spec.meridians;
    // 经筋/皮部/骨度/奇穴等模式下允许不绘制标准细经脉管线（stMeridians 为空数组时保持清爽）
    visibleMeridians = spec.preset === 'twelve'
      ? [...new Set([...spec.meridians, ...stMeridians])]
      : [...stMeridians];

    const stAllPoints = st.points ?? [];
    const stWhoPoints = stAllPoints.filter((id) => !id.startsWith('EX-'));
    const stExtraPoints = stAllPoints.filter((id) => id.startsWith('EX-'));
    // 分区图每步都列着整幅图的经脉，讲的只是点到的穴位所在的那几条
    const regionMeridians = artifactMode === 'region'
      ? [...new Set(stWhoPoints.flatMap((id) => atlasData?.points[id]?.meridianId ?? []))].filter((id) => stMeridians.includes(id))
      : [];
    litMeridians = regionMeridians.length ? regionMeridians : [...(st.meridians ?? [])];
    currentMeridian = regionMeridians[0] ?? st.meridians?.[0] ?? spec.focusMeridian ?? visibleMeridians[0] ?? 'lu';

    if (typeof st.showInternal === 'boolean') showInternalRoutes(st.showInternal);

    const stRefPoints = [...new Set([...(spec.referencePoints ?? []), ...(st.referencePoints ?? [])])];
    const primaryPoint = stWhoPoints[0] ?? null;
    const stationIdx = routeStepToStation.get(tour.index);

    // 六经皮部着色层
    const cutaneousActive = artifactMode === 'cutaneous' || Boolean(st.zones?.length);
    engine?.setCutaneousZones(st.zones ?? null, cutaneousActive);

    // 自定义中医语义叠加层（经筋宽带、经别双线、脏腑光腔、标尺括号、参照穴 △、奇穴、引线注字）
    const activePaths: MeridianPathSpec[] = st.paths ?? [];
    const contextPaths: MeridianPathSpec[] = (artifactMode === 'sinew' || artifactMode === 'divergent')
      ? steps.flatMap((s, idx) => (idx === tour.index ? [] : (s.paths ?? [])))
      : [];
    const showLabels = st.showLabels ?? spec.showLabels ?? (artifactMode !== 'meridian');
    const hasOverlay =
      activePaths.length > 0 ||
      contextPaths.length > 0 ||
      Boolean(st.callouts?.length) ||
      Boolean(st.brackets?.length) ||
      Boolean(st.organs?.length) ||
      stExtraPoints.length > 0 ||
      stRefPoints.length > 0 ||
      (showLabels && stAllPoints.length > 0);

    const stepSidePref = st.side ?? spec.side ?? null;
    const activeSide: Side = stepSidePref === 'right' ? 'right' : stepSidePref === 'left' ? 'left' : side;
    if (stepSidePref === 'left' || stepSidePref === 'right') side = stepSidePref;

    if (hasOverlay) {
      engine?.setTcmOverlay({
        mode: artifactMode,
        side: activeSide,
        sidePref: stepSidePref,
        primaryMeridianId: currentMeridian,
        activePaths,
        contextPaths,
        callouts: st.callouts ?? [],
        brackets: st.brackets ?? [],
        organs: st.organs ?? [],
        extraPoints: stExtraPoints,
        referencePoints: stRefPoints,
        autoPointLabels: showLabels ? stAllPoints : [],
      });
    } else {
      engine?.setTcmOverlay(null);
    }

    const stepFrame = st.frame ?? spec.frame ?? 'whole';
    const isWholeMeridianStep = stationIdx === undefined && stepFrame !== 'tight' && Boolean(st.meridians?.length) && (stWhoPoints.length !== 1 || Boolean(st.view));

    engine?.setVisibleMeridians(visibleMeridians, currentMeridian, litMeridians);
    engine?.setHighlightPoints(stWhoPoints);
    selectedPointId = null;
    selectedExtraId = null;

    if (stationIdx !== undefined) {
      const closeup = routeStationViews[stationIdx] ?? null;
      const motion = { fly: opts.fly ?? true, trace: opts.trace ?? false };
      const spread = atlasData && closeup && !opts.initial ? pointsBeyondCloseup(atlasData, closeup, stWhoPoints, side) : null;
      engine?.focusPoint(null, side, { camera: false });
      if (opts.initial) {
        engine?.focusRouteStation(stationIdx, null);
        frameOverview(st.view ?? spec.view, false);
      } else if (spread) {
        // 一步讲了好几处，特写装不下：按这一步要的方向把几处连同体内线一起收进画面
        engine?.focusRouteStation(stationIdx, null, motion);
        frameSpread([...spread, ...(engine?.getInternalFramePoints() ?? [])], st.view ?? spec.view ?? 'front', motion.fly);
      } else {
        engine?.focusRouteStation(stationIdx, closeup, motion);
      }
    } else if (stepFrame === 'tight' && atlasData) {
      // 会阴、长强不推特写，回落全身视角
      const sensitiveOnly = stWhoPoints.length > 0 && stWhoPoints.every((id) => id === 'CV1' || id === 'GV1');
      if (sensitiveOnly) {
        engine?.focusRouteStation(null, null);
        engine?.focusPoint(null, side, { camera: false });
        frameOverview(st.view ?? spec.view, opts.fly ?? !opts.initial);
      } else {
        // 局部框景：汇聚本步全部经穴、奇穴、参照穴、路径与标尺坐标自动推近居中
        engine?.focusRouteStation(null, null);
        engine?.focusPoint(null, side, { camera: false });
        const targets: Vec3[] = [...(engine?.getOverlayFramePoints() ?? [])];
        for (const pid of stWhoPoints) {
          const node = resolveTcmNode(atlasData, tcmData, pid, activeSide, stepSidePref);
          if (node) targets.push(...node.positions);
        }
        if (targets.length) {
          engine?.frameTargets(targets, st.view ?? spec.view ?? 'front', 1.48, opts.fly ?? !opts.initial);
        } else {
          frameOverview(st.view ?? spec.view, opts.fly ?? !opts.initial);
        }
      }
    } else if (primaryPoint && !opts.initial && !isWholeMeridianStep && artifactMode === 'meridian') {
      selectedPointId = primaryPoint;
      engine?.focusRouteStation(null, null);
      engine?.focusPoint(primaryPoint, side, { fly: opts.fly ?? true, camera: primaryPoint !== 'CV1' && primaryPoint !== 'GV1', trace: opts.trace ?? false, meridianId: currentMeridian });
    } else {
      // 首帧与整经步骤都看全身，等读者点穴再推近
      engine?.focusRouteStation(null, null);
      engine?.focusPoint(null, side, { camera: false });
      frameOverview(st.view ?? spec.view, opts.fly ?? !opts.initial);
    }

    if (opts.chime) chime();
    renderAll();
  }

  function focusExtraPoint(extraId: string) {
    const ex = tcmData?.extraPoints[extraId];
    if (!ex || !atlasData) return;
    pauseTour();
    selectedPointId = null;
    selectedExtraId = extraId;
    mode = 'extra';
    const node = resolveTcmNode(atlasData, tcmData, extraId, side, activeStep()?.side ?? spec.side ?? null);
    if (node && node.positions.length) {
      engine?.frameTargets(node.positions, activeStep()?.view ?? spec.view ?? 'front', 1.65, true);
    }
    chime();
    renderAll();
  }

  function focusAnyPoint(pointId: string, pointSide?: Side) {
    const pt = atlasData?.points[pointId];
    if (!pt) return;
    pauseTour();
    if (pointSide) side = pointSide;
    selectedPointId = pointId;
    mode = 'point';
    if (!visibleMeridians.includes(pt.meridianId)) visibleMeridians = [...visibleMeridians, pt.meridianId];
    currentMeridian = pt.meridianId;

    // 当前这一步没提到此穴、别的步骤提到了，就把步骤带过去
    if (!activeStep()?.points?.includes(pointId)) {
      const matched = steps.findIndex((s) => s.points?.includes(pointId));
      if (matched >= 0) tour = updateTour(tour, { type: 'SEEK', index: matched }, steps.length);
    }

    engine?.setVisibleMeridians(visibleMeridians, currentMeridian, litMeridians);
    engine?.focusRouteStation(null, null);
    // 会阴、长强不推特写，停在全身视角里标出位置
    const wholeBody = pointId === 'CV1' || pointId === 'GV1';
    engine?.focusPoint(pointId, side, { fly: true, camera: !wholeBody, trace: true, meridianId: currentMeridian });
    if (wholeBody) engine?.setView(pointId === 'GV1' ? 'back' : 'front', true);
    chime();
    announcePointVoice(pointId);
    renderAll();
  }

  function focusMeridian(id: string) {
    pauseTour();
    if (!visibleMeridians.includes(id)) visibleMeridians = [...visibleMeridians, id];
    currentMeridian = id;
    litMeridians = [];
    selectedPointId = null;
    mode = 'meridian';
    engine?.setVisibleMeridians(visibleMeridians, currentMeridian, litMeridians);
    engine?.focusRouteStation(null, null);
    engine?.focusPoint(null, side, { camera: false });
    engine?.setView(id === 'bl' || id === 'gv' ? 'back' : 'front', true);
    chime();
    renderAll();
  }

  // ---- 自动播放 ----

  function pauseTour() {
    if (tour.status === 'playing') dispatchTour({ type: 'PAUSE' });
  }

  function tickTour(now: number) {
    tourRaf = 0;
    if (tour.status !== 'playing') return;
    const elapsed = Math.min(250, Math.max(0, now - tourLastTime));
    tourLastTime = now;
    const prevIdx = tour.index;
    tour = updateTour(tour, { type: 'TICK', elapsedMs: elapsed }, steps.length);
    if (tour.index !== prevIdx) applyStep({ fly: true, trace: true, chime: true });
    else renderWalk();
    if (tour.status === 'playing') tourRaf = requestAnimationFrame(tickTour);
  }

  function dispatchTour(action: Parameters<typeof updateTour>[1]) {
    const prevIdx = tour.index;
    tour = updateTour(tour, action, steps.length);
    if (tour.status === 'playing') {
      tourLastTime = performance.now();
      if (!tourRaf) tourRaf = requestAnimationFrame(tickTour);
    } else if (tourRaf) {
      cancelAnimationFrame(tourRaf);
      tourRaf = 0;
    }
    const moves = action.type === 'NEXT' || action.type === 'PREVIOUS' || action.type === 'SEEK';
    // 从穴位或经脉说明按播放，先回到当前步骤
    if (moves || (action.type === 'PLAY' && (prevIdx !== tour.index || mode !== 'step'))) {
      applyStep({ fly: true, trace: action.type === 'NEXT', chime: true });
    } else {
      renderWalk();
    }
  }

  const togglePlay = () => dispatchTour({ type: tour.status === 'playing' ? 'PAUSE' : 'PLAY' });

  // ---- 渲染 ----

  let paintedPlaying: boolean | null = null;
  function renderWalk() {
    const playing = tour.status === 'playing';
    if (playing !== paintedPlaying) {
      paintedPlaying = playing;
      playBtn.replaceChildren(icon(playing ? ICONS.pause : ICONS.play, 18));
      playBtn.setAttribute('aria-label', playing ? '暂停' : '播放');
      playBtn.title = playing ? '暂停' : '播放';
    }
    prevBtn.disabled = tour.index <= 0;
    nextBtn.disabled = tour.index >= steps.length - 1;
    const midway = playing || (tour.status === 'paused' && tour.remainingMs < tour.durationSeconds * 1000);
    const fill = midway ? 1 - ringFraction(tour.remainingMs, tour.durationSeconds) : 1;
    tickButtons.forEach((b, i) => {
      if (i === tour.index) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
      b.classList.toggle('is-past', i < tour.index);
      b.style.setProperty('--fill', String(i === tour.index ? fill : 0));
    });
  }

  function pointNames(ids: readonly string[], label: string): HTMLElement | null {
    if (!atlasData) return null;
    const row = el('div', { class: 'dx-ma-points', role: 'group', 'aria-label': label });
    for (const id of ids) {
      if (id.startsWith('EX-')) {
        const ex = tcmData?.extraPoints[id];
        if (!ex) continue;
        const b = el('button', { type: 'button', class: 'dx-ma-point', 'aria-pressed': String(selectedExtraId === id), text: ex.name });
        b.addEventListener('click', () => focusExtraPoint(id));
        row.append(b);
        continue;
      }
      const pt = atlasData.points[id];
      if (!pt) continue;
      const b = el('button', { type: 'button', class: 'dx-ma-point', 'aria-pressed': String(selectedPointId === id), text: pt.name });
      b.addEventListener('click', () => focusAnyPoint(id));
      row.append(b);
    }
    return row.childElementCount ? row : null;
  }

  function backToStep(): HTMLElement {
    const b = el('button', { type: 'button', class: 'dx-ma-back' }, icon(ICONS.prev, 14), el('span', { text: activeStep()?.label ?? '返回' }));
    b.addEventListener('click', () => {
      applyStep({ fly: true });
      caption.querySelector<HTMLElement>('.dx-ma-count')?.focus({ preventScroll: true });
    });
    return b;
  }

  let captionKey = '';
  function renderCaption() {
    const st = activeStep();
    const parts: Array<HTMLElement | null> = [];
    const pt = selectedPointId ? atlasData?.points[selectedPointId] : undefined;
    const ex = selectedExtraId ? tcmData?.extraPoints[selectedExtraId] : undefined;

    if (mode === 'extra' && ex) {
      parts.push(
        backToStep(),
        el('p', { class: 'dx-ma-title', 'aria-live': 'polite' }, ex.name, el('small', { text: `经外奇穴 · ${ex.region}` })),
        el('p', { class: 'dx-ma-text', text: ex.location }),
        el('p', { class: 'dx-ma-sub', text: ex.internal ? '体内或口鼻深部示意，详见原书剖面图。' : '体表空间示意，定位据《腧穴学》。' }),
      );
    } else if (mode === 'point' && pt) {
      const guide = pt.guides?.[sideIndex(pt, side)] ?? null;
      const facts = [
        pt.bladderBranch ? BLADDER_BRANCH_LABELS[pt.bladderBranch] : '',
        guide ? `距${guide.surface === 'front' ? '前' : '后'}正中线 ${guide.cun} 寸` : '',
        '定位据 WHO 西太区 2008 标准',
      ].filter(Boolean).join('，');
      parts.push(
        backToStep(),
        el('p', { class: 'dx-ma-title', 'aria-live': 'polite' }, pt.name, el('small', { text: `${pt.pinyin ? `${pt.pinyin}　` : ''}${pt.id}` })),
        el('p', { class: 'dx-ma-text', text: readableLocation(atlasData!, pt.location) }),
        el('p', { class: 'dx-ma-sub', text: facts }),
      );
    } else if (mode === 'meridian' && atlasData) {
      const m = getMeridian(atlasData, currentMeridian);
      if (m) {
        const ids = getMeridianPointIds(m);
        parts.push(
          backToStep(),
          el('p', { class: 'dx-ma-title', 'aria-live': 'polite' }, m.name, el('small', { text: `${ids.length} 穴` })),
          m.internal ? el('p', { class: 'dx-ma-text', text: m.internal.summary }) : null,
          pointNames(ids, `${m.name}穴位`),
        );
      }
    } else if (st) {
      const count = el('button', { type: 'button', class: 'dx-ma-count', 'aria-expanded': String(mode === 'list'), 'aria-label': `第 ${tour.index + 1} 步，共 ${steps.length} 步，打开目录` },
        el('span', { text: `${tour.index + 1} / ${steps.length}` }), icon(ICONS.down, 14));
      count.addEventListener('click', () => {
        mode = mode === 'list' ? 'step' : 'list';
        renderCaption();
        caption.querySelector<HTMLElement>(mode === 'list' ? '[aria-current]' : '.dx-ma-count')?.focus({ preventScroll: true });
      });
      parts.push(count);
      if (mode === 'list') {
        const ol = el('ol', { class: 'dx-ma-toc' });
        steps.forEach((s, i) => {
          const b = el('button', { type: 'button', 'aria-current': i === tour.index ? 'step' : null, text: s.label });
          b.addEventListener('click', () => {
            dispatchTour({ type: 'SEEK', index: i });
            caption.querySelector<HTMLElement>('.dx-ma-count')?.focus({ preventScroll: true });
          });
          ol.append(el('li', {}, b));
        });
        parts.push(ol);
      } else {
        parts.push(
          el('p', { class: 'dx-ma-title', 'aria-live': 'polite', text: st.label }),
          el('p', { class: 'dx-ma-text', text: st.detail }),
          pointNames(st.points ?? [], '相关穴位'),
          // 查无原文的步骤引文留空，不显示空的“原文”折叠栏
          st.quote ? el('details', { class: 'dx-ma-quote' }, el('summary', { text: '原文' }), el('blockquote', { text: st.quote })) : null,
        );
      }
    }

    if (fallbackReason) parts.push(el('p', { class: 'dx-ma-sub', text: `${fallbackReason}，人偶未显示，文字不受影响。` }));

    const key = `${mode}:${tour.index}:${mode === 'point' ? selectedPointId : mode === 'extra' ? selectedExtraId : ''}:${mode === 'meridian' ? currentMeridian : ''}`;
    const quoteOpen = key === captionKey && Boolean(caption.querySelector('details[open]'));
    const inner = el('div', { class: `dx-ma-caption-in${captionKey && key !== captionKey ? ' is-new' : ''}` });
    for (const p of parts) if (p) inner.append(p);
    if (quoteOpen) inner.querySelector('details')?.setAttribute('open', '');
    if (key !== captionKey) caption.scrollTop = 0;
    captionKey = key;
    caption.replaceChildren(inner);
  }

  function renderDrawer() {
    drawerBody.replaceChildren();
    if (!atlasData) return;
    const data = atlasData;
    const query = searchInput.value.trim();

    if (query) {
      const hits = searchPoints(data, query, 12);
      if (!hits.length) {
        drawerBody.append(el('p', { class: 'dx-ma-sub', text: '没有这个穴位' }));
        return;
      }
      const ul = el('ul', { class: 'dx-ma-rows' });
      for (const pt of hits) {
        const b = el('button', { type: 'button', class: 'dx-ma-row' }, el('span', { text: pt.name }), el('small', { text: `${getMeridian(data, pt.meridianId)?.name ?? ''} ${pt.id}` }));
        b.addEventListener('click', () => {
          focusAnyPoint(pt.id);
          if (!isWide) setDrawer(false);
        });
        ul.append(el('li', {}, b));
      }
      drawerBody.append(ul);
      return;
    }

    const theme = detectPageTheme();
    for (const [title, list] of [
      ['十二正经', data.meridians.filter((m) => m.category === 'regular')],
      ['奇经八脉', data.meridians.filter((m) => m.category !== 'regular')],
    ] as const) {
      const ul = el('ul', { class: 'dx-ma-rows' });
      for (const m of list) {
        const on = visibleMeridians.includes(m.id);
        const dot = el('i', { class: 'dx-ma-dot', 'aria-hidden': 'true' });
        dot.style.backgroundColor = meridianColor(m.id, theme, m.color);
        const b = el('button', { type: 'button', class: `dx-ma-row${on ? '' : ' is-off'}`, 'aria-current': currentMeridian === m.id ? 'true' : null }, dot, el('span', { text: m.name }));
        b.addEventListener('click', () => {
          focusMeridian(m.id);
          if (!isWide) setDrawer(false);
        });
        const eye = el('button', { type: 'button', class: `dx-ma-eye${on ? '' : ' is-off'}`, 'aria-label': `显示${m.name}`, 'aria-pressed': String(on) }, icon(on ? ICONS.eye : ICONS.eyeOff, 16));
        eye.addEventListener('click', () => {
          visibleMeridians = on ? visibleMeridians.filter((x) => x !== m.id) : [...visibleMeridians, m.id];
          if (!on) litMeridians = [...litMeridians, m.id];
          engine?.setVisibleMeridians(visibleMeridians, currentMeridian, litMeridians);
          renderDrawer();
          drawerBody.querySelector<HTMLElement>(`[aria-label="显示${m.name}"]`)?.focus({ preventScroll: true });
        });
        ul.append(el('li', {}, b, eye));
      }
      drawerBody.append(el('p', { class: 'dx-ma-group', text: title }), ul);
    }
  }

  function renderAll() {
    renderCaption();
    renderWalk();
    if (drawerOpen && !searchInput.value.trim()) {
      const top = drawerBody.scrollTop;
      renderDrawer();
      drawerBody.scrollTop = top;
    }
  }

  // ---- 显示设置与查找 ----

  function setDrawer(open: boolean) {
    drawerOpen = open && isFullscreen;
    drawer.hidden = !drawerOpen;
    findBtn.setAttribute('aria-expanded', String(drawerOpen));
    layout.classList.toggle('has-drawer', drawerOpen);
    if (drawerOpen) {
      renderDrawer();
      if (isWide) searchInput.focus({ preventScroll: true });
    } else {
      searchInput.value = '';
    }
    syncLayout();
  }

  function setSettings(open: boolean) {
    settings.hidden = !open;
    tuneBtn.setAttribute('aria-expanded', String(open));
  }

  (function buildSettings() {
    const row = (label: string, ...nodes: Node[]) => el('div', { class: 'dx-ma-set-row' }, el('span', { text: label }), el('div', { class: 'dx-ma-set-opts' }, ...nodes));

    const styleButtons = new Map<BodyStyle, HTMLButtonElement>();
    for (const [val, label] of [['realistic', '写实'], ['jade', '玉质'], ['bronze', '铜人']] as Array<[BodyStyle, string]>) {
      const b = el('button', { type: 'button', class: 'dx-ma-opt', 'aria-pressed': String(val === bodyStyle), text: label });
      b.addEventListener('click', () => {
        bodyStyle = val;
        for (const [k, node] of styleButtons) node.setAttribute('aria-pressed', String(k === val));
        engine?.setBodyStyle(val);
        // 各种材质合适的浓淡不一样；读者自己拖过，就留着读者的
        if (!opacityTouched) {
          bodyOpacity = restingOpacity(val, artifactMode, spec.opacity);
          range.value = String(Math.round(bodyOpacity * 100));
          engine?.setBodyOpacity(bodyOpacity);
        }
      });
      styleButtons.set(val, b);
    }

    const views = ([['front', '正'], ['back', '背'], ['left', '左'], ['right', '右']] as Array<[ViewPreset, string]>).map(([v, text]) => {
      const b = el('button', { type: 'button', class: 'dx-ma-opt', 'aria-label': `${text}面`, text });
      b.addEventListener('click', () => engine?.setView(v, true));
      return b;
    });

    const zoomOut = iconBtn('', '缩小', ICONS.minus);
    const zoomIn = iconBtn('', '放大', ICONS.plus);
    zoomOut.addEventListener('click', () => engine?.zoomBy(1.18));
    zoomIn.addEventListener('click', () => engine?.zoomBy(0.84));

    const range = el('input', { type: 'range', min: '15', max: '100', step: '1', value: String(Math.round(bodyOpacity * 100)), 'aria-label': '人偶浓淡' });
    range.addEventListener('input', () => {
      opacityTouched = true;
      bodyOpacity = Number(range.value) / 100;
      engine?.setBodyOpacity(bodyOpacity);
    });

    const toggle = (label: string, get: () => boolean, set: (v: boolean) => void) => {
      const b = el('button', { type: 'button', class: 'dx-ma-toggle', role: 'switch', 'aria-checked': String(get()) }, el('span', { text: label }), el('i', { 'aria-hidden': 'true' }));
      b.addEventListener('click', () => {
        set(!get());
        b.setAttribute('aria-checked', String(get()));
      });
      return b;
    };
    const internal = toggle('体内路线', () => showInternal, showInternalRoutes);
    const guides = toggle('流向与量尺', () => showGuides, (v) => { showGuides = v; engine?.setGuidesVisible(v); });
    const sound = toggle('五音', () => !audio.isMuted(), (v) => {
      audio.setMuted(!v);
      voiceEnabled = v;
      if (voiceAudio) voiceAudio.configure({ muted: !v, chime: false, voice: v, volume: 0.85 });
      if (v) chime();
    });

    settings.append(
      row('人偶', ...styleButtons.values()),
      row('朝向', ...views),
      row('远近', zoomOut, zoomIn),
      row('浓淡', range),
      internal, guides, sound,
    );
    // 步骤会带着改体内路线，打开时以实际状态为准
    tuneBtn.addEventListener('click', () => {
      const open = settings.hidden;
      internal.setAttribute('aria-checked', String(showInternal));
      sound.setAttribute('aria-checked', String(!audio.isMuted()));
      setSettings(open);
    });
  })();

  // ---- 引擎挂载与上下文活跃池 ----

  const poolEntry: PoolEntry = {
    lastUsed: 0,
    pinned: () => isFullscreen || isVisible,
    evict: () => {
      if (!engine) return;
      const shot = engine.captureSnapshot();
      engine.dispose();
      engine = null;
      placeholder.hidden = false;
      placeholder.replaceChildren();
      if (shot) placeholder.append(el('img', { class: 'dx-ma-snapshot', src: shot, alt: '' }));
    },
  };

  function fallBack(reason: string) {
    fallbackReason = reason;
    placeholder.hidden = true;
    syncLayout();
    renderAll();
  }

  let disposed = false;
  let bootPromise: Promise<void> | null = null;

  function ensureBooted(): Promise<void> {
    if (disposed || fallbackReason) return Promise.resolve();
    if (engine && !bootPromise) {
      claimWebGLSlot(poolEntry);
      return Promise.resolve();
    }
    bootPromise ??= boot().finally(() => {
      bootPromise = null;
      syncPaused();
    });
    return bootPromise;
  }

  async function boot() {
    try {
      const needsTcm = specNeedsTcmData(spec);
      const [aData, tData] = await Promise.all([
        loadAtlasData(config.atlasUrl),
        needsTcm ? loadTcmData(config.tcmUrl) : Promise.resolve(null),
      ]);
      atlasData = aData;
      tcmData = tData;
    } catch {
      fallBack('经脉数据没有载入');
      return;
    }
    if (disposed) return;
    if (!webglAvailable()) {
      fallBack('浏览器未启用 WebGL');
      return;
    }
    renderAll();

    claimWebGLSlot(poolEntry);
    try {
      const st0 = activeStep();
      engine = createMeridianEngine({
        container: canvasHost,
        data: atlasData,
        tcmData,
        modelUrl: config.modelUrl,
        theme: detectPageTheme(),
        surface: surfaceColor(stage),
        style: bodyStyle,
        opacity: bodyOpacity,
        visibleMeridians,
        currentMeridian,
        selectedPoint: null,
        highlightPoints: (st0?.points ?? []).filter((id) => !id.startsWith('EX-')),
        side,
        showInternal,
        showGuides,
        initialView: st0?.view ?? spec.view ?? 'front',
        reducedMotion,
        onPointPick: (pointId, ptSide) => focusAnyPoint(pointId, ptSide),
        onExtraPick: (extraId) => focusExtraPoint(extraId),
        onStationPick: (stationIdx) => {
          const target = routeStationToStep.get(stationIdx);
          if (target !== undefined) dispatchTour({ type: 'SEEK', index: target });
        },
        onUserInteract: pauseTour,
      });
      engine.setScrollZoomEnabled(isFullscreen);
      syncLayout();
      await engine.ready;
      if (disposed) return;
      placeholder.hidden = true;
      rebuildRouteOverlay();
      applyStep({ fly: false, initial: true });
      loadOrgans();
      engine.resize();
    } catch {
      engine?.dispose();
      engine = null;
      releaseWebGLSlot(poolEntry);
      fallBack('三维模型没有载入');
    }
  }

  // ---- 全屏 ----

  function openFullscreen() {
    if (isFullscreen) return;
    isFullscreen = true;
    setSettings(false);
    root.style.minHeight = `${root.offsetHeight}px`; // 原位留空，正文不跳
    dialog.append(layout);
    dialog.showModal();
    fullBtn.replaceChildren(icon(ICONS.close, 18));
    fullBtn.setAttribute('aria-label', '退出全屏');
    fullBtn.title = '退出全屏';
    syncLayout();
    syncTheme();
    canvasHost.focus({ preventScroll: true });
    void ensureBooted().then(() => {
      engine?.setScrollZoomEnabled(isFullscreen);
      syncPaused();
    });
  }

  function closeFullscreen() {
    if (!isFullscreen) return;
    setSettings(false);
    setDrawer(false);
    isFullscreen = false;
    if (dialog.open) dialog.close();
    root.append(layout);
    root.style.minHeight = '';
    fullBtn.replaceChildren(icon(ICONS.expand, 18));
    fullBtn.setAttribute('aria-label', '全屏');
    fullBtn.title = '全屏';
    engine?.setScrollZoomEnabled(false);
    syncLayout();
    syncTheme();
    syncPaused();
    fullBtn.focus({ preventScroll: true });
  }

  // ---- 事件 ----

  findBtn.addEventListener('click', () => setDrawer(!drawerOpen));
  searchInput.addEventListener('input', renderDrawer);
  fullBtn.addEventListener('click', () => (isFullscreen ? closeFullscreen() : openFullscreen()));
  dialog.addEventListener('close', closeFullscreen);
  dialog.addEventListener('cancel', (e) => {
    // Esc 先收起打开着的面板，再退出全屏
    if (settings.hidden && !drawerOpen) return;
    e.preventDefault();
    if (!settings.hidden) { setSettings(false); tuneBtn.focus({ preventScroll: true }); }
    else { setDrawer(false); findBtn.focus({ preventScroll: true }); }
  });
  prevBtn.addEventListener('click', () => dispatchTour({ type: 'PREVIOUS' }));
  nextBtn.addEventListener('click', () => dispatchTour({ type: 'NEXT' }));
  playBtn.addEventListener('click', togglePlay);

  // 双击人偶回到这一步的构图
  canvasHost.addEventListener('dblclick', () => {
    applyStep({ fly: true });
  });

  const onPointerDown = (e: PointerEvent) => {
    const t = e.target as Node;
    if (!settings.hidden && !settings.contains(t) && !tuneBtn.contains(t)) setSettings(false);
  };
  document.addEventListener('pointerdown', onPointerDown);

  // 快捷键只在焦点落在图里时生效；带 Ctrl / ⌘ / Alt 的组合一律还给浏览器
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const target = e.target as HTMLElement | null;
    if (!isFullscreen && !layout.contains(target)) return;
    if (target?.closest('input, textarea')) return;
    const onControl = Boolean(target?.closest('button, summary'));

    if (e.key === ' ' && !onControl) togglePlay();
    else if (e.key === 'ArrowRight') dispatchTour({ type: 'NEXT' });
    else if (e.key === 'ArrowLeft') dispatchTour({ type: 'PREVIOUS' });
    else if (e.key === 'f' || e.key === 'F') fullBtn.click();
    else if (e.key === '/' && isFullscreen) setDrawer(true);
    else if (e.key === 'Escape' && !isFullscreen && !settings.hidden) { setSettings(false); tuneBtn.focus({ preventScroll: true }); }
    else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', onKeyDown);

  const onVisibility = () => {
    if (document.hidden) pauseTour();
  };
  document.addEventListener('visibilitychange', onVisibility);

  // 快滚到时才启动，滚走即停
  const io = new IntersectionObserver(
    (entries) => {
      isVisible = entries[entries.length - 1]!.isIntersecting;
      if (isVisible && document.documentElement.dataset.pure !== '1') void ensureBooted();
      if (!isVisible && !isFullscreen) pauseTour();
      syncPaused();
    },
    { rootMargin: '220px 0px' },
  );
  io.observe(root);

  // 文字先到，人偶后到
  syncLayout();
  syncTheme();
  renderAll();

  return () => {
    disposed = true;
    if (tourRaf) cancelAnimationFrame(tourRaf);
    io.disconnect();
    layoutObserver.disconnect();
    unsubTheme();
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('pointerdown', onPointerDown);
    document.removeEventListener('visibilitychange', onVisibility);
    engine?.dispose();
    releaseWebGLSlot(poolEntry);
    audio.dispose();
    voiceAudio?.dispose();
    dialog.remove();
    origDialog?.remove();
  };
}
