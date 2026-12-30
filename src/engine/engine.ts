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
import { PointsSystem, pointMeridians } from './points.ts';
import { LabelsSystem } from './labels.ts';
import { CameraSystem } from './camera.ts';
import { PickingSystem } from './picking.ts';
import { PostProcessingSystem } from './post.ts';
import { GuidesSystem, buildTraceRequest } from './guides.ts';
import { RouteSystem } from './routes.ts';
import { OverlaysSystem, type OverlayRenderInput } from './overlays.ts';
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
  setVisibleMeridians(ids: readonly string[], currentId: string): void;
  setHighlightPoints(pointIds: readonly string[]): void;
  setInternalVisible(visible: boolean): void;
  setGuidesVisible(visible: boolean): void;
  setTcmOverlay(input: OverlayRenderInput | null): void;
  setCutaneousZones(zones: readonly CutaneousZoneId[] | null, enabled: boolean): void;
  focusPoint(pointId: string | null, side: Side, opts?: { fly?: boolean; camera?: boolean; trace?: boolean; meridianId?: string }): void;
  frameTargets(targets: readonly Vec3[], view?: ViewPreset, pad?: number, fly?: boolean): void;
  getOverlayFramePoints(): Vec3[];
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
  const hemiLight = new THREE.HemisphereLight(0xfff4ea, 0x0b1a33, options.theme === 'light' ? 0.72 : 0.35);
  scene.add(hemiLight);

  scene.background = new THREE.Color(options.surface);
  const groundSystem = new GroundSystem(options.theme);
  scene.add(groundSystem.group);

  const bodySystem = new BodySystem(modelUrl, options.opacity, reducedMotion, options.style, options.theme);
  scene.add(bodySystem.group);

  const cutaneousSystem = new CutaneousSystem(modelUrl, options.theme);
  scene.add(cutaneousSystem.group);

  const meridiansSystem = new MeridiansSystem(data, reducedMotion, options.theme);
  scene.add(meridiansSystem.group);

  const pointsSystem = new PointsSystem(data, reducedMotion, options.theme);
  scene.add(pointsSystem.group);

  const overlaysSystem = new OverlaysSystem(data, reducedMotion, options.theme);
  if (options.tcmData) overlaysSystem.setTcmData(options.tcmData);
  scene.add(overlaysSystem.group);

  const labelsSystem = new LabelsSystem(container, data, options.theme, (ref) => {
    if (ref.startsWith('EX-')) options.onExtraPick?.(ref);
    else options.onPointPick(ref, currentSide);
  });

  const guidesSystem = new GuidesSystem(reducedMotion, options.theme);
  scene.add(guidesSystem.group);

  const routeSystem = new RouteSystem(container, reducedMotion, options.theme);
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
  pointsSystem.setViewportSize(width, height);
  overlaysSystem.setViewportSize(width, height);
  guidesSystem.setViewportHeight(height);
  bodySystem.initEnvironment(postSystem.renderer);

  let visibleMeridians = [...options.visibleMeridians];
  let currentMeridian = options.currentMeridian;
  let selectedPoint = options.selectedPoint;
  let highlightPoints = new Set(options.highlightPoints ?? []);
  let currentSide: Side = options.side;
  let showGuides = options.showGuides;
  let routeStationIndex: number | null = null;
  let paused = false;
  let disposed = false;

  const meridianById = new Map(data.meridians.map((m) => [m.id, m] as const));
  const applyGuides = () => {
    guidesSystem.setVisible(showGuides);
    guidesSystem.setCurrentMeridian(showGuides ? meridianById.get(currentMeridian) ?? null : null);
    const pt = selectedPoint ? data.points[selectedPoint] : undefined;
    guidesSystem.setGuide(showGuides && pt ? pt.guides?.[sideIndex(pt, currentSide)] ?? null : null);
  };

  meridiansSystem.setVisibleMeridians(visibleMeridians, currentMeridian);
  meridiansSystem.setInternalVisible(options.showInternal);
  pointsSystem.setVisibleMeridians(visibleMeridians, currentMeridian);
  pointsSystem.setHighlightPoints([...highlightPoints]);
  pointsSystem.setSelectedPoint(selectedPoint, currentSide);
  labelsSystem.setSelectedPoint(selectedPoint, currentSide, currentMeridian);
  applyGuides();

  const modelCenter = new THREE.Vector3(...data.model.center);
  const ready = bodySystem.modelReady.then(() => {
    cameraSystem.setViewPreset(options.initialView, modelCenter, false);
    postSystem.render();
  });

  let rafId = 0;
  let frameCount = 0;
  let lastFpsCheck = performance.now();
  const tempV = new THREE.Vector3();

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
    guidesSystem.setCameraPosition(cameraSystem.camera.position);
    guidesSystem.update(timeSec);
    meridiansSystem.update(timeSec);
    pointsSystem.update(timeSec);
    overlaysSystem.update(timeSec);
    routeSystem.update(timeSec);

    const screenMap = pickingSystem.updateCandidates(
      pointsSystem.allPoints,
      new Set(pointMeridians(visibleMeridians, currentMeridian)),
      highlightPoints,
      width,
      height,
    );
    pickingSystem.setStationCandidates(routeSystem.projectStations(cameraSystem.camera, width, height));
    pickingSystem.setOverlayCandidates(overlaysSystem.projectPickCandidates(cameraSystem.camera, width, height));

    const branchPositions: Array<{ branch: 'inner' | 'outer'; screenX: number; screenY: number }> = [];
    for (const bm of meridiansSystem.getBranchMidpoints()) {
      if (cameraSystem.camera.position.z - bm.position.z > -0.2) continue;
      tempV.copy(bm.position).project(cameraSystem.camera);
      if (tempV.z <= 1) {
        branchPositions.push({
          branch: bm.branch,
          screenX: (tempV.x * 0.5 + 0.5) * width,
          screenY: (-tempV.y * 0.5 + 0.5) * height,
        });
      }
    }

    // 全身视角下两条侧线挨得太近，字会叠在一起；推近后再标
    const xs = branchPositions.map((b) => b.screenX).sort((x, y) => x - y);
    if (xs.some((x, i) => i > 0 && x - xs[i - 1]! < 48)) branchPositions.length = 0;

    labelsSystem.setOverview(cameraSystem.inOverview);
    labelsSystem.updatePositions(width, height, screenMap, branchPositions);
    labelsSystem.updateCallouts(overlaysSystem.projectCallouts(cameraSystem.camera, width, height), width, height);

    const project = (v: THREE.Vector3) => {
      tempV.copy(v).project(cameraSystem.camera);
      if (tempV.z > 1 || tempV.x < -1.1 || tempV.x > 1.1 || tempV.y < -1.1 || tempV.y > 1.1) return null;
      return { x: (tempV.x * 0.5 + 0.5) * width, y: (-tempV.y * 0.5 + 0.5) * height };
    };
    const ruler = guidesSystem.rulerAnchors();
    labelsSystem.updateRuler(ruler ? { cun: ruler.cun, surface: ruler.surface, mid: project(ruler.mid) } : null);

    const viewDir = cameraSystem.camera.position.clone().sub(cameraSystem.controls.target);
    const azimuth = Math.atan2(viewDir.x, viewDir.z);
    const facing = !cameraSystem.inOverview ? null
      : Math.abs(azimuth) < (50 * Math.PI) / 180 ? 'front'
      : Math.abs(azimuth) > (130 * Math.PI) / 180 ? 'back'
      : null;
    labelsSystem.updateSideHints(facing, width, height);

    routeSystem.updateLabel(cameraSystem.camera, width, height);
    postSystem.render();

    rafId = requestAnimationFrame(renderFrame);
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

  const doResize = () => {
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    if (cw > 0 && ch > 0) {
      width = cw;
      height = ch;
      cameraSystem.resize(width, height);
      postSystem.resize(width, height);
      pointsSystem.setViewportSize(width, height);
      overlaysSystem.setViewportSize(width, height);
      guidesSystem.setViewportHeight(height);
      if (paused) postSystem.render();
    }
  };

  const resizeObserver = new ResizeObserver(doResize);
  resizeObserver.observe(container);
  ensureRunning();

  return {
    ready,

    setTheme(theme, surface) {
      (scene.background as THREE.Color).set(surface);
      hemiLight.intensity = theme === 'light' ? 0.72 : 0.35;
      groundSystem.setTheme(theme);
      bodySystem.setTheme(theme);
      cutaneousSystem.setTheme(theme);
      meridiansSystem.setTheme(theme);
      pointsSystem.setTheme(theme);
      overlaysSystem.setTheme(theme);
      guidesSystem.setTheme(theme);
      labelsSystem.setTheme(theme);
      routeSystem.setTheme(theme);
      postSystem.setTheme(theme);
      if (paused) postSystem.render();
    },

    setTcmData(tcm) {
      overlaysSystem.setTcmData(tcm);
      if (paused) postSystem.render();
    },

    setTcmOverlay(input) {
      if (input) overlaysSystem.apply(input);
      else overlaysSystem.clear();
      if (paused) postSystem.render();
    },

    setCutaneousZones(zones, enabled) {
      cutaneousSystem.setZones(zones, enabled);
      if (paused) postSystem.render();
    },

    frameTargets(targets, view = 'front', pad = 1.48, fly = true) {
      cameraSystem.frameTargets(targets.map((p) => new THREE.Vector3(...p)), view, pad, fly);
    },

    getOverlayFramePoints() {
      return overlaysSystem.getFramePoints().map((p) => [p.x, p.y, p.z] as Vec3);
    },

    setBodyStyle(style) {
      bodySystem.setStyle(style);
      if (paused) postSystem.render();
    },

    setBodyOpacity(opacity) {
      bodySystem.setOpacity(opacity);
      if (paused) postSystem.render();
    },

    setVisibleMeridians(ids, currentId) {
      visibleMeridians = [...ids];
      currentMeridian = currentId;
      meridiansSystem.setVisibleMeridians(ids, currentId);
      pointsSystem.setVisibleMeridians(ids, currentId);
      labelsSystem.setSelectedPoint(selectedPoint, currentSide, currentMeridian);
      applyGuides();
    },

    setHighlightPoints(pointIds) {
      highlightPoints = new Set(pointIds);
      pointsSystem.setHighlightPoints(pointIds);
    },

    setInternalVisible(visible) {
      meridiansSystem.setInternalVisible(visible);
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
      labelsSystem.setSelectedPoint(pointId, side, currentMeridian);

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
      if (!view) return;
      const fly = (opts?.fly ?? true) && !reducedMotion;
      const traced =
        Boolean(opts?.trace) &&
        fly &&
        prev !== null &&
        index !== null &&
        (index === prev + 1 || (index === 0 && prev > 0)) &&
        routeSystem.startTrace(prev, index);
      if (!traced) routeSystem.stopTrace();
      cameraSystem.flyTo(new THREE.Vector3(...view.position), new THREE.Vector3(...view.target), fly);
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
      resizeObserver.disconnect();
      groundSystem.dispose();
      bodySystem.dispose();
      cutaneousSystem.dispose();
      meridiansSystem.dispose();
      pointsSystem.dispose();
      overlaysSystem.dispose();
      labelsSystem.dispose();
      routeSystem.dispose();
      pickingSystem.dispose();
      cameraSystem.dispose();
      postSystem.dispose();
      guidesSystem.dispose();
    },
  };
}
