// 丹道内景关窍与中医要位坐标字典（基于 body.glb 实测坐标系：Y 向上，正面 +Z，左侧 +X）。
// 体内深层关窍标为 cavity，隔着身体也画得出来，与 WHO 体表标准穴位严格区分并标注「文献空间示意」。

import type { AtlasData, CameraView, RouteOverlay, RouteOverlayLink, RouteOverlayStation, Side, Vec3 } from './types.ts';
import { CAMERA_FOV } from './engine/math.ts';
import { pointPosition, sideIndex } from './query.ts';

export interface LandmarkDef {
  id: string;
  name: string;
  kind: 'cavity' | 'landmark' | 'point';
  /** 若绑定 WHO 穴位则优先取 atlas.json 的实测贴面坐标与机位 */
  pointId?: string;
  /** 显式 3D 坐标（体内深层关窍或非 WHO 体表部位） */
  position?: Vec3;
  normal?: Vec3;
  view?: CameraView;
  tag: string;
  desc: string;
}

export const LANDMARKS: Record<string, LandmarkDef> = {
  huiyin: {
    id: 'huiyin',
    name: '会阴（海底）',
    kind: 'landmark',
    pointId: 'CV1',
    position: [0, -0.2064, -0.0403],
    normal: [0, -0.95, 0.3],
    view: { position: [1.35, -0.15, 2.25], target: [0, -0.15, 0] },
    tag: '任督之始 · 文献示意',
    desc: '前阴与后阴之间，任脉、督脉、冲脉同起于此，丹经称「海底」「生死窍」。',
  },
  weilv: {
    id: 'weilv',
    name: '尾闾关',
    kind: 'landmark',
    pointId: 'GV1',
    position: [0.0017, -0.1638, -0.2081],
    normal: [0, -0.15, -0.98],
    view: { position: [0.75, 0.05, -2.55], target: [0, -0.12, -0.18] },
    tag: '后三关 · 下关',
    desc: '尾骨末端、督脉长强一带，内丹河车沿督脉上升所过第一关（文献空间示意）。',
  },
  'lower-dantian': {
    id: 'lower-dantian',
    name: '下丹田（气海真室）',
    kind: 'cavity',
    position: [0, 0.42, 0.05],
    normal: [0, 0, 1],
    view: { position: [1.45, 0.55, 2.45], target: [0, 0.42, 0.05] },
    tag: '三丹田 · 体内示意',
    desc: '脐下腹内深处，前对气海、关元，后对命门，丹经多以之为藏精聚气之炉鼎（文献空间示意）。',
  },
  qihai: {
    id: 'qihai',
    name: '气海',
    kind: 'point',
    pointId: 'CV6',
    tag: '任脉要穴',
    desc: '下腹部前正中线上，脐中下 1.5 寸。',
  },
  guanyuan: {
    id: 'guanyuan',
    name: '关元',
    kind: 'point',
    pointId: 'CV4',
    tag: '任脉要穴',
    desc: '下腹部前正中线上，脐中下 3 寸，足三阴与任脉之会。',
  },
  shenque: {
    id: 'shenque',
    name: '神阙（脐中）',
    kind: 'point',
    pointId: 'CV8',
    tag: '任脉要穴',
    desc: '脐中央，先天生蒂之处。',
  },
  mingmen: {
    id: 'mingmen',
    name: '命门（两肾间）',
    kind: 'cavity',
    position: [0, 0.665, -0.14],
    normal: [0, 0, -1],
    view: { position: [-1.35, 0.78, -2.45], target: [0, 0.665, -0.14] },
    tag: '两肾之间 · 体内示意',
    desc: '后腰督脉命门（GV4）之深处、两肾之间，《难经》所谓肾间动气之位（文献空间示意）。',
  },
  huangting: {
    id: 'huangting',
    name: '黄庭（中宫）',
    kind: 'cavity',
    position: [0, 0.92, 0.05],
    normal: [0, 0, 1],
    view: { position: [1.45, 1.0, 2.45], target: [0, 0.92, 0.05] },
    tag: '中焦虚空 · 体内示意',
    desc: '心之下、脐之上中宫脾土虚空处，《黄庭经》与丹经以「黄」为中色、「庭」为虚庭（文献空间示意）。',
  },
  jiaji: {
    id: 'jiaji',
    name: '夹脊关（辘轳关）',
    kind: 'landmark',
    pointId: 'GV10',
    position: [0, 1.36, -0.395],
    normal: [0, 0.05, -0.99],
    view: { position: [0.95, 1.48, -2.5], target: [0, 1.36, -0.35] },
    tag: '后三关 · 中关',
    desc: '背脊正中、与心（膻中）相对处，督脉至阳至灵台一带，河车过背第二关（文献空间示意）。',
  },
  jianggong: {
    id: 'jianggong',
    name: '绛宫（中丹田）',
    kind: 'cavity',
    position: [0, 1.33, 0.05],
    normal: [0, 0, 1],
    view: { position: [1.5, 1.42, 2.35], target: [0, 1.33, 0.05] },
    tag: '三丹田 · 体内示意',
    desc: '胸中膻中深处、心藏之宫，丹经称中丹田或绛宫（文献空间示意）。',
  },
  zhonglou: {
    id: 'zhonglou',
    name: '十二重楼（喉）',
    kind: 'cavity',
    position: [0, 1.92, 0.12],
    normal: [0, 0, 1],
    view: { position: [1.25, 1.98, 2.0], target: [0, 1.92, 0.12] },
    tag: '任脉降道 · 文献示意',
    desc: '咽喉气管十二环，任脉天突至廉泉段，玉液金液自上腭降下之通路（文献空间示意）。',
  },
  yuzhen: {
    id: 'yuzhen',
    name: '玉枕关（铁壁关）',
    kind: 'landmark',
    pointId: 'GV17',
    position: [0, 2.44, -0.27],
    normal: [0, 0.1, -0.99],
    view: { position: [0.9, 2.52, -2.05], target: [0, 2.44, -0.22] },
    tag: '后三关 · 上关',
    desc: '后脑枕骨粗隆、督脉风府至脑户一带，河车上行入脑之第三关（文献空间示意）。',
  },
  niwan: {
    id: 'niwan',
    name: '泥丸宫（上丹田）',
    kind: 'cavity',
    position: [0, 2.56, 0.02],
    normal: [0, 0.4, 0.9],
    view: { position: [1.35, 2.68, 1.75], target: [0, 2.56, 0.02] },
    tag: '三丹田 · 体内示意',
    desc: '头颅正中、百会之下、眉心之深处，《黄庭经》称「泥丸百节皆有神」（文献空间示意）。',
  },
  xuanguan: {
    id: 'xuanguan',
    name: '天心（两目祖窍）',
    kind: 'landmark',
    position: [0, 2.53, 0.34],
    normal: [0, 0.08, 0.99],
    view: { position: [0.6, 2.58, 1.85], target: [0, 2.53, 0.3] },
    tag: '回光守中 · 文献示意',
    desc: '两目之间、眉心印堂一带，《太乙金华宗旨》称天心、方寸，为回光返照之枢（文献空间示意）。',
  },
  queqiao: {
    id: 'queqiao',
    name: '鹊桥（任督交会）',
    kind: 'landmark',
    position: [0, 2.22, 0.385],
    normal: [0, 0, 1],
    view: { position: [0.95, 2.26, 1.85], target: [0, 2.22, 0.36] },
    tag: '督降任接 · 文献示意',
    desc: '口内上腭龈交（GV28）与下唇承浆（CV24）衔接处，舌抵上腭以接任督（文献空间示意）。',
  },
  baihui: {
    id: 'baihui',
    name: '百会（昆仑顶）',
    kind: 'point',
    pointId: 'GV20',
    tag: '督脉巅顶 · 诸阳之会',
    desc: '头顶正中线上，前发际正中直上 5 寸，丹经亦喻为昆仑之巅。',
  },
  yongquan: {
    id: 'yongquan',
    name: '涌泉',
    kind: 'point',
    pointId: 'KI1',
    tag: '足少阴肾经井穴',
    desc: '足底前部凹陷处，足少阴经之始。',
  },
  laogong: {
    id: 'laogong',
    name: '劳宫',
    kind: 'point',
    pointId: 'PC8',
    tag: '手厥阴心包经荥穴',
    desc: '掌心横纹中，第二、三掌骨之间。',
  },
  cunkou: {
    id: 'cunkou',
    name: '寸口（太渊脉位）',
    kind: 'point',
    pointId: 'LU9',
    tag: '脉会太渊 · 诊脉之宗',
    desc: '腕掌侧横纹桡侧端、桡动脉搏动处，《难经》一难所谓「独取寸口」。',
  },
  renying: {
    id: 'renying',
    name: '人迎脉位',
    kind: 'point',
    pointId: 'ST9',
    tag: '颈侧动脉 · 人迎气口诊',
    desc: '喉结旁，胸锁乳突肌前缘颈总动脉搏动处，古与寸口合参阴阳。',
  },
  fuyang: {
    id: 'fuyang',
    name: '趺阳脉位（冲阳）',
    kind: 'point',
    pointId: 'ST42',
    tag: '足背动脉 · 候胃气',
    desc: '足背最高处足背动脉搏动处，《伤寒论》用以候胃气盛衰。',
  },
};

export interface ResolvedStepAnchor {
  position: Vec3;
  normal: Vec3;
  view: CameraView;
  kind: 'point' | 'landmark' | 'cavity';
  label: string;
  tag?: string;
}

/** 解析某个 step 在 3D 人体上的锚点与机位（优先 landmark，其次首个 WHO 穴位） */
export function resolveStepAnchor(
  data: AtlasData,
  step: { label: string; tag?: string | null; landmark?: string | null; points?: string[] | null },
  side: Side,
): ResolvedStepAnchor | null {
  if (step.landmark) {
    const lm = LANDMARKS[step.landmark];
    if (lm) {
      if (lm.kind === 'cavity' && lm.position && lm.view) {
        return {
          position: lm.position,
          normal: lm.normal ?? [0, 0, 1],
          view: lm.view,
          kind: 'cavity',
          label: lm.name,
          tag: lm.tag,
        };
      }
      if (lm.pointId && data.points[lm.pointId]) {
        const pt = data.points[lm.pointId]!;
        const idx = sideIndex(pt, side);
        return {
          position: lm.position ?? pt.positions[idx] ?? pt.positions[0]!,
          normal: lm.normal ?? pt.normals[idx] ?? pt.normals[0] ?? [0, 0, 1],
          view: lm.view ?? pt.views[idx] ?? pt.views[0]!,
          kind: lm.kind,
          label: lm.name,
          tag: lm.tag,
        };
      }
      if (lm.position && lm.view) {
        return {
          position: lm.position,
          normal: lm.normal ?? [0, 0, 1],
          view: lm.view,
          kind: lm.kind,
          label: lm.name,
          tag: lm.tag,
        };
      }
    }
  }

  const firstPid = step.points?.find((pid) => Boolean(data.points[pid]));
  if (firstPid) {
    const pt = data.points[firstPid]!;
    const idx = sideIndex(pt, side);
    return {
      position: pt.positions[idx] ?? pt.positions[0]!,
      normal: pt.normals[idx] ?? pt.normals[0] ?? [0, 0, 1],
      view: pt.views[idx] ?? pt.views[0]!,
      kind: 'point',
      label: `${pt.name} (${pt.id})`,
      tag: step.tag ?? undefined,
    };
  }
  return null;
}

/**
 * 一步讲好几处、彼此又隔得远时，只对着第一处的特写会把别的都漏在画面外。
 * 有穴位落在特写之外，就返回该一起收进画面的位置：特写对着的那一处与左右两侧的穴位；特写装得下则返回 null。
 */
export function pointsBeyondCloseup(data: AtlasData, closeup: CameraView, pointIds: readonly string[], side: Side): Vec3[] | null {
  const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const reach = distance(closeup.position, closeup.target) * Math.tan((CAMERA_FOV * Math.PI) / 360);
  const points = pointIds.flatMap((id) => data.points[id] ?? []);
  if (points.every((pt) => distance(pointPosition(pt, side), closeup.target) <= reach)) return null;
  return [closeup.target, ...points.flatMap((pt) => pt.positions)];
}

/** 在两点之间生成平滑的 3D 弧线（体内关窍走内部平滑曲线，体表走略外拱曲线） */
function buildArcPoints(a: Vec3, b: Vec3, aNormal: Vec3, bNormal: Vec3, internal: boolean): Vec3[] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const chord = Math.hypot(dx, dy, dz);
  if (chord < 0.01) return [a, b];

  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  const mz = (a[2] + b[2]) / 2;

  let cx = mx;
  let cy = my;
  let cz = mz;

  if (internal) {
    // 体内通道轻微朝身体前后趋势微弯，保持在躯干/中轴内
    const avgZ = (a[2] + b[2]) / 2;
    cz = avgZ + (avgZ >= 0 ? 0.035 : -0.035);
  } else {
    let nx = aNormal[0] + bNormal[0];
    let ny = aNormal[1] + bNormal[1];
    let nz = aNormal[2] + bNormal[2];
    const nlen = Math.hypot(nx, ny, nz);
    const arch = Math.min(0.28, Math.max(0.05, chord * 0.2));
    if (nlen > 0.25) {
      nx /= nlen;
      ny /= nlen;
      nz /= nlen;
    } else {
      // 两端法向近乎相反时（如前后跨越），向 +X 侧微拱或走中轴外缘
      nx = 0.7;
      ny = 0.15;
      nz = 0.2;
      const l = Math.hypot(nx, ny, nz);
      nx /= l;
      ny /= l;
      nz /= l;
    }
    cx = mx + nx * arch;
    cy = my + ny * arch;
    cz = mz + nz * arch;
  }

  const samples = Math.max(12, Math.min(36, Math.round(chord * 20)));
  const pts: Vec3[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const it = 1 - t;
    pts.push([
      it * it * a[0] + 2 * it * t * cx + t * t * b[0],
      it * it * a[1] + 2 * it * t * cy + t * t * b[1],
      it * it * a[2] + 2 * it * t * cz + t * t * b[2],
    ]);
  }
  return pts;
}

/** 把含关窍或自定义步序的 spec 构建成 3D RouteOverlay */
export function buildStepRouteOverlay(
  data: AtlasData,
  steps: ReadonlyArray<{ id: string; label: string; tag?: string | null; landmark?: string | null; points?: string[] | null }>,
  side: Side,
  options: { color: string; style: 'dashed' | 'flow' | 'none'; loop: boolean },
): { overlay: RouteOverlay | null; stepToStation: Map<number, number>; stationViews: Array<CameraView | null> } {
  const stepToStation = new Map<number, number>();
  const stations: RouteOverlayStation[] = [];
  const anchors: ResolvedStepAnchor[] = [];
  const stationViews: Array<CameraView | null> = [];

  const hasAnyLandmark = steps.some((st) => Boolean(st.landmark));
  // 若全是普通经脉步且 routeStyle === 'none'，不叠加 route 层
  if (!hasAnyLandmark && options.style === 'none') {
    return { overlay: null, stepToStation, stationViews };
  }

  steps.forEach((step, idx) => {
    if (options.style === 'none' && !step.landmark) return;
    const anchor = resolveStepAnchor(data, step, side);
    if (!anchor) return;
    const sIdx = stations.length;
    stepToStation.set(idx, sIdx);
    anchors.push(anchor);
    stationViews.push(anchor.view);

    // 若为双侧非中线穴位，双侧都标注
    const markers = [{ position: anchor.position, normal: anchor.normal, kind: anchor.kind }];
    if (!step.landmark && step.points && step.points.length > 0) {
      const pt = data.points[step.points[0]!];
      if (pt && pt.positions.length > 1) {
        const otherIdx = sideIndex(pt, side) === 0 ? 1 : 0;
        if (pt.positions[otherIdx]) {
          markers.push({
            position: pt.positions[otherIdx]!,
            normal: pt.normals[otherIdx] ?? anchor.normal,
            kind: 'point',
          });
        }
      }
    }

    stations.push({
      id: step.id,
      label: anchor.label,
      kind: anchor.kind,
      tag: anchor.tag,
      markers,
    });
  });

  if (stations.length === 0) {
    return { overlay: null, stepToStation, stationViews };
  }

  const links: RouteOverlayLink[] = [];
  if (options.style !== 'none' && stations.length >= 2) {
    const count = options.loop ? stations.length : stations.length - 1;
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % stations.length;
      const a = anchors[i]!;
      const b = anchors[next]!;
      const internal = a.kind === 'cavity' || b.kind === 'cavity';
      links.push({
        from: i,
        to: next,
        points: buildArcPoints(a.position, b.position, a.normal, b.normal, internal),
      });
    }
  }

  return {
    overlay: {
      color: options.color,
      style: options.style === 'none' ? 'dashed' : options.style,
      loop: options.loop,
      focusedOnly: links.length === 0,
      stations,
      links,
    },
    stepToStation,
    stationViews,
  };
}
