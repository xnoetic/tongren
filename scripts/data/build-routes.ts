// 路线页数据构建：source/wake-routes.yml + dist/atlas.json + assets/models/body.glb
// → dist/wake-routes.json。运行：npm run data:routes；atlas.json 重新标定后必须重跑。
// 体表部位取点、多穴站机位、站间弧线都在这里离线算好，运行时不需要人体网格。
// Node 24 原生类型擦除：只用 import type，相对导入带 .ts 后缀。

import { readFileSync, writeFileSync } from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import * as THREE from 'three';
import { body, hit, near, normalAt } from './calib/geo.ts';
import type { AtlasData, AtlasPoint, CameraView, Vec3 } from '../../src/types.ts';
import type {
  RouteGroup,
  RouteHint,
  RouteLandmark,
  RouteLink,
  RouteStation,
  RouteVariant,
  StationMarker,
  WakeRoute,
  WakeRoutesData,
} from '../../src/routes/types.ts';

interface RawProbe {
  kind: 'near' | 'ray';
  point?: Vec3;
  origin?: Vec3;
  direction?: Vec3;
}

interface RawLandmark {
  name: string;
  description: string;
  probe: RawProbe;
  viewDistance?: number;
  /** 镜头优先方向（左侧；右侧 x 取反）；缺省沿体表法向 */
  viewFrom?: Vec3;
}

interface RawStation {
  points?: string[];
  /** 与 points 一一对应，只用于核对 atlas.json 的穴名 */
  names?: string[];
  /** 多穴站的站名 */
  name?: string;
  together?: boolean;
  landmark?: string;
  clip?: string;
  /** center：以本侧各穴中心为连线端点；缺省为本侧每穴各连一条 */
  link?: 'center';
  viewDistance?: number;
  viewFrom?: Vec3;
}

interface RawRoute {
  id: string;
  group: string;
  name: string;
  shortName: string;
  ordered: boolean;
  facing: 'front' | 'back';
  stations: RawStation[];
  hints?: RouteHint[];
  variants?: Array<{ from: number; to: number; options: Array<{ id: string; label: string; viaMidline?: boolean }> }>;
}

interface RawWakeRoutes {
  version: 1;
  title: string;
  source: string;
  disclaimer: string;
  noteText: string;
  landmarks: Record<string, RawLandmark>;
  clips: Record<string, string>;
  groups: RouteGroup[];
  routes: RawRoute[];
}

/** 连线端点 */
interface Anchor {
  position: THREE.Vector3;
  normal: THREE.Vector3;
  midline: boolean;
}

const root = new URL('../../', import.meta.url);
const UP = new THREE.Vector3(0, 1, 0);
const raycaster = new THREE.Raycaster();
const round4 = (n: number) => Math.round(n * 1e4) / 1e4;
const v3 = (p: readonly number[]) => new THREE.Vector3(p[0], p[1], p[2]);
const out = (v: THREE.Vector3): Vec3 => [round4(v.x), round4(v.y), round4(v.z)];

/** 点在人体内：向上的射线与体表的交点为奇数 */
function inside(p: THREE.Vector3): boolean {
  raycaster.set(p, UP);
  raycaster.near = 0;
  raycaster.far = 100;
  return raycaster.intersectObject(body.mesh).length % 2 === 1;
}

/** 在体外，且离体表至少 gap */
function clear(p: THREE.Vector3, gap: number): boolean {
  const closest = body.bvh.closestPointToPoint(p);
  return closest !== null && closest.distance >= gap && !inside(p);
}

/** 相机到目标点的视线不被人体遮挡 */
function visible(camera: THREE.Vector3, target: THREE.Vector3): boolean {
  const direction = target.clone().sub(camera);
  const length = direction.length();
  raycaster.set(camera, direction.normalize());
  raycaster.near = 0.001;
  raycaster.far = Math.max(0.001, length - 0.03);
  return raycaster.intersectObject(body.mesh).length === 0;
}

/** 右侧：左侧点镜像后沿镜像法向回射贴到右侧体表（同 scripts/data/calib/run.ts 的 mirror） */
function mirror(p: Vec3): Vec3 {
  const n = normalAt(p);
  const pm: Vec3 = [-p[0], p[1], p[2]];
  const nm: Vec3 = [-n[0], n[1], n[2]];
  const h = hit([pm[0] + nm[0] * 0.03, pm[1] + nm[1] * 0.03, pm[2] + nm[2] * 0.03], [-nm[0], -nm[1], -nm[2]]);
  return h && v3(h).distanceTo(v3(pm)) < 0.03 ? h : near(pm);
}

function buildLandmark(id: string, raw: RawLandmark): RouteLandmark {
  const left = raw.probe.kind === 'near' ? near(raw.probe.point!) : hit(raw.probe.origin!, raw.probe.direction!);
  if (!left) throw new Error(`体表部位取点失败：${id}`);
  const right = mirror(left);
  return {
    id,
    name: raw.name,
    description: raw.description,
    positions: [out(v3(left)), out(v3(right))],
    normals: [out(v3(normalAt(left))), out(v3(normalAt(right)))],
  };
}

/** 镜头距离：同 build.ts 的取景规则（头面颈 1.6，手足 1.8，其余 2.4）；站点可用 viewDistance 覆盖 */
function baseDistance(region: string): number {
  if (/头|面|颈|颊|额|鼻|目|口|耳|颞|百会/.test(region)) return 1.6;
  if (/手|掌|指|足|趾|腕|踝/.test(region)) return 1.8;
  return 2.4;
}

const AZIMUTHS = [0, 20, -20, 40, -40, 60, -60, 90, -90, 120, -120];
const ELEVATIONS = [0, 15, -20, 30, 45, -35, 60];
/** 手机竖屏的水平半视角约 7.9°（竖直视角 34°、宽高比 0.46）的正切：多点站的全部目标点要落在其中 70% 内 */
const NARROW_HALF_TAN = 0.139;

/** 框住全部目标点的无遮挡机位：从 preferred 方向起按方位/仰角网格搜索（同 build.ts 的 createViewFinder） */
function findView(targets: THREE.Vector3[], preferred: THREE.Vector3, distance: number): CameraView | null {
  const center = targets.reduce((sum, t) => sum.add(t), new THREE.Vector3()).divideScalar(targets.length);
  const forward = preferred.clone().normalize();
  let right = new THREE.Vector3().crossVectors(UP, forward);
  right = right.lengthSq() < 1e-4 ? new THREE.Vector3(1, 0, 0) : right.normalize();
  const up = new THREE.Vector3().crossVectors(forward, right).normalize();
  const spread = Math.max(...targets.map((t) => {
    const d = t.clone().sub(center);
    return d.addScaledVector(forward, -d.dot(forward)).length();
  }));
  const dist = Math.max(distance, spread / NARROW_HALF_TAN / 0.7);
  for (const el of ELEVATIONS) {
    for (const az of AZIMUTHS) {
      const a = THREE.MathUtils.degToRad(az);
      const e = THREE.MathUtils.degToRad(el);
      const dir = forward.clone().multiplyScalar(Math.cos(e) * Math.cos(a))
        .addScaledVector(right, Math.cos(e) * Math.sin(a))
        .addScaledVector(up, Math.sin(e))
        .normalize();
      const camera = center.clone().addScaledVector(dir, dist);
      if (camera.length() > 12 || !clear(camera, 0.35)) continue;
      if (targets.every((t) => visible(camera, t))) return { position: out(camera), target: out(center) };
    }
  }
  return null;
}

/**
 * 多穴站、左右一起的站与体表部位站的左右机位：框住该侧应看到的全部标记（together 时为全部标记）。
 * 多穴站找不到同时看到全部标记的机位时退回首穴的 atlas 机位并打印警告；体表部位站直接报错。
 */
function sideViews(
  markers: StationMarker[],
  viewFrom: Vec3 | null,
  distance: number,
  together: boolean,
  where: string,
  fallback: AtlasPoint | null,
): { left: CameraView; right: CameraView } {
  const view = (side: 'left' | 'right'): CameraView => {
    const framed = together ? markers : markers.filter((m) => m.side === side || m.side === 'midline');
    const preferred = viewFrom
      ? v3([side === 'right' ? -viewFrom[0] : viewFrom[0], viewFrom[1], viewFrom[2]])
      : framed.reduce((sum, m) => sum.add(v3(m.normal)), new THREE.Vector3());
    const found = findView(framed.map((m) => v3(m.position)), preferred, distance);
    if (found) return found;
    if (!fallback) throw new Error(`找不到无遮挡机位：${where} ${side}`);
    console.warn(`警告：${where} ${side} 找不到同时看到全部标记的机位，改用 ${fallback.id} 的机位`);
    return fallback.views[side === 'right' && fallback.views.length > 1 ? 1 : 0]!;
  };
  return { left: view('left'), right: view('right') };
}

function pointMarkers(point: AtlasPoint): StationMarker[] {
  return point.positions.map((position, i): StationMarker => ({
    ref: point.id,
    side: point.positions.length === 1 ? 'midline' : i === 0 ? 'left' : 'right',
    kind: 'point',
    position,
    normal: point.normals[i]!,
  }));
}

/** 连线端点：本侧标记（中线穴两侧共用）；link: center 取本侧各穴中心贴回体表 */
function anchors(station: RouteStation, raw: RawStation, side: 'left' | 'right'): Anchor[] {
  const own = station.markers.filter((m) => m.side === side || m.side === 'midline');
  if (raw.link === 'center') {
    const center = own.reduce((sum, m) => sum.add(v3(m.position)), new THREE.Vector3()).divideScalar(own.length);
    const p = near(out(center));
    return [{ position: v3(p), normal: v3(normalAt(p)), midline: false }];
  }
  return own.map((m) => ({ position: v3(m.position), normal: v3(m.normal), midline: m.side === 'midline' }));
}

const LIFT = 0.006; // 端点沿法向外移，与经脉线一致
const END_GAP = 0.003; // 端点 4 cm 内只要求在体外
const MIN_GAP = 0.012; // 其余部分离体表的最小距离
const HEIGHTS = [0.33, 0.45, 0.6, 0.8, 1.0, 1.3]; // 控制点伸出的长度 / 弦长
const BENDS = [0, 0.6, 1.2, 2.5]; // 拱起方向偏离端点法向的程度
const TURNS = [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180]; // 拱起方向绕弦旋转的角度（度）

/**
 * 两站之间的弧线：三次贝塞尔，两个控制点从端点沿「法向 + 拱起方向」伸出，整条线必须在体外。
 * 由低到高、由直到弯依次尝试，用第一条合格的；都不合格则构建失败。按约 1.5 cm 弧长等距采样（至少 48 段），检查与输出用同一组点。
 */
function arc(a: Anchor, b: Anchor, where: string): Vec3[] {
  const start = a.position.clone().addScaledVector(a.normal, LIFT);
  const end = b.position.clone().addScaledVector(b.normal, LIFT);
  const chord = end.clone().sub(start);
  const length = chord.length();
  if (length < 1e-4) throw new Error(`连线两端重合：${where}`);
  chord.normalize();
  const mid = start.clone().add(end).multiplyScalar(0.5);
  let base = a.normal.clone().add(b.normal);
  // 两端法向接近相反（绕到身体另一面）：改为朝身体外侧拱起
  if (base.length() < 0.5) base = new THREE.Vector3(Math.sign(mid.x) || 1, 0, 0);
  base.addScaledVector(chord, -base.dot(chord));
  if (base.lengthSq() < 1e-6) base = new THREE.Vector3().crossVectors(chord, UP);
  if (base.lengthSq() < 1e-6) base = new THREE.Vector3(1, 0, 0);
  base.normalize();
  for (const k of HEIGHTS) {
    const h = Math.max(0.05, k * length);
    for (const w of BENDS) {
      for (const turn of w === 0 ? [0] : TURNS) {
        const bend = base.clone().applyAxisAngle(chord, THREE.MathUtils.degToRad(turn)).multiplyScalar(w);
        const c1 = start.clone().addScaledVector(a.normal.clone().add(bend).normalize(), h);
        const c2 = end.clone().addScaledVector(b.normal.clone().add(bend).normalize(), h);
        const curve = new THREE.CubicBezierCurve3(start, c1, c2, end);
        const points = curve.getSpacedPoints(Math.max(48, Math.ceil(curve.getLength() / 0.015)));
        if (points.every((p) => clear(p, p.distanceTo(start) < 0.04 || p.distanceTo(end) < 0.04 ? END_GAP : MIN_GAP))) return points.map(out);
      }
    }
  }
  throw new Error(`连线穿入人体：${where}`);
}

/** 首尾相接的折线拼成一条（去掉重复的接点） */
function joined(parts: Vec3[][]): Vec3[] {
  return parts.flatMap((part, i) => (i === 0 ? part : part.slice(1)));
}

async function main() {
  const source = loadYaml(readFileSync(new URL('source/wake-routes.yml', root), 'utf8')) as RawWakeRoutes;
  const atlas = JSON.parse(readFileSync(new URL('dist/atlas.json', root), 'utf8')) as AtlasData;
  const outPath = new URL('dist/wake-routes.json', root).pathname;
  if (source.version !== 1) throw new Error('source/wake-routes.yml version 必须为 1');

  const landmarks: Record<string, RouteLandmark> = {};
  for (const [id, raw] of Object.entries(source.landmarks)) landmarks[id] = buildLandmark(id, raw);

  const requireClip = (id: string, where: string) => {
    if (!source.clips[id]) throw new Error(`缺少语音文字 clips.${id}：${where}`);
    return id;
  };

  function buildStation(raw: RawStation, where: string): RouteStation {
    if (raw.landmark) {
      const landmark = landmarks[raw.landmark];
      const rawLandmark = source.landmarks[raw.landmark];
      if (!landmark || !rawLandmark) throw new Error(`未知体表部位 ${raw.landmark}：${where}`);
      const markers = (['left', 'right'] as const).map((side, i): StationMarker => ({
        ref: landmark.id,
        side,
        kind: 'landmark',
        position: landmark.positions[i]!,
        normal: landmark.normals[i]!,
      }));
      return {
        name: landmark.name,
        kind: 'landmark',
        pointIds: [],
        landmarkId: landmark.id,
        together: false,
        markers,
        views: sideViews(markers, rawLandmark.viewFrom ?? null, rawLandmark.viewDistance ?? 2.4, false, where, null),
        audio: { clipId: requireClip(landmark.id, where) },
      };
    }
    const ids = raw.points ?? [];
    if (!ids.length) throw new Error(`站点既没有 points 也没有 landmark：${where}`);
    if (!raw.names || raw.names.length !== ids.length) throw new Error(`names 必须与 points 一一对应：${where}`);
    const points = ids.map((id, i) => {
      const point = atlas.points[id];
      if (!point) throw new Error(`WHO 编号不存在 ${id}：${where}`);
      if (point.name !== raw.names![i]) throw new Error(`穴名不符 ${id}：atlas.json 为 ${point.name}，yml 写的是 ${raw.names![i]}（${where}）`);
      return point;
    });
    const single = points.length === 1;
    if (!single && (!raw.name || !raw.clip)) throw new Error(`多穴站需要 name 与 clip：${where}`);
    const markers = points.flatMap(pointMarkers);
    const together = Boolean(raw.together);
    const first = points[0]!;
    const views = single && !together
      ? { left: first.views[0]!, right: first.views[1] ?? first.views[0]! }
      : sideViews(markers, raw.viewFrom ?? null, raw.viewDistance ?? baseDistance(first.region), together, where, first);
    return {
      name: single ? first.name : raw.name!,
      kind: single ? 'point' : 'points',
      pointIds: ids,
      landmarkId: null,
      together,
      markers,
      views,
      audio: single ? { pointId: first.id } : { clipId: requireClip(raw.clip!, where) },
    };
  }

  const routes: WakeRoute[] = source.routes.map((raw) => {
    if (!source.groups.some((group) => group.id === raw.group)) throw new Error(`未知分组 ${raw.group}：${raw.id}`);
    if (raw.facing !== 'front' && raw.facing !== 'back') throw new Error(`facing 只能是 front 或 back：${raw.id}`);
    const stations = raw.stations.map((station, i) => buildStation(station, `${raw.id} 第 ${i + 1} 站`));
    const segment = (from: number, to: number) => {
      if (!raw.ordered || from < 0 || to !== from + 1 || to >= stations.length) throw new Error(`段落 ${from}→${to} 不合法：${raw.id}`);
    };

    const linksBetween = (i: number): RouteLink[] => {
      const result: RouteLink[] = [];
      for (const side of ['left', 'right'] as const) {
        for (const a of anchors(stations[i]!, raw.stations[i]!, side)) {
          for (const b of anchors(stations[i + 1]!, raw.stations[i + 1]!, side)) {
            const midline = a.midline && b.midline;
            if (midline && side === 'right') continue; // 中线到中线只画一条
            result.push({ from: i, to: i + 1, side: midline ? 'midline' : side, points: arc(a, b, `${raw.id} ${i}→${i + 1} ${side}`) });
          }
        }
      }
      return result;
    };
    const links = raw.ordered ? stations.slice(0, -1).flatMap((_, i) => linksBetween(i)) : [];

    /** 聚拢画法：左右两条线都先到颈后正中、与起点同高的体表点，再一起上到下一站 */
    const viaMidline = (from: number, to: number): RouteLink[] =>
      (['left', 'right'] as const).flatMap((side) =>
        anchors(stations[from]!, raw.stations[from]!, side).flatMap((a) => {
          const m = hit([0, a.position.y, -5], [0, 0, 1]);
          if (!m) throw new Error(`颈后正中取点失败：${raw.id}`);
          const middle: Anchor = { position: v3(m), normal: v3(normalAt(m)), midline: true };
          return anchors(stations[to]!, raw.stations[to]!, side).map((b): RouteLink => ({
            from,
            to,
            side,
            points: joined([arc(a, middle, `${raw.id} ${side} 聚拢`), arc(middle, b, `${raw.id} ${side} 上行`)]),
          }));
        }),
      );

    const variants: RouteVariant[] = (raw.variants ?? []).flatMap(({ from, to, options }) => {
      segment(from, to);
      if (!options.length || options[0]!.viaMidline) throw new Error(`第一种画法必须是默认画法：${raw.id}`);
      return options.map((option) => ({
        id: option.id,
        label: option.label,
        from,
        to,
        links: option.viaMidline ? viaMidline(from, to) : links.filter((link) => link.from === from && link.to === to),
      }));
    });
    const hints = (raw.hints ?? []).map(({ from, to, text }) => {
      segment(from, to);
      return { from, to, text };
    });
    return { id: raw.id, groupId: raw.group, name: raw.name, shortName: raw.shortName, ordered: raw.ordered, facing: raw.facing, stations, links, hints, variants };
  });

  const data: WakeRoutesData = {
    version: 1,
    title: source.title,
    source: source.source,
    noteText: source.noteText,
    disclaimer: source.disclaimer,
    landmarks,
    clips: Object.fromEntries(Object.entries(source.clips).sort(([a], [b]) => a.localeCompare(b)).map(([id, text]) => [id, { text }])),
    groups: source.groups.map(({ id, name, note, color }) => ({ id, name, note, color })),
    routes,
  };
  writeFileSync(outPath, JSON.stringify(data, null, 2) + '\n');
  const stationCount = routes.reduce((n, r) => n + r.stations.length, 0);
  const linkCount = routes.reduce((n, r) => n + r.links.length + r.variants.reduce((m, v) => m + v.links.length, 0), 0);
  console.log(`输出 ${outPath}：${routes.length} 条路线，${stationCount} 站，${linkCount} 条连线（含画法）`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
