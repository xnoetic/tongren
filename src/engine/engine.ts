import * as THREE from 'three';
import type {
  AtlasData,
  BodyStyle,
  CameraView,
  CutaneousZoneId,
  QualityTier,
  RouteOverlay,
  SceneTheme,
  Side,
  TcmAtlasData,
  Vec3,
  ViewPreset,
  ViewportInsets,
} from '../types.ts';
import { GroundSystem } from './background.ts';
import { BodySystem } from './body.ts';
import { CutaneousSystem } from './cutaneous.ts';
import { MeridiansSystem } from './meridians.ts';
import { InternalRoutesSystem } from './internal.ts';
import { PointsSystem, pointMeridians } from './points.ts';
import { LabelsSystem } from './labels.ts';
import { CameraSystem } from './camera.ts';
import { PickingSystem } from './picking.ts';
import { PostProcessingSystem } from './post.ts';
import { GuidesSystem, buildTraceRequest } from './guides.ts';
import { RouteSystem } from './routes.ts';
import { OrgansSystem } from './organs.ts';
import { OverlaysSystem, type OverlayRenderInput, type ProjectedCalloutItem } from './overlays.ts';
import { XrayLayer } from './xray.ts';
import { inkFor } from './ink.ts';
import { sideIndex } from '../query.ts';

export interface MeridianEngineOptions {
  container: HTMLElement;
  data: AtlasData;
  modelUrl: string;
  theme: SceneTheme;
  /** 页面底色（#rrggbb），场景用它做底，画布与纸面无缝 */
  surface: string;
  style: BodyStyle;
  opacity: number;
  visibleMeridians: readonly string[];
  currentMeridian: string;
  selectedPoint: string | null;
  highlightPoints?: readonly string[];
  side: Side;
  showInternal: boolean;
  showGuides: boolean;
  initialView: ViewPreset;
  reducedMotion: boolean;
  tcmData?: TcmAtlasData | null;
  onPointPick: (pointId: string, side: Side) => void;
  onExtraPick?: (extraId: string) => void;
  onStationPick: (stationIndex: number) => void;
  onUserInteract: () => void;
}

export interface MeridianEngine {
  readonly ready: Promise<void>;
  setTheme(theme: SceneTheme, surface: string): void;
  setBodyStyle(style: BodyStyle): void;
  setBodyOpacity(opacity: number): void;
  setTcmData(tcm: TcmAtlasData | null): void;
  /** lit：当前经脉之外也要画清楚的几条（一步同时讲到的、读者点开的），其余可见的压成底纹 */
  setVisibleMeridians(ids: readonly string[], currentId: string, lit?: readonly string[]): void;
  setHighlightPoints(pointIds: readonly string[]): void;
  setInternalVisible(visible: boolean): void;
  setGuidesVisible(visible: boolean): void;
  setTcmOverlay(input: OverlayRenderInput | null): void;
  setCutaneousZones(zones: readonly CutaneousZoneId[] | null, enabled: boolean): void;
  focusPoint(pointId: string | null, side: Side, opts?: { fly?: boolean; camera?: boolean; trace?: boolean; meridianId?: string }): void;
  frameTargets(targets: readonly Vec3[], view?: ViewPreset, pad?: number, fly?: boolean): void;
  getOverlayFramePoints(): Vec3[];
  /** 正画着的体内线上的一串点，框景时好把线也收进画面 */
  getInternalFramePoints(): Vec3[];
  setView(view: ViewPreset, fly?: boolean): void;
  setOverview(direction: [number, number, number], halfWidth?: number, fly?: boolean): void;
  zoomBy(factor: number): void;
  setScrollZoomEnabled(enabled: boolean): void;
  setViewportInsets(insets: ViewportInsets): void;
  setRouteOverlay(overlay: RouteOverlay | null): void;
  focusRouteStation(index: number | null, view: CameraView | null, opts?: { fly?: boolean; trace?: boolean }): void;
  setPaused(paused: boolean): void;
  resize(): void;
  captureSnapshot(): string | null;
  dispose(): void;
}

export function createMeridianEngine(options: MeridianEngineOptions): MeridianEngine {
  const { container, data, modelUrl, reducedMotion } = options;

  const isCoarse = window.matchMedia('(pointer: coarse)').matches;
  const lowCores = (navigator.hardwareConcurrency || 4) <= 4;
  let activeTier: QualityTier = isCoarse || lowCores ? 'medium' : 'high';

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(options.surface);
  const groundSystem = new GroundSystem(options.theme);
  scene.add(groundSystem.group);

  const bodySystem = new BodySystem(modelUrl, options.opacity, reducedMotion, options.style, options.theme);
  scene.add(bodySystem.group);

  const initialInk = inkFor(options.theme, options.style);
  const cutaneousSystem = new CutaneousSystem(modelUrl, data, reducedMotion, initialInk);
  scene.add(cutaneousSystem.group);

  const meridiansSystem = new MeridiansSystem(data, reducedMotion, initialInk);
  scene.add(meridiansSystem.group);

  const xray = new XrayLayer(reducedMotion);
  const internalSystem = new InternalRoutesSystem(data, xray, initialInk);
  scene.add(internalSystem.group);

  const organsSystem = new OrgansSystem(xray, reducedMotion, initialInk);
  if (options.tcmData) organsSystem.setTcmData(options.tcmData);
  scene.add(organsSystem.group);

  const pointsSystem = new PointsSystem(data, reducedMotion, initialInk);
  scene.add(pointsSystem.group);

  const overlaysSystem = new OverlaysSystem(data, xray, reducedMotion, options.theme, initialInk);
  if (options.tcmData) overlaysSystem.setTcmData(options.tcmData);
  scene.add(overlaysSystem.group);

  const labelsSystem = new LabelsSystem(container, data, options.theme, (ref) => {
    if (ref.startsWith('EX-')) options.onExtraPick?.(ref);
    else options.onPointPick(ref, currentSide);
  });

  const guidesSystem = new GuidesSystem(reducedMotion, initialInk);
  scene.add(guidesSystem.group);

  const routeSystem = new RouteSystem(container, xray, reducedMotion, initialInk);
  scene.add(routeSystem.group);

  let width = container.clientWidth || 640;
  let height = container.clientHeight || 440;

  const cameraSystem = new CameraSystem(container, width, height, options.onUserInteract, reducedMotion);
  const pickingSystem = new PickingSystem(
    container,
    data,
    cameraSystem.camera,
    options.onPointPick,
    options.onStationPick,
    (text, x, y) => labelsSystem.setHoverPoint(text, x, y),
    options.onExtraPick,
  );
  const postSystem = new PostProcessingSystem(container, scene, cameraSystem.camera, activeTier, options.theme, width, height);
  postSystem.resize(width, height);
  const sizeSystems = () => {
    meridiansSystem.setViewportSize(width, height);
    xray.setViewportSize(width, height);
    pointsSystem.setViewportSize(width, height);
    overlaysSystem.setViewportSize(width, height);
    guidesSystem.setViewportHeight(height);
  };
  sizeSystems();
  bodySystem.initEnvironment(postSystem.renderer);
  const drawingBuffer = new THREE.Vector2();
  postSystem.beforeRender = () => {
    postSystem.renderer.getDrawingBufferSize(drawingBuffer);
    xray.render(postSystem.renderer, cameraSystem.camera, drawingBuffer);
    bodySystem.setWindow(xray.target.texture, drawingBuffer, xray.openness);
  };

  let visibleMeridians = [...options.visibleMeridians];
  let currentMeridian = options.currentMeridian;
  let litMeridians: readonly string[] = [];
  let selectedPoint = options.selectedPoint;
  let highlightPoints = new Set(options.highlightPoints ?? []);
  let currentSide: Side = options.side;
  let showGuides = options.showGuides;
  let routeStationIndex: number | null = null;
  let paused = false;
  let disposed = false;
  let theme = options.theme;
  let style = options.style;

  /** 换页面明暗或人偶外观后，压在人偶身上的线与点都要重新取色 */
  const applyInk = () => {
    const ink = inkFor(theme, style);
    cutaneousSystem.setInk(ink);
    meridiansSystem.setInk(ink);
    xray.setInk(ink, bodySystem.windowColor);
    internalSystem.setInk(ink);
    organsSystem.setInk(ink);
    pointsSystem.setInk(ink);
    overlaysSystem.setInk(ink, theme);
    guidesSystem.setInk(ink);
    routeSystem.setInk(ink);
  };
  xray.setInk(initialInk, bodySystem.windowColor);

  /** 露出本经所属所络的脏腑，以及图例这一步点名的脏腑 */
  const syncOrgans = () => {
    const wanted = internalSystem.organs;
    for (const key of overlaysSystem.organKeys) wanted.set(key, 1);
    organsSystem.show(wanted);
  };

  /** 本经的体内循行变了，脏腑与图例里重复的线、名称跟着增减 */
  const syncInternal = () => {
    overlaysSystem.setDrawn({ trail: internalSystem.trail, names: internalSystem.stationNames });
    syncOrgans();
  };

  const meridianById = new Map(data.meridians.map((m) => [m.id, m] as const));
  const applyGuides = () => {
    guidesSystem.setVisible(showGuides);
    guidesSystem.setCurrentMeridian(showGuides ? meridianById.get(currentMeridian) ?? null : null);
    const pt = selectedPoint ? data.points[selectedPoint] : undefined;
    guidesSystem.setGuide(showGuides && pt ? pt.guides?.[sideIndex(pt, currentSide)] ?? null : null);
  };

  meridiansSystem.setVisibleMeridians(visibleMeridians, currentMeridian, litMeridians);
  internalSystem.setVisibleMeridians(visibleMeridians, currentMeridian);
  internalSystem.setEnabled(options.showInternal);
  syncInternal();
  pointsSystem.setVisibleMeridians(visibleMeridians, currentMeridian, litMeridians);
  pointsSystem.setHighlightPoints([...highlightPoints]);
  pointsSystem.setSelectedPoint(selectedPoint, currentSide);
  labelsSystem.setSelectedPoint(selectedPoint, currentSide);
  applyGuides();

  const modelCenter = new THREE.Vector3(...data.model.center);
  const ready = bodySystem.modelReady.then((surface) => {
    overlaysSystem.setSurface(surface);
    cameraSystem.setViewPreset(options.initialView, modelCenter, false);
    postSystem.render();
  });

  let rafId = 0;
  let frameCount = 0;
  let lastFpsCheck = performance.now();
  const tempV = new THREE.Vector3();

  /** 人形在画面上占的左右范围，只看标注落在的那几个高度。标注放得下时排到外面，不盖住人偶 */
  const silhouetteOf = (items: readonly ProjectedCalloutItem[]) => {
    const { camera } = cameraSystem;
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const heights = items.map((it) => it.position.y);
    const middle = (Math.min(...heights) + Math.max(...heights)) / 2;
    const half = Math.max(...heights.map((y) => bodySystem.halfWidthAt(y, right)));
    const axis = (tempV.set(0, middle, 0).project(camera).x * 0.5 + 0.5) * width;
    const depth = -tempV.set(0, middle, 0).applyMatrix4(camera.matrixWorldInverse).z;
    const reach = (half * height * camera.projectionMatrix.elements[5]!) / (2 * Math.max(0.1, depth));
    return { axis, left: axis - reach, right: axis + reach };
  };

  const renderFrame = (now: number) => {
    if (disposed) return;
    if (paused || document.hidden) {
      rafId = 0;
      return;
    }

    frameCount++;
    if (now - lastFpsCheck >= 3500) {
      const fps = (frameCount * 1000) / (now - lastFpsCheck);
      frameCount = 0;
      lastFpsCheck = now;
      if (fps < 42 && activeTier !== 'low') {
        activeTier = activeTier === 'high' ? 'medium' : 'low';
        postSystem.setQuality(activeTier);
      }
    }

    const timeSec = now / 1000;
    cameraSystem.update();
    bodySystem.update(timeSec);
    cutaneousSystem.update(timeSec);
    guidesSystem.setCameraPosition(cameraSystem.camera.position);
    guidesSystem.update(timeSec);
    const viewDir = cameraSystem.camera.position.clone().sub(cameraSystem.controls.target);
    meridiansSystem.update(timeSec, viewDir);
    pointsSystem.update(timeSec);
    overlaysSystem.update(timeSec);
    organsSystem.update(timeSec);
    xray.update(timeSec);
    routeSystem.update(timeSec);

    const screenMap = pickingSystem.updateCandidates(
      pointsSystem.allPoints,
      new Set(pointMeridians(visibleMeridians, currentMeridian, litMeridians)),
      highlightPoints,
      width,
      height,
    );
    pickingSystem.setStationCandidates(routeSystem.projectStations(cameraSystem.camera, width, height));
    pickingSystem.setOverlayCandidates(overlaysSystem.projectPickCandidates(cameraSystem.camera, width, height));

    labelsSystem.setOverview(cameraSystem.inOverview);
    labelsSystem.updatePositions(width, height, screenMap);
    const callouts = [
      ...overlaysSystem.projectCallouts(cameraSystem.camera, width, height),
      ...internalSystem.projectStations(cameraSystem.camera, width, height),
    ];
    // 标尺的寸数写在尺旁，不排到人形外面
    const placed = callouts.filter((it) => it.kind !== 'bracket');
    labelsSystem.updateCallouts(callouts, placed.length ? silhouetteOf(placed) : null, width, height);

    const project = (v: THREE.Vector3, reach = 1.1) => {
      tempV.copy(v).project(cameraSystem.camera);
      if (tempV.z > 1 || Math.abs(tempV.x) > reach || Math.abs(tempV.y) > reach) return null;
      return { x: (tempV.x * 0.5 + 0.5) * width, y: (-tempV.y * 0.5 + 0.5) * height };
    };

    const branches = meridiansSystem.getBranchSpots().map(({ branch, spots }) => ({
      branch,
      spots: spots.flatMap((p) => (cameraSystem.camera.position.z - p.z > -0.2 ? [] : project(p, Infinity) ?? [])),
    }));
    // 全身视角下两条侧线挨得太近，字会叠在一起；推近后再标
    const xs = branches.flatMap(({ spots }) => spots[0]?.x ?? []).sort((x, y) => x - y);
    const crowded = xs.some((x, i) => i > 0 && x - xs[i - 1]! < 48);
    labelsSystem.updateBranches(crowded ? [] : branches, width, height, screenMap);

    const ruler = guidesSystem.rulerAnchors();
    labelsSystem.updateRuler(ruler ? { cun: ruler.cun, surface: ruler.surface, mid: project(ruler.mid) } : null);

    const azimuth = Math.atan2(viewDir.x, viewDir.z);
    const facing = !cameraSystem.inOverview ? null
      : Math.abs(azimuth) < (50 * Math.PI) / 180 ? 'front'
      : Math.abs(azimuth) > (130 * Math.PI) / 180 ? 'back'
      : null;
    labelsSystem.updateSideHints(facing, width, height);

    routeSystem.updateLabel(cameraSystem.camera, width, height, labelsSystem.taken);
    postSystem.render();

    rafId = requestAnimationFrame(renderFrame);
  };

  /** 停着的画面不走逐帧更新，改了内容要把渐变与排队的活一次做完再补画 */
  const renderPaused = () => {
    if (!paused) return;
    organsSystem.finish();
    cutaneousSystem.finish();
    postSystem.render();
  };

  const ensureRunning = () => {
    if (!disposed && !paused && !document.hidden && !rafId) {
      lastFpsCheck = performance.now();
      frameCount = 0;
      rafId = requestAnimationFrame(renderFrame);
    }
  };

  const onVisChange = () => {
    if (!document.hidden) ensureRunning();
  };
  document.addEventListener('visibilitychange', onVisChange);

  // 手机切走再回来，画布常被系统收回又还来
  const canvas = postSystem.renderer.domElement;
  const onContextRestored = () => {
    bodySystem.relight();
    renderPaused();
  };
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  const doResize = () => {
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    if (cw > 0 && ch > 0) {
      width = cw;
      height = ch;
      cameraSystem.resize(width, height);
      postSystem.resize(width, height);
      sizeSystems();
      renderPaused();
    }
  };

  const resizeObserver = new ResizeObserver(doResize);
  resizeObserver.observe(container);
  ensureRunning();

  return {
    ready,

    setTheme(nextTheme, surface) {
      theme = nextTheme;
      (scene.background as THREE.Color).set(surface);
      groundSystem.setTheme(theme);
      bodySystem.setTheme(theme);
      labelsSystem.setTheme(theme);
      postSystem.setTheme(theme);
      applyInk();
      renderPaused();
    },

    setTcmData(tcm) {
      overlaysSystem.setTcmData(tcm);
      organsSystem.setTcmData(tcm);
      syncOrgans();
      renderPaused();
    },

    setTcmOverlay(input) {
      if (input) overlaysSystem.apply(input);
      else overlaysSystem.clear();
      syncOrgans();
      renderPaused();
    },

    setCutaneousZones(zones, enabled) {
      cutaneousSystem.setZones(zones, enabled);
      renderPaused();
    },

    frameTargets(targets, view = 'front', pad = 1.48, fly = true) {
      cameraSystem.frameTargets(targets.map((p) => new THREE.Vector3(...p)), view, pad, fly);
    },

    getOverlayFramePoints() {
      return overlaysSystem.getFramePoints().map((p) => [p.x, p.y, p.z] as Vec3);
    },

    getInternalFramePoints() {
      return internalSystem.trail.map((p) => [p.x, p.y, p.z] as Vec3);
    },

    setBodyStyle(nextStyle) {
      style = nextStyle;
      bodySystem.setStyle(style);
      applyInk();
      renderPaused();
    },

    setBodyOpacity(opacity) {
      bodySystem.setOpacity(opacity);
      renderPaused();
    },

    setVisibleMeridians(ids, currentId, lit = []) {
      visibleMeridians = [...ids];
      currentMeridian = currentId;
      litMeridians = lit;
      meridiansSystem.setVisibleMeridians(ids, currentId, lit);
      internalSystem.setVisibleMeridians(ids, currentId);
      syncInternal();
      pointsSystem.setVisibleMeridians(ids, currentId, lit);
      applyGuides();
    },

    setHighlightPoints(pointIds) {
      highlightPoints = new Set(pointIds);
      pointsSystem.setHighlightPoints(pointIds);
    },

    setInternalVisible(visible) {
      internalSystem.setEnabled(visible);
      syncInternal();
    },

    setGuidesVisible(visible) {
      showGuides = visible;
      applyGuides();
    },

    focusPoint(pointId, side, opts) {
      const prevPoint = selectedPoint;
      const prevSide = currentSide;
      selectedPoint = pointId;
      currentSide = side;
      applyGuides();
      pointsSystem.setSelectedPoint(pointId, side);
      labelsSystem.setSelectedPoint(pointId, side);

      if (!pointId || opts?.camera === false) return;
      const pt = data.points[pointId];
      if (!pt) return;
      const idx = sideIndex(pt, side);
      const view = pt.views[idx] ?? pt.views[0];
      if (!view) return;

      const targetPos = new THREE.Vector3(...view.position);
      const targetLookAt = new THREE.Vector3(...view.target);
      const trace =
        opts?.trace && opts.fly !== false && prevPoint && prevPoint !== pointId && prevSide === side
          ? buildTraceRequest(data, prevPoint, pointId, side, opts.meridianId)
          : null;
      if (trace) {
        const len = Math.abs(trace.to - trace.from);
        const dur = Math.min(3200, Math.max(1100, 850 + 1350 * len));
        guidesSystem.startTrace(trace, dur);
        cameraSystem.trackTo((out) => guidesSystem.tracePosition(out), targetPos, targetLookAt);
      } else {
        guidesSystem.stopTrace();
        cameraSystem.flyTo(targetPos, targetLookAt, opts?.fly ?? true);
      }
    },

    setView(view, fly = true) {
      cameraSystem.setViewPreset(view, modelCenter, fly);
    },

    setOverview(direction, halfWidth = 1.12, fly = true) {
      cameraSystem.showOverview(modelCenter.clone(), new THREE.Vector3(...direction), halfWidth, fly);
    },

    zoomBy(factor) {
      cameraSystem.zoomBy(factor);
    },

    setScrollZoomEnabled(enabled) {
      cameraSystem.setScrollZoomEnabled(enabled);
    },

    setViewportInsets(insets) {
      cameraSystem.setViewportInsets(insets);
      labelsSystem.setInsets(insets);
      routeSystem.setInsets(insets);
    },

    setRouteOverlay(overlay) {
      routeSystem.setOverlay(overlay);
      routeStationIndex = null;
    },

    focusRouteStation(index, view, opts) {
      const prev = routeStationIndex;
      routeStationIndex = index;
      routeSystem.focus(index);
      const fly = (opts?.fly ?? true) && !reducedMotion;
      const traced =
        Boolean(opts?.trace) &&
        fly &&
        prev !== null &&
        index !== null &&
        (index === prev + 1 || (index === 0 && prev > 0)) &&
        routeSystem.startTrace(prev, index);
      if (!traced) routeSystem.stopTrace();
      if (view) cameraSystem.flyTo(new THREE.Vector3(...view.position), new THREE.Vector3(...view.target), fly);
    },

    setPaused(nextPaused) {
      paused = nextPaused;
      if (!paused) ensureRunning();
      else if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },

    resize: doResize,

    captureSnapshot() {
      return postSystem.captureSnapshot();
    },

    dispose() {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisChange);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      resizeObserver.disconnect();
      groundSystem.dispose();
      bodySystem.dispose();
      cutaneousSystem.dispose();
      meridiansSystem.dispose();
      internalSystem.dispose();
      pointsSystem.dispose();
      overlaysSystem.dispose();
      organsSystem.dispose();
      routeSystem.dispose();
      xray.dispose();
      labelsSystem.dispose();
      pickingSystem.dispose();
      cameraSystem.dispose();
      postSystem.dispose();
      guidesSystem.dispose();
    },
  };
}
