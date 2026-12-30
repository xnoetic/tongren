// 全局数据契约：atlas.json、atlas-tcm.json 与灯下 meridian artifact spec 的强类型定义。
// 坐标系：Y 向上，人体正面朝 +Z，人体左侧为 +X；足底约 y=-2.75，头顶约 y=2.85。

export type Vec3 = [number, number, number];
export type MeridianCategory = 'regular' | 'extraordinary';
export type Element = 'wood' | 'fire' | 'earth' | 'metal' | 'water' | 'none';
export type YinYang = 'yin' | 'yang';
export type Side = 'left' | 'right';
export type SidePreference = 'left' | 'right' | 'both';
export type BladderBranch = 'inner' | 'outer';
export type BodyStyle = 'realistic' | 'jade' | 'bronze';
export type SceneTheme = 'dark' | 'light';
export type ViewPreset =
  | 'front'
  | 'back'
  | 'left'
  | 'right'
  | 'reset'
  | 'top'
  | 'bottom'
  | 'front-left'
  | 'front-right'
  | 'back-left'
  | 'back-right';
export type QualityTier = 'high' | 'medium' | 'low';

export type MeridianMode = 'meridian' | 'sinew' | 'divergent' | 'cutaneous' | 'points' | 'measure' | 'region';
export type MeridianFrame = 'whole' | 'tight';
export type MeridianPathKind =
  | 'meridian'
  | 'sinew'
  | 'fan'
  | 'divergent-yin'
  | 'divergent-yang'
  | 'branch'
  | 'collateral';
export type MeridianCalloutKind = 'primary' | 'knot' | 'reference' | 'region' | 'organ';
export type CutaneousZoneId = 'taiyang' | 'yangming' | 'shaoyang' | 'taiyin' | 'shaoyin' | 'jueyin';

export interface CameraView {
  position: Vec3;
  target: Vec3;
}

export interface PathAnchor {
  pathIndex: number;
  vertex: number;
}

export interface MeasureGuide {
  kind: 'midline-offset';
  surface: 'front' | 'back';
  cun: number;
  points: Vec3[];
  ticks: Vec3[];
}

export interface AtlasPoint {
  id: string;
  name: string;
  pinyin: string;
  meridianId: string;
  order: number;
  location: string;
  region: string;
  positions: Vec3[];
  normals: Vec3[];
  views: CameraView[];
  anchors: Array<PathAnchor | null>;
  guides: Array<MeasureGuide | null>;
  bladderBranch?: BladderBranch;
  source: string;
  status: 'illustrative';
}

export interface MeridianPath {
  points: Vec3[];
  side: Side | 'midline';
}

export interface BranchSegment {
  branch: BladderBranch;
  pathIndex: number;
  start: number;
  end: number;
}

export interface InternalBranch {
  label: string;
  /** 与 points 一一对应的站名；空串是只为走向补的途经点 */
  stations: string[];
  points: Vec3[];
}

export interface InternalRoute {
  summary: string;
  source: { title: string; url: string };
  branches: InternalBranch[];
}

export interface Meridian {
  id: string;
  code: string;
  name: string;
  pinyin: string;
  category: MeridianCategory;
  element: Element;
  yinyang: YinYang;
  color: string;
  paths: MeridianPath[];
  pointIds: string[];
  pointRefs: string[];
  tourPointIds?: string[];
  tourAnchors?: Array<Array<PathAnchor | null>>;
  branchSegments: BranchSegment[];
  internal?: InternalRoute;
  routeSource: string;
}

export interface AtlasSource {
  title: string;
  url?: string;
  note?: string;
}

export interface AtlasData {
  version: number;
  disclaimer: string;
  sources: Record<string, AtlasSource>;
  meridians: Meridian[];
  points: Record<string, AtlasPoint>;
  tour: string[];
  model: { center: Vec3; height: number; radius: number };
}

/** 扩展中医空间词典（atlas-tcm.json）：经外奇穴、体内脏腑光腔、骨度与解剖标志 */
export interface TcmExtraPoint {
  name: string;
  region: string;
  location: string;
  internal: boolean;
  multi: boolean;
  bilateral: boolean;
  positions: Vec3[];
  normals: Vec3[];
  rightPositions?: Vec3[];
  rightNormals?: Vec3[];
}

export interface TcmOrganLobe {
  pos: Vec3;
  radii: Vec3;
}

export interface TcmOrgan {
  name: string;
  position: Vec3;
  color: string;
  lobes: TcmOrganLobe[];
}

export interface TcmAnatomy {
  name: string;
  positions: Vec3[];
  normals: Vec3[];
}

export interface TcmAtlasData {
  version: number;
  extraPoints: Record<string, TcmExtraPoint>;
  organs: Record<string, TcmOrgan>;
  anatomy: Record<string, TcmAnatomy>;
}

export interface MeridianOriginalPlate {
  src: string;
  alt: string;
  width: number;
  height: number;
  scene?: string | null;
}

export interface MeridianPathSpec {
  nodes: string[];
  kind?: MeridianPathKind | null;
  width?: number | null;
  color?: string | null;
  dashed?: boolean | null;
  label?: string | null;
}

export interface MeridianCalloutSpec {
  at: string;
  text: string;
  kind?: MeridianCalloutKind | null;
}

export interface MeridianBracketSpec {
  from: string;
  to: string;
  label: string;
  style?: 'linear' | 'arc' | null;
  offset?: number | null;
}

/** 后端 MeridianArtifactSpec 序列化到页面中的 JSON 形状 */
export interface MeridianStepSpec {
  id: string;
  label: string;
  tag?: string | null;
  meridians?: string[] | null;
  points?: string[] | null;
  referencePoints?: string[] | null;
  landmark?: string | null;
  view?: ViewPreset | null;
  frame?: MeridianFrame | null;
  side?: SidePreference | null;
  showInternal?: boolean | null;
  showLabels?: boolean | null;
  paths?: MeridianPathSpec[] | null;
  callouts?: MeridianCalloutSpec[] | null;
  brackets?: MeridianBracketSpec[] | null;
  organs?: string[] | null;
  zones?: CutaneousZoneId[] | null;
  detail: string;
  quote: string;
}

export interface MeridianArtifactSpec {
  preset?: 'twelve' | 'extraordinary' | 'rendu' | 'custom' | null;
  mode?: MeridianMode | null;
  frame?: MeridianFrame | null;
  side?: SidePreference | null;
  showLabels?: boolean | null;
  style?: BodyStyle | null;
  meridians: string[];
  focusMeridian?: string | null;
  focusPoint?: string | null;
  referencePoints?: string[] | null;
  view?: ViewPreset | null;
  showInternal?: boolean | null;
  showGuides?: boolean | null;
  opacity?: number | null;
  routeLoop?: boolean | null;
  routeStyle?: 'dashed' | 'flow' | 'none' | null;
  routeColor?: string | null;
  disclaimer?: string | null;
  originalPlate?: MeridianOriginalPlate | null;
  steps: MeridianStepSpec[];
}

export interface ViewportInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface RouteOverlayMarker {
  position: Vec3;
  normal: Vec3;
  kind: 'point' | 'landmark' | 'cavity';
}

export interface RouteOverlayStation {
  id: string;
  label: string;
  kind: 'point' | 'landmark' | 'cavity';
  tag?: string;
  markers: RouteOverlayMarker[];
}

export interface RouteOverlayLink {
  from: number;
  to: number;
  points: Vec3[];
}

export interface RouteOverlay {
  color: string;
  style: 'dashed' | 'flow';
  loop?: boolean;
  /** 各站互不相干时设为 true，只画正在讲的那一站；不设则全部画出 */
  focusedOnly?: boolean;
  stations: RouteOverlayStation[];
  links: RouteOverlayLink[];
}
