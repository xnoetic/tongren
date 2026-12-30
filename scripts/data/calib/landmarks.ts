// 本模型实测的体表标志（世界坐标，左侧），供穴位标定与经外奇穴、骨度标志（build-tcm-data.mjs）共用。
// 量法：scripts/probe/measure.ts 的 extremes / profile 找隆起与凹陷，scripts/probe/probe.ts 的 relief 着色目视确认。
import type { V } from './geo.ts';

/** 平面坐标：手指为自手背看的 [z, y]，足趾为自上看的 [x, z] */
export type P2 = [number, number];

/** 耻骨联合上缘（下腹与阴阜交界横纹）与下缘（联合高约 4.5 cm） */
export const PUBIS = 0.185;
export const PUBIS_LOW = 0.04;
/** 髂前上棘：髂沟与腹股沟折线的外上端 */
export const ASIS: V = [0.39, 0.37, 0.17];
/** 股骨大转子最高点：髋外侧肌间凹陷处 */
export const TROCHANTER: V = [0.5, 0.15, -0.12];
/** 骶管裂孔高度 */
export const HIATUS = 0.09;

/** 腋前纹头 [x, y]（正面看） */
export const AXILLARY_FOLD: P2 = [0.555, 1.38];
/** 肩峰外侧端与肩峰角 */
export const ACROMION: V = [0.707, 1.79, -0.05];
export const ACROMIAL_ANGLE: V = [0.69, 1.765, -0.18];
/** 鹰嘴尖 */
export const OLECRANON: V = [1.0, 0.89, -0.272];

/** 髌骨：髌底高度与内外两端 x、髌尖高度（腘横纹同高） */
export const PATELLA = { base: -1.145, medial: 0.385, lateral: 0.525, apex: -1.29 };
/** 腓骨头最高点 */
export const FIBULAR_HEAD: V = [0.66, -1.42, -0.22];
export const MEDIAL_MALLEOLUS: V = [0.469, -2.448, -0.245];
export const LATERAL_MALLEOLUS: V = [0.672, -2.46, -0.362];

/** 第 2~5 指：掌指关节、近端与远端指间关节（背侧隆起）、甲床中点，掌侧近端指间横纹 */
export const FINGERS: Record<'index' | 'middle' | 'ring' | 'little', { mcp: P2; pip: P2; dip: P2; nail: P2; crease: P2 }> = {
  index: { mcp: [0.3, -0.01], pip: [0.378, -0.122], dip: [0.424, -0.207], nail: [0.44, -0.25], crease: [0.386, -0.143] },
  middle: { mcp: [0.235, -0.045], pip: [0.298, -0.183], dip: [0.34, -0.267], nail: [0.361, -0.323], crease: [0.306, -0.195] },
  ring: { mcp: [0.165, -0.063], pip: [0.202, -0.194], dip: [0.24, -0.283], nail: [0.258, -0.342], crease: [0.214, -0.215] },
  little: { mcp: [0.1, -0.075], pip: [0.096, -0.178], dip: [0.096, -0.271], nail: [0.098, -0.319], crease: [0.095, -0.212] },
};
/** 指蹼缘近侧的手背赤白肉际，依次为拇食、食中、中环、环小指间 */
export const FINGER_WEBS: P2[] = [[0.318, 0.05], [0.3, -0.1], [0.23, -0.128], [0.152, -0.143]];
/** 拇、食、中、环、小指尖端 */
export const FINGER_TIPS: V[] = [[1.2, -0.05, 0.478], [1.383, -0.278, 0.434], [1.427, -0.354, 0.366], [1.407, -0.372, 0.26], [1.407, -0.343, 0.098]];
/** 拇指指间关节中心，与该处甲面外法向、指尖走向 */
export const THUMB = { ip: [1.2225, 0.005, 0.41] as V, dorsal: [-0.716, 0.605, 0.348] as V, along: [-0.05, -0.63, 0.775] as V };

/** 足趾尖（拇趾至小趾）与趾蹼缘（1-2 至 4-5） */
export const TOE_TIPS: P2[] = [[0.733, 0.33], [0.807, 0.286], [0.846, 0.241], [0.876, 0.188], [0.893, 0.134]];
export const TOE_WEBS: P2[] = [[0.742, 0.188], [0.8025, 0.174], [0.842, 0.133], [0.87, 0.0885]];
