// 穴位标定：按骨度分寸与本模型实测体表标志计算 361 穴（左侧计算，右侧沿法向镜像贴面），
// 生成十四经与奇经八脉的体表路线（穴位 + 航点，沿体表逐段细分），写回 source/atlas.yml；
// 体内循行示意与旧体表穴位重合的端点同步改到新位置（source/internal-routes.json）。
// 运行：node scripts/data/calib/run.ts，之后 node scripts/data/build.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { load, dump } from 'js-yaml';
import { near, hit, lerp, dist, normalAt, type V } from './geo.ts';
import { headPoints } from './head.ts';
import { trunkPoints } from './trunk.ts';
import { limbPoints } from './limbs.ts';
import { routes, type Token } from './routes.ts';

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
const oldPositions: Record<string, V[]> = {};
let moved = 0;
for (const m of raw.meridians) {
  for (const p of m.points ?? []) {
    const l = left[p.id];
    if (!l) throw new Error(`未标定的穴位: ${p.id}`);
    oldPositions[p.id] = p.positions;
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
      for (let i = 1; i < ctrl.length; i++) subdivide(ctrl[i - 1]!, ctrl[i]!, out, 0, `${m.id}[${side ? 'R' : 'L'}${pi}] ${String(tokens[i - 1]).slice(0, 12)}→${String(tokens[i]).slice(0, 12)}`);
      paths.push(out.map(round));
      vertexCount += out.length;
    });
  }
  m.paths = paths;
}

// 3. 体内循行示意：与旧体表穴位重合（< 0.05）的端点改到该穴新位置
const internal = JSON.parse(readFileSync(internalPath, 'utf8')) as Record<string, { branches: InternalBranch[] }>;
const snapped: string[] = [];
for (const [mid, route] of Object.entries(internal)) {
  for (const branch of route.branches) {
    branch.points = branch.points.map((q) => {
      let best: V | null = null;
      let bestId = '';
      let bd = 0.05;
      for (const [id, ps] of Object.entries(oldPositions)) {
        ps.forEach((p, i) => {
          const d = dist(q, p);
          if (d < bd) {
            bd = d;
            best = positions[id]![i]!;
            bestId = `${id}${ps.length > 1 ? (i ? 'R' : 'L') : ''}`;
          }
        });
      }
      if (!best) return q;
      snapped.push(`${mid} ${q.join(',')} → ${bestId}`);
      return round(best);
    });
  }
}

writeFileSync(ymlPath, `---\n${dump(raw, { flowLevel: 5, lineWidth: -1, noRefs: true })}`);
writeFileSync(internalPath, `${JSON.stringify(internal, null, 2)}\n`);

console.log(`穴位 ${Object.keys(positions).length} 个，平均移动 ${(moved / Object.keys(positions).length).toFixed(3)}`);
console.log(`路线 ${raw.meridians.reduce((n, m) => n + (m.paths?.length ?? 0), 0)} 条，顶点 ${vertexCount} 个`);
console.log(`体内循行端点改接 ${snapped.length} 处：\n  ${snapped.join('\n  ')}`);
if (warnings.length) console.log(`路线待查（两控制点间体表明显外凸或跳面）${warnings.length} 处：\n  ${warnings.join('\n  ')}`);
