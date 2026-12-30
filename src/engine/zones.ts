import type { AtlasData, CutaneousZoneId } from '../types.ts';
import type { SurfaceIndex } from './surface.ts';

/** 「欲知皮部，以经脉为纪」：手足同名两经合为一部 */
export const ZONE_MERIDIANS: ReadonlyArray<readonly [CutaneousZoneId, readonly string[]]> = [
  ['taiyang', ['bl', 'si']],
  ['yangming', ['st', 'li']],
  ['shaoyang', ['gb', 'te']],
  ['taiyin', ['sp', 'lu']],
  ['shaoyin', ['ki', 'ht']],
  ['jueyin', ['lr', 'pc']],
];

const COUNT = ZONE_MERIDIANS.length;
/** 按距离分桶排队，桶宽比顶点间距小就够准 */
const BUCKET = 0.004;
/** 远近差在这么宽的一带里渐变成各占几成，两部一样远处正好各半，界线因此平滑 */
const BAND = 0.06;
/** 成数再与邻点匀几遍，把碎块并进四周：躯干上约合 1 厘米，指头上网格密，匀得也细 */
const PASSES = 6;

/** 每个顶点四个字节一组，共两组：六部各占几成，占得最多的就是归属 */
export interface ZoneField {
  a: Uint8Array;
  b: Uint8Array;
}

/**
 * 体表归哪一部：离哪条经的体表循行最近就归哪条。
 * 从经脉两旁的顶点出发沿网格往外推，每部只记最近的那段经脉，量的仍是到它的直线距离，
 * 所以手臂不会算到身侧的经脉头上。两经交叉处会互相夹断，留下碎块和细颈，
 * 推完再沿网格匀几遍，碎的就并进四周。分段执行，免得卡住画面。
 */
export function* zoneFieldSteps(atlas: AtlasData, surface: SurfaceIndex, triangles: ArrayLike<number>): Generator<void, ZoneField> {
  const { positions } = surface;
  const count = positions.length / 3;

  // 闭合网格里每条边在两侧三角形中各正反出现一次，按有向边收集就是全部邻点
  const starts = new Uint32Array(count + 1);
  for (let i = 0; i < triangles.length; i++) starts[triangles[i]! + 1]!++;
  for (let v = 0; v < count; v++) starts[v + 1]! += starts[v]!;
  const cursor = starts.slice();
  const near = new Uint32Array(triangles.length);
  for (let t = 0; t < triangles.length; t += 3) {
    for (let k = 0; k < 3; k++) near[cursor[triangles[t + k]!]!++] = triangles[t + ((k + 1) % 3)]!;
  }
  yield;

  const nodes: number[] = [];
  /** 每个节点所在折线的首尾节点 */
  const first: number[] = [];
  const last: number[] = [];
  const zoneOf: number[] = [];
  ZONE_MERIDIANS.forEach(([, meridians], zone) => {
    for (const { id, paths } of atlas.meridians) {
      if (!meridians.includes(id)) continue;
      for (const { points } of paths) {
        const from = nodes.length / 3;
        for (const p of points) {
          nodes.push(...p);
          first.push(from);
          last.push(from + points.length - 1);
          zoneOf.push(zone);
        }
      }
    }
  });

  const toSegment = (v: number, s: number) => {
    const [a, b, p] = [s * 3, s * 3 + 3, v * 3];
    const [ax, ay, az] = [nodes[a]!, nodes[a + 1]!, nodes[a + 2]!];
    const [dx, dy, dz] = [nodes[b]! - ax, nodes[b + 1]! - ay, nodes[b + 2]! - az];
    const [px, py, pz] = [positions[p]! - ax, positions[p + 1]! - ay, positions[p + 2]! - az];
    const t = Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz || 1)));
    return Math.hypot(px - dx * t, py - dy * t, pz - dz * t);
  };

  const best = new Float32Array(count * COUNT).fill(Infinity);
  const segment = new Uint32Array(count * COUNT);
  const least = new Float32Array(count).fill(Infinity);
  const buckets: number[][] = [];
  /** 拿这段经脉和它前后两段去够 v，够得更近就排进队里，返回排在哪个桶 */
  const offer = (v: number, zone: number, around: number): number => {
    const slot = v * COUNT + zone;
    let queued = Infinity;
    for (let s = Math.max(first[around]!, around - 1); s <= Math.min(last[around]! - 1, around + 1); s++) {
      const d = toSegment(v, s);
      if (d >= best[slot]! - 1e-6 || d > least[v]! + BAND) continue;
      best[slot] = d;
      segment[slot] = s;
      least[v] = Math.min(least[v]!, d);
      queued = Math.floor(best[slot]! / BUCKET);
    }
    if (queued < Infinity) (buckets[queued] ??= []).push(slot);
    return queued;
  };
  for (let n = 0; n < zoneOf.length; n++) offer(surface.vertexAt(nodes[n * 3]!, nodes[n * 3 + 1]!, nodes[n * 3 + 2]!), zoneOf[n]!, n);

  let work = 0;
  for (let b = 0; b < buckets.length; b++) {
    const bucket = buckets[b];
    if (!bucket) continue;
    // 推的过程中会往当前桶里续；偶尔补到前面的桶里，就退回去把那一桶做完
    let back = b;
    for (let i = 0; i < bucket.length; i++) {
      const slot = bucket[i]!;
      if (Math.floor(best[slot]! / BUCKET) !== b) continue;
      const v = Math.floor(slot / COUNT);
      const zone = slot - v * COUNT;
      if (best[slot]! > least[v]! + BAND) continue;
      for (let k = starts[v]!; k < starts[v + 1]!; k++) back = Math.min(back, offer(near[k]!, zone, segment[slot]!));
      if (++work % 2048 === 0) yield;
    }
    delete buckets[b];
    if (back < b) b = back - 1;
  }

  const share = new Float32Array(count * COUNT);
  for (let v = 0; v < count; v++) {
    let sum = 0;
    for (let slot = v * COUNT; slot < (v + 1) * COUNT; slot++) sum += share[slot] = Math.max(0, 1 - (best[slot]! - least[v]!) / BAND);
    for (let slot = v * COUNT; slot < (v + 1) * COUNT; slot++) share[slot]! /= sum;
  }
  yield;

  // 三角形大小不匀，按夹角和边长给邻点加权（均值坐标），匀过之后直的界线仍是直的
  const pull = new Float32Array(triangles.length * 2);
  const total = new Float32Array(count);
  for (let i = 0; i < triangles.length; i++) {
    const t = i - (i % 3);
    const [a, b, c] = [triangles[i]! * 3, triangles[t + ((i + 1) % 3)]! * 3, triangles[t + ((i + 2) % 3)]! * 3];
    const [ux, uy, uz] = [positions[b]! - positions[a]!, positions[b + 1]! - positions[a + 1]!, positions[b + 2]! - positions[a + 2]!];
    const [vx, vy, vz] = [positions[c]! - positions[a]!, positions[c + 1]! - positions[a + 1]!, positions[c + 2]! - positions[a + 2]!];
    const [u, v] = [Math.hypot(ux, uy, uz) || 1e-6, Math.hypot(vx, vy, vz) || 1e-6];
    const half = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / Math.max(1e-12, u * v + ux * vx + uy * vy + uz * vz);
    pull[i * 2] = half / u;
    pull[i * 2 + 1] = half / v;
    total[a / 3]! += half / u + half / v;
  }
  yield;

  const next = new Float32Array(count * COUNT);
  for (let pass = 0; pass < PASSES; pass++) {
    next.fill(0);
    for (let i = 0; i < triangles.length; i++) {
      const t = i - (i % 3);
      const [a, b, c] = [triangles[i]! * COUNT, triangles[t + ((i + 1) % 3)]! * COUNT, triangles[t + ((i + 2) % 3)]! * COUNT];
      const [toB, toC] = [pull[i * 2]!, pull[i * 2 + 1]!];
      for (let zone = 0; zone < COUNT; zone++) next[a + zone]! += toB * share[b + zone]! + toC * share[c + zone]!;
      if ((i + 1) % 98304 === 0) yield;
    }
    for (let v = 0; v < count; v++) {
      for (let slot = v * COUNT; slot < (v + 1) * COUNT; slot++) share[slot] = 0.2 * share[slot]! + (0.8 * next[slot]!) / (total[v] || 1);
    }
    yield;
  }

  const field: ZoneField = { a: new Uint8Array(count * 4), b: new Uint8Array(count * 4) };
  for (let v = 0; v < count; v++) {
    for (let zone = 0; zone < COUNT; zone++) {
      (zone < 4 ? field.a : field.b)[v * 4 + (zone % 4)] = Math.round(share[v * COUNT + zone]! * 255);
    }
  }
  return field;
}

/** 一口气算完，供脚本与测试使用 */
export function zoneField(atlas: AtlasData, surface: SurfaceIndex, triangles: ArrayLike<number>): ZoneField {
  const steps = zoneFieldSteps(atlas, surface, triangles);
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

/** 某个顶点归哪一部 */
export function zoneAt({ a, b }: ZoneField, vertex: number): CutaneousZoneId {
  const share = ZONE_MERIDIANS.map((_, zone) => (zone < 4 ? a : b)[vertex * 4 + (zone % 4)]!);
  return ZONE_MERIDIANS[share.indexOf(Math.max(...share))]![0];
}
