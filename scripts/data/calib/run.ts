// 穴位标定：按骨度分寸与本模型实测体表标志计算 361 穴（左侧计算，右侧沿法向镜像贴面），
// 生成十四经与奇经八脉的体表路线（穴位 + 航点，沿体表逐段细分，转角圆滑），写回 source/atlas.yml；
// 体内循行示意的站点按同一套标志与脏腑位置重算（source/internal-routes.json，站名、次序、出处不动）。
// 运行：node scripts/data/calib/run.ts，之后 node scripts/data/build.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { load, dump } from 'js-yaml';
import { near, hit, lerp, dist, normalAt, isInside, type V } from './geo.ts';
import { headPoints } from './head.ts';
import { trunkPoints } from './trunk.ts';
import { limbPoints } from './limbs.ts';
import { routes, type Token } from './routes.ts';
import { internalStations } from './internal.ts';
import { organs } from './organs.ts';

interface RawPoint {
  id: string;
  positions: V[];
}
interface RawMeridian {
  id: string;
  paths?: V[][];
  points?: RawPoint[];
  tour_points?: string[];
}
interface InternalBranch {
  label: string;
  stations?: string[];
  points: V[];
}

const root = new URL('../../../', import.meta.url);
const ymlPath = new URL('source/atlas.yml', root);
const internalPath = new URL('source/internal-routes.json', root);
const raw = load(readFileSync(ymlPath, 'utf8')) as { meridians: RawMeridian[] };

const round = (v: V): V => v.map((c) => Math.round(c * 1e5) / 1e5) as V;

/** 右侧：镜像后沿镜像法向回射贴到右侧体表（模型左右近似对称，差异 < 1 cm） */
function mirror(p: V): V {
  const n = normalAt(p);
  const pm: V = [-p[0], p[1], p[2]];
  const nm: V = [-n[0], n[1], n[2]];
  const h = hit([pm[0] + nm[0] * 0.03, pm[1] + nm[1] * 0.03, pm[2] + nm[2] * 0.03], [-nm[0], -nm[1], -nm[2]]);
  return h && dist(h, pm) < 0.03 ? h : near(pm);
}

// 1. 穴位
const left: Record<string, V> = { ...headPoints(), ...trunkPoints(), ...limbPoints() };
const positions: Record<string, V[]> = {};
let moved = 0;
for (const m of raw.meridians) {
  for (const p of m.points ?? []) {
    const l = left[p.id];
    if (!l) throw new Error(`未标定的穴位: ${p.id}`);
    positions[p.id] = p.positions.length > 1 ? [l, mirror(l)] : [l];
    moved += dist(p.positions[0]!, l);
    p.positions = positions[p.id]!.map(round);
  }
}

// 2. 路线：控制点逐段中点投影细分（弦长 ≤ 0.025）
const warnings: string[] = [];
function subdivide(a: V, b: V, out: V[], depth: number, label: string) {
  const d = dist(a, b);
  if (d <= 0.025 || depth > 12) {
    out.push(b);
    return;
  }
  const mid = lerp(a, b, 0.5);
  const m = near(mid);
  if (depth === 0 && d > 0.05 && dist(m, mid) > 0.45 * d) warnings.push(`${label}: 中点离弦 ${dist(m, mid).toFixed(3)}，弦长 ${d.toFixed(3)}`);
  subdivide(a, m, out, depth + 1, label);
  subdivide(m, b, out, depth + 1, label);
}

/**
 * 转角圆滑：线在穴位处不打硬折。每个控制点取前后两段走向的角平分方向作公共切线，离开控制点 BEND 以内
 * 按 Hermite 基函数衰减回原折线，再贴回体表；控制点（穴位、航点）本身不动。
 */
const BEND = 0.11;
function smoothBends(line: V[], corners: number[]): V[] {
  const s = [0];
  for (let i = 1; i < line.length; i++) s.push(s[i - 1]! + dist(line[i - 1]!, line[i]!));
  const at = (d: number): V => {
    let i = s.findIndex((v) => v >= d);
    if (i < 0) i = s.length - 1;
    if (i === 0) return line[0]!;
    const span = s[i]! - s[i - 1]!;
    return lerp(line[i - 1]!, line[i]!, span > 0 ? (d - s[i - 1]!) / span : 0);
  };
  const unit = (a: V, b: V): V => {
    const l = dist(a, b) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l];
  };
  const shift: V[] = line.map(() => [0, 0, 0]);
  for (let c = 1; c < corners.length - 1; c++) {
    const k = corners[c]!;
    const before = s[k]! - s[corners[c - 1]!]!;
    const after = s[corners[c + 1]!]! - s[k]!;
    if (before < 1e-6 || after < 1e-6) continue;
    const d0 = unit(at(s[k]! - Math.min(0.02, before / 2)), line[k]!);
    const d1 = unit(line[k]!, at(s[k]! + Math.min(0.02, after / 2)));
    const sum: V = [d0[0] + d1[0], d0[1] + d1[1], d0[2] + d1[2]];
    const l = Math.hypot(...sum);
    if (l < 0.2) continue; // 近乎原路折回，没有可用的公共切线
    for (let i = corners[c - 1]!; i <= corners[c + 1]!; i++) {
      const back = i < k;
      const w = Math.min(BEND, back ? before : after);
      const u = Math.abs(s[i]! - s[k]!) / w;
      if (u <= 0 || u >= 1) continue;
      const h = w * u * (1 - u) * (1 - u) * (back ? -1 : 1);
      const d = back ? d0 : d1;
      for (let j = 0; j < 3; j++) shift[i]![j]! += h * (sum[j]! / l - d[j]!);
    }
  }
  const pinned = new Set(corners);
  return line.map((p, i) => (pinned.has(i) ? p : near([p[0] + shift[i]![0], p[1] + shift[i]![1], p[2] + shift[i]![2]])));
}

function resolve(tok: Token, side: 0 | 1): V {
  if (typeof tok !== 'string') return side === 0 ? tok : mirror(tok);
  const [id, s] = tok.split(':') as [string, string | undefined];
  const ps = positions[id];
  if (!ps) throw new Error(`路线引用了不存在的穴位: ${tok}`);
  const index = s === 'R' ? 1 : s === 'L' ? 0 : Math.min(side, ps.length - 1);
  return ps[index]!;
}

const defs = routes();
// 奇经循经穴（tour_points）必须按顺序出现在该脉第一条路线的控制点里，构建时才能沿本脉路线追踪
for (const m of raw.meridians) {
  if (!m.tour_points) continue;
  const tokens = defs[m.id]!.paths[0]!.filter((t): t is string => typeof t === 'string').map((t) => t.split(':')[0]!);
  let at = -1;
  for (const id of m.tour_points) {
    const next = tokens.indexOf(id, at + 1);
    if (next < 0) throw new Error(`${m.id} 路线未按 tour_points 顺序经过 ${id}`);
    at = next;
  }
}
let vertexCount = 0;
for (const m of raw.meridians) {
  const def = defs[m.id];
  if (!def) throw new Error(`缺少路线定义: ${m.id}`);
  const sides: (0 | 1)[] = def.side === 'bilateral' ? [0, 1] : [0];
  const paths: V[][] = [];
  for (const side of sides) {
    def.paths.forEach((tokens, pi) => {
      const ctrl = tokens.map((t) => resolve(t, side));
      const out: V[] = [ctrl[0]!];
      const corners = [0];
      for (let i = 1; i < ctrl.length; i++) {
        subdivide(ctrl[i - 1]!, ctrl[i]!, out, 0, `${m.id}[${side ? 'R' : 'L'}${pi}] ${String(tokens[i - 1]).slice(0, 12)}→${String(tokens[i]).slice(0, 12)}`);
        corners.push(out.length - 1);
      }
      const line = smoothBends(out, corners);
      const lost = line.findIndex((p) => isInside(p));
      if (lost >= 0) throw new Error(`${m.id}[${side ? 'R' : 'L'}${pi}] 第 ${lost} 个顶点 ${line[lost]!.map((v) => v.toFixed(3))} 落进口鼻内壁，请补航点`);
      paths.push(line.map(round));
      vertexCount += out.length;
    });
  }
  m.paths = paths;
}

// 3. 体内循行示意：站点按标定后的穴位与脏腑位置重算；站名必须与 label 逐字一致，对不上就停
const internal = JSON.parse(readFileSync(internalPath, 'utf8')) as Record<string, { branches: InternalBranch[] }>;
const at = (id: string, side: 0 | 1 = 0): V => positions[id]![side]!;
const stations = internalStations(at, organs(at));
let internalMoved = 0;
let internalCount = 0;
for (const [mid, route] of Object.entries(internal)) {
  const table = stations[mid];
  if (!table || table.length !== route.branches.length) throw new Error(`${mid} 体内循行的段数与站点表不一致`);
  route.branches = route.branches.map((branch, i) => {
    const line = table[i]!;
    const names = line.map(([name]) => name).filter(Boolean).join('→');
    if (names !== branch.label.split('：')[1]) throw new Error(`${mid} 体内循行站名不符：${branch.label} / ${names}`);
    if (branch.points.length === line.length) line.forEach(([, p], k) => (internalMoved += dist(p, branch.points[k]!)));
    internalCount += line.length;
    return { label: branch.label, stations: line.map(([name]) => name), points: line.map(([, p]) => round(p)) };
  });
}

writeFileSync(ymlPath, `---\n${dump(raw, { flowLevel: 5, lineWidth: -1, noRefs: true })}`);
writeFileSync(internalPath, `${JSON.stringify(internal, null, 2)}\n`);

console.log(`穴位 ${Object.keys(positions).length} 个，平均移动 ${(moved / Object.keys(positions).length).toFixed(3)}`);
console.log(`路线 ${raw.meridians.reduce((n, m) => n + (m.paths?.length ?? 0), 0)} 条，顶点 ${vertexCount} 个`);
console.log(`体内循行 ${Object.keys(internal).length} 经 ${internalCount} 站，累计移动 ${internalMoved.toFixed(2)}`);
if (warnings.length) console.log(`路线待查（两控制点间体表明显外凸或跳面）${warnings.length} 处：\n  ${warnings.join('\n  ')}`);
