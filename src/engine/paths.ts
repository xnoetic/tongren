// 路径的几何：图例把「穴位、脏腑」写成一串节点，这里拆成贴着皮肤走的段与体内的段。
import * as THREE from 'three';
import type { TcmOrganLobe } from '../types.ts';
import type { SurfaceIndex, SurfacePath } from './surface.ts';

export interface PathNode {
  id: string;
  position: THREE.Vector3;
  normal: THREE.Vector3;
  internal: boolean;
  /** 脏腑的大小 */
  lobes?: readonly TcmOrganLobe[];
  /** 所在经脉线的全部顶点与自己的序号，只有 WHO 经穴有 */
  line?: { points: readonly THREE.Vector3[]; vertex: number };
}

export interface SurfaceRun {
  inner: false;
  path: SurfacePath;
  /** 途经的节点；只有一个时，这段是从该穴走到入里处的引线 */
  nodes: PathNode[];
}

export interface InnerRun {
  inner: true;
  curve: THREE.CatmullRomCurve3;
  nodes: PathNode[];
  /** 前面、后面有没有接着的一段体表线 */
  enters: boolean;
  leaves: boolean;
}

export type PathRun = SurfaceRun | InnerRun;

/** 依次穿过各点的光滑曲线 */
export function throughPoints(points: readonly THREE.Vector3[]): THREE.CatmullRomCurve3 {
  const curve = new THREE.CatmullRomCurve3([...points], false, 'centripetal');
  curve.arcLengthDivisions = Math.max(200, points.length * 48);
  return curve;
}

/** 体内线至少埋在皮下这么深 */
const MARGIN = 0.03;

function chordInside(surface: SurfaceIndex, from: THREE.Vector3, to: THREE.Vector3): boolean {
  const length = from.distanceTo(to);
  const n = Math.ceil(length / 0.05);
  const normal = new THREE.Vector3();
  for (let i = 1; i < n; i++) {
    const p = from.clone().lerp(to, i / n);
    if (p.distanceTo(from) > 0.04 && surface.depth(p, normal) < -0.012) return false;
  }
  return true;
}

/** 同在一条经脉线上的两穴之间的那一段，两端也算；不在同一条线上返回 null */
function alongLine(a: PathNode, b: PathNode): THREE.Vector3[] | null {
  if (!a.line || a.line.points !== b.line?.points || a.line.vertex === b.line.vertex) return null;
  const { points } = a.line;
  const [from, to] = [a.line.vertex, b.line.vertex];
  return from < to ? points.slice(from, to + 1) : points.slice(to, from + 1).reverse();
}

/** 把一串体表点向走向的右侧平移，两端仍落在穴位上 */
function shifted(points: readonly THREE.Vector3[], normals: readonly THREE.Vector3[], by: number): THREE.Vector3[] {
  const last = points.length - 1;
  const lengths = [0];
  for (let i = 1; i <= last; i++) lengths.push(lengths[i - 1]! + points[i]!.distanceTo(points[i - 1]!));
  return points.map((p, i) => {
    const side = points[Math.min(last, i + 1)]!.clone().sub(points[Math.max(0, i - 1)]!).cross(normals[i]!).normalize();
    const fromEnd = Math.min(lengths[i]!, lengths[last]! - lengths[i]!);
    return p.clone().addScaledVector(side, by * THREE.MathUtils.smoothstep(fromEnd, 0, by * 2.5));
  });
}

/** 依次给出一串体表点的朝向：每一点从前一点的朝向找起 */
function facings(surface: SurfaceIndex, points: readonly THREE.Vector3[], first: THREE.Vector3): THREE.Vector3[] {
  const out = [first];
  for (const p of points.slice(1)) {
    const n = out[out.length - 1]!.clone();
    surface.snap(p.clone(), n);
    out.push(n);
  }
  return out;
}

/**
 * 四肢的穴位连到胸腹里的脏腑，直线会穿过手臂与躯干之间的空处。
 * 先顺着本经走到能直入的地方，返回途中的体表点（不含起点）。
 */
function leadIn(surface: SurfaceIndex, from: PathNode, target: THREE.Vector3): THREE.Vector3[] {
  if (!from.line || chordInside(surface, from.position, target)) return [];
  const { points, vertex } = from.line;
  const step = (points[vertex + 1] ?? points[vertex]!).distanceTo(target) < (points[vertex - 1] ?? points[vertex]!).distanceTo(target) ? 1 : -1;
  const route: THREE.Vector3[] = [];
  for (let i = vertex + step; points[i]; i += step) {
    route.push(points[i]!);
    if (chordInside(surface, points[i]!, target)) return route;
  }
  return [];
}

/** 穿过各节点的体内曲线；露出体表的地方压回皮下，颏下、颈前这类凹处才不会悬空 */
function innerCurve(surface: SurfaceIndex, nodes: readonly THREE.Vector3[]): THREE.CatmullRomCurve3 {
  const raw = throughPoints(nodes);
  const samples: Array<{ p: THREE.Vector3; fixed: boolean }> = [];
  for (let k = 0; k + 1 < nodes.length; k++) {
    const n = Math.max(1, Math.ceil(nodes[k]!.distanceTo(nodes[k + 1]!) / 0.05));
    for (let i = 0; i < n; i++) {
      samples.push({ p: raw.getPoint((k + i / n) / (nodes.length - 1)), fixed: i === 0 });
    }
  }
  samples.push({ p: nodes[nodes.length - 1]!.clone(), fixed: true });

  const normal = new THREE.Vector3();
  let moved = false;
  for (let round = 0; round < 6; round++) {
    let pushed = false;
    samples.forEach(({ p, fixed }, i) => {
      if (fixed) return;
      if (moved) p.multiplyScalar(2).add(samples[i - 1]!.p).add(samples[i + 1]!.p).multiplyScalar(0.25);
      const ends = Math.min(p.distanceTo(samples[0]!.p), p.distanceTo(samples[samples.length - 1]!.p));
      const margin = Math.min(MARGIN, ends * 0.4);
      const depth = surface.depth(p, normal);
      if (depth >= margin) return;
      p.addScaledVector(normal, depth - margin);
      pushed = true;
    });
    if (!pushed) break;
    moved = true;
  }
  return moved ? throughPoints(samples.map((s) => s.p)) : raw;
}

interface Leg {
  inner: boolean;
  points: THREE.Vector3[];
  normals: THREE.Vector3[];
  nodes: PathNode[];
}

/** 相邻两个节点之间怎么走：都在体表就贴着走，有一头在体内就入里，入里之前可能先要沿本经走一段 */
function legsBetween(surface: SurfaceIndex, a: PathNode, b: PathNode, { followLines = false, beside = 0 }: PlanOptions): Leg[] {
  if (!a.internal && !b.internal) {
    const line = followLines ? alongLine(a, b) : null;
    if (!line) return [{ inner: false, points: [a.position, b.position], normals: [a.normal, b.normal], nodes: [a, b] }];
    const normals = facings(surface, line, a.normal);
    return [{ inner: false, points: beside ? shifted(line, normals, beside) : line, normals, nodes: [a, b] }];
  }
  const direct = { inner: true, points: [a.position, b.position], normals: [a.normal, b.normal], nodes: [a, b] };
  if (a.internal === b.internal) return [direct];

  const outer = a.internal ? b : a;
  const route = leadIn(surface, outer, a.internal ? a.position : b.position);
  if (!route.length) return [direct];
  const points = [outer.position, ...route];
  const normals = facings(surface, points, outer.normal);
  const [gate, facing] = [points[points.length - 1]!, normals[normals.length - 1]!];
  if (a.internal) {
    return [
      { inner: true, points: [a.position, gate], normals: [a.normal, facing], nodes: [a, b] },
      { inner: false, points: points.reverse(), normals: normals.reverse(), nodes: [b] },
    ];
  }
  return [
    { inner: false, points, normals, nodes: [a] },
    { inner: true, points: [gate, b.position], normals: [facing, b.normal], nodes: [a, b] },
  ];
}

export interface PlanOptions {
  /** 转折处走圆角，宽带用 */
  rounded?: boolean;
  /** 同一条经脉上的两穴之间照经脉的走线，不另抄近路 */
  followLines?: boolean;
  /** 照经脉走线时与它并排隔开多少，0 即重合 */
  beside?: number;
}

export function planPath(nodes: readonly PathNode[], surface: SurfaceIndex, options: PlanOptions = {}): PathRun[] {
  const legs: Leg[] = [];
  for (let i = 0; i + 1 < nodes.length; i++) {
    for (const leg of legsBetween(surface, nodes[i]!, nodes[i + 1]!, options)) {
      const last = legs[legs.length - 1];
      if (last?.inner !== leg.inner) {
        legs.push(leg);
        continue;
      }
      // 后一段的起点就是前一段的终点
      last.points.push(...leg.points.slice(1));
      last.normals.push(...leg.normals.slice(1));
      last.nodes.push(...leg.nodes.filter((n) => !last.nodes.includes(n)));
    }
  }
  return legs.map(({ inner, points, normals, nodes: members }, i) =>
    inner
      ? { inner, curve: innerCurve(surface, points), nodes: members, enters: i > 0, leaves: i + 1 < legs.length }
      : { inner, path: surface.trace(points, normals, options.rounded), nodes: members },
  );
}

function passes(node: PathNode, trail: readonly THREE.Vector3[]): boolean {
  const { x, y, z } = node.position;
  // 左右不计：体内循行只画一侧，图例可能画在另一侧
  return trail.some((q) =>
    [q.x, -q.x].some((qx) => {
      if (!node.lobes) return Math.hypot(qx - x, q.y - y, q.z - z) < 0.2;
      return node.lobes.some(({ pos, radii }) => {
        // 咽喉一类细长的部位放宽到手指粗细，线从旁边过也算到了
        const [rx, ry, rz] = radii.map((r) => Math.max(r, 0.1) * 1.25) as [number, number, number];
        return Math.hypot((qx - pos[0]) / rx, (q.y - pos[1]) / ry, (q.z - pos[2]) / rz) < 1;
      });
    }),
  );
}

/**
 * 图例的一段体内线是不是照着 trail 又描了一遍：出入体表的地方都对得上，
 * 途中的脏腑每五个里最多漏一个。络脉从四肢的络穴入里，入口对不上，不会被当成重复。
 */
export function retraces(nodes: readonly PathNode[], trail: readonly THREE.Vector3[]): boolean {
  if (!trail.length) return false;
  const missed = nodes.filter((node) => !passes(node, trail));
  return missed.every((node) => node.internal) && missed.length <= Math.floor(nodes.length / 5);
}
