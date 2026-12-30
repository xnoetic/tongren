// 铜人（Tongren）统一公开入口：涵盖三维经脉引擎、嵌入式 Viewer、音频、中医扩展节点解析、丹道关窍与唤醒路线模型。

export { mountAllMeridians, mountMeridianArtifact, type MountConfig } from './viewer-entry.ts';
export { createMeridianEngine, type MeridianEngine, type MeridianEngineOptions } from './engine/engine.ts';
export type { OverlayRenderInput, ProjectedCalloutItem, OverlayPickCandidate } from './engine/overlays.ts';

export {
  MERIDIAN_PALETTE,
  MERIDIAN_META,
  meridianColor,
  BLADDER_BRANCH_COLORS,
  BLADDER_BRANCH_LABELS,
  ELEMENT_LABELS,
  type MeridianPaletteEntry,
  type MeridianMeta,
} from './palette.ts';

export {
  TOUR_MERIDIAN_IDS,
  getMeridian,
  getPoint,
  getTourPointIds,
  getMeridianPointIds,
  sideIndex,
  pointPosition,
  stripTones,
  searchPoints,
} from './query.ts';

export { specNeedsTcmData, resolveTcmNode, nodeCentroid, type ResolvedNode } from './tcm.ts';
export {
  LANDMARKS,
  resolveStepAnchor,
  buildStepRouteOverlay,
  type LandmarkDef,
  type ResolvedStepAnchor,
} from './landmarks.ts';
export { createTourState, updateTour, ringFraction, type TourState, type TourAction, type TourStatus } from './tour.ts';

export { ChimeSynth, pitchForMeridian, PITCH_ELEMENT, PITCH_EXTRAORDINARY } from './audio/chime.ts';
export { pitchFor, BOWL_PARTIALS, VoiceDebounceScheduler } from './audio/model.ts';
export { createAudioEngine } from './audio/voice.ts';
export type { AudioEngine, AudioSettings, CreateAudioOptions } from './audio/types.ts';

export { loadWakeRoutes, validateWakeRoutes } from './routes/data.ts';
export {
  routeIdFromSearch,
  searchWithRoute,
  getRoute,
  getGroup,
  resolveVariantId,
  routeLinks,
  routeOverlay,
  stationView,
  upcomingAudio,
  hintBetween,
  hintForStation,
  variantsForStation,
  stationPoints,
  type StationPointInfo,
} from './routes/model.ts';
export type {
  MarkerSide,
  RouteLandmark,
  StationMarker,
  StationAudio,
  RouteStation,
  RouteLink,
  RouteHint,
  RouteVariant,
  WakeRoute,
  RouteGroup,
  WakeRoutesData,
} from './routes/types.ts';

export type * from './types.ts';
