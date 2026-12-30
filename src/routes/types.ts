// 路线页数据契约：public/data/wake-routes.json 的形状（由 scripts/data/build-routes.ts 生成）。
// 只给路线页用，不进全局 src/types.ts。坐标系同 src/types.ts。

import type { CameraView, Vec3 } from '../types.ts';

/** 标记所在侧：left = 人体左侧（+x），right = 人体右侧，midline = 中线穴（两侧共用） */
export type MarkerSide = 'left' | 'right' | 'midline';

export interface RouteLandmark {
  id: string;
  name: string;
  description: string;
  /** [左, 右] */
  positions: [Vec3, Vec3];
  normals: [Vec3, Vec3];
}

export interface StationMarker {
  /** 穴位编号或体表部位 id */
  ref: string;
  side: MarkerSide;
  kind: 'point' | 'landmark';
  position: Vec3;
  normal: Vec3;
}

/** 单穴站念穴名（沿用 361 段语音）；多穴站与体表部位站念语音段 */
export type StationAudio = { pointId: string } | { clipId: string };

export interface RouteStation {
  /** 天柱 / 八髎 / 渊腋+膺窗 / 胯部 */
  name: string;
  kind: 'point' | 'points' | 'landmark';
  pointIds: string[];
  landmarkId: string | null;
  /** 左右两穴一起（天柱）：镜头同时框住两侧 */
  together: boolean;
  markers: StationMarker[];
  views: { left: CameraView; right: CameraView };
  audio: StationAudio;
}

export interface RouteLink {
  from: number;
  to: number;
  side: MarkerSide;
  /** 体表外的弧形折线（已离开体表），按弧长等距采样 */
  points: Vec3[];
}

export interface RouteHint {
  from: number;
  to: number;
  /** 笔记原句 */
  text: string;
}

/** 某一段连线的一种画法；同一段的第一项是默认画法，与 WakeRoute.links 中这一段相同 */
export interface RouteVariant {
  id: string;
  label: string;
  from: number;
  to: number;
  links: RouteLink[];
}

export interface WakeRoute {
  id: string;
  groupId: string;
  name: string;
  shortName: string;
  /** false：不分先后（府舍和四从穴），不连线 */
  ordered: boolean;
  /** 切换路线、重新开始时全身总览从哪一面看 */
  facing: 'front' | 'back';
  stations: RouteStation[];
  /** 默认画法下的全部连线；ordered=false 时为空 */
  links: RouteLink[];
  hints: RouteHint[];
  variants: RouteVariant[];
}

export interface RouteGroup {
  id: string;
  name: string;
  /** 笔记里这一组的说明原句 */
  note: string;
  /** CSS 十六进制色，取自 src/data/palette.ts */
  color: string;
}

export interface WakeRoutesData {
  version: 1;
  title: string;
  source: string;
  noteText: string;
  disclaimer: string;
  landmarks: Record<string, RouteLandmark>;
  /** 语音文字（已做读音替换），供 scripts/voice/build.py 合成 */
  clips: Record<string, { text: string }>;
  groups: RouteGroup[];
  routes: WakeRoute[];
}
