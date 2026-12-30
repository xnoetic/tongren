// 开发用：生成按区域标注穴位的正交视图清单。node scripts/probe/views.ts <points.json|atlas.yml> <outPrefix> [regions...]
import { readFileSync, writeFileSync } from 'node:fs';
import { load } from 'js-yaml';

type V = [number, number, number];
const [src, prefix, ...only] = process.argv.slice(2);
let pts: Record<string, V[]> = {};
if (src!.endsWith('.yml')) {
  const d = load(readFileSync(src!, 'utf8')) as { meridians: { points?: { id: string; positions: V[] }[] }[] };
  for (const m of d.meridians) for (const p of m.points ?? []) pts[p.id] = p.positions;
} else {
  pts = JSON.parse(readFileSync(src!, 'utf8'));
}

interface Region { dir: V; center: V; width: number; aspect: number; px?: number; grid?: number; filter: (p: V) => boolean; distance?: number; near?: number; up?: V }
const left = (p: V) => p[0] > -0.01;
const R: Record<string, Region> = {
  face: { dir: [0, 0, -1], center: [0.08, 2.42, 0], width: 0.42, aspect: 0.8, grid: 0.01, filter: (p) => left(p) && p[1] > 2.08 && p[2] > 0.15 },
  headside: { dir: [-1, 0, 0], center: [0, 2.52, 0.0], width: 0.8, aspect: 1.05, grid: 0.02, filter: (p) => p[0] > 0.08 && p[1] > 2.15 },
  headtop: { dir: [0, -1, 0], up: [0, 0, -1], center: [0, 2.8, 0.0], width: 0.7, aspect: 0.85, grid: 0.02, filter: (p) => left(p) && p[1] > 2.6 },
  headback: { dir: [0, 0, 1], center: [0.1, 2.4, 0], width: 0.6, aspect: 0.85, grid: 0.02, filter: (p) => left(p) && p[1] > 2.1 && p[2] < 0.0 },
  neck: { dir: [0, 0, -1], center: [0.12, 1.95, 0], width: 0.5, aspect: 0.9, grid: 0.02, filter: (p) => left(p) && p[1] > 1.72 && p[1] < 2.15 && p[2] > -0.05 },
  neckside: { dir: [-1, 0, 0], center: [0, 2.05, 0.0], width: 0.6, aspect: 0.9, grid: 0.02, filter: (p) => p[0] > 0.05 && p[1] > 1.8 && p[1] < 2.36 },
  chest: { dir: [0, 0, -1], center: [0.32, 1.35, 0], width: 0.9, aspect: 0.95, grid: 0.05, filter: (p) => left(p) && p[1] > 0.85 && p[1] < 1.9 && p[2] > 0.05 && p[0] < 0.7 },
  abdomen: { dir: [0, 0, -1], center: [0.25, 0.55, 0], width: 0.8, aspect: 0.8, grid: 0.05, filter: (p) => left(p) && p[1] > -0.25 && p[1] < 1.15 && p[2] > 0.1 && p[0] < 0.55 },
  flank: { dir: [-1, 0, 0], center: [0.5, 0.9, 0.0], width: 0.9, aspect: 0.7, grid: 0.05, filter: (p) => p[0] > 0.35 && p[1] > 0.2 && p[1] < 1.6 && p[0] < 0.62 },
  upperback: { dir: [0, 0, 1], center: [0.3, 1.5, 0], width: 0.9, aspect: 1.0, grid: 0.05, filter: (p) => left(p) && p[1] > 1.0 && p[1] < 2.05 && p[2] < -0.1 && p[0] < 0.8 },
  lowerback: { dir: [0, 0, 1], center: [0.25, 0.25, 0], width: 0.8, aspect: 0.65, grid: 0.05, filter: (p) => left(p) && p[1] > -0.55 && p[1] < 1.05 && p[2] < -0.1 && p[0] < 0.6 },
  armfront: { dir: [0, 0, -1], center: [0.95, 0.75, 0], width: 0.8, aspect: 0.5, grid: 0.05, filter: (p) => p[0] > 0.55 && p[1] > 0.1 && p[1] < 1.7 && p[2] > -0.12 },
  armback: { dir: [0, 0, 1], center: [0.95, 0.75, 0], width: 0.8, aspect: 0.5, grid: 0.05, filter: (p) => p[0] > 0.55 && p[1] > 0.1 && p[1] < 1.8 && p[2] < -0.05 },
  armlat: { dir: [-1, 0, 0], center: [1.0, 0.75, -0.05], width: 0.7, aspect: 0.45, grid: 0.05, filter: (p) => p[0] > 0.7 && p[1] > 0.1 && p[1] < 1.7 },
  armmed: { dir: [1, 0, 0], center: [1.0, 0.75, -0.05], width: 0.7, aspect: 0.45, grid: 0.05, distance: 0.45, near: 0.01, filter: (p) => p[0] > 0.7 && p[1] > 0.1 && p[1] < 1.4 },
  handdorsal: { dir: [-1, 0, 0], center: [1.3, -0.08, 0.25], width: 0.5, aspect: 0.85, grid: 0.01, filter: (p) => p[0] > 1.1 && p[1] < 0.22 },
  handpalm: { dir: [1, 0, 0], center: [1.3, -0.08, 0.25], width: 0.5, aspect: 0.85, grid: 0.01, distance: 0.35, near: 0.01, filter: (p) => p[0] > 1.1 && p[1] < 0.22 },
  legfront: { dir: [0, 0, -1], center: [0.38, -1.3, 0], width: 0.7, aspect: 0.4, grid: 0.05, filter: (p) => left(p) && p[1] < -0.2 && p[1] > -2.5 && p[2] > -0.15 },
  leglat: { dir: [-1, 0, 0], center: [0.4, -1.35, -0.1], width: 0.7, aspect: 0.33, grid: 0.05, filter: (p) => p[0] > 0.38 && p[1] < -0.2 && p[1] > -2.5 },
  legmed: { dir: [1, 0, 0], center: [0.3, -1.35, -0.1], width: 0.7, aspect: 0.33, grid: 0.05, distance: 0.35, near: 0.01, filter: (p) => p[0] > 0.0 && p[0] < 0.5 && p[1] < -0.1 && p[1] > -2.5 },
  legback: { dir: [0, 0, 1], center: [0.38, -1.1, 0], width: 0.7, aspect: 0.4, grid: 0.05, filter: (p) => left(p) && p[1] < -0.1 && p[1] > -2.4 && p[2] < -0.12 },
  footlat: { dir: [-1, 0, 0], center: [0.6, -2.55, 0.0], width: 0.7, aspect: 1.6, grid: 0.02, filter: (p) => p[0] > 0.5 && p[1] < -2.3 },
  footmed: { dir: [1, 0, 0], center: [0.6, -2.55, 0.0], width: 0.7, aspect: 1.6, grid: 0.02, distance: 0.4, near: 0.01, filter: (p) => p[0] > 0.3 && p[0] < 0.62 && p[1] < -2.3 },
  foottop: { dir: [0, -1, 0], up: [0, 0, -1], center: [0.65, -2.6, 0.05], width: 0.5, aspect: 0.75, grid: 0.02, filter: (p) => p[0] > 0.4 && p[1] < -2.4 && p[2] > -0.15 },
  footsole: { dir: [0, 1, 0], up: [0, 0, -1], center: [0.62, -2.7, 0.0], width: 0.5, aspect: 0.65, grid: 0.02, filter: (p) => p[0] > 0.4 && p[1] < -2.65 },
};
const views = [];
for (const [name, r] of Object.entries(R)) {
  if (only.length && !only.includes(name)) continue;
  const points = [];
  for (const [id, ps] of Object.entries(pts)) {
    const p = ps[0]!;
    if (r.filter(p)) points.push({ p, label: id, color: '#ff2a5c' });
  }
  // 掠射光：自镜头前上方斜照，凸显骨性突起与皮肤皱褶
  const up = r.up ?? [0, 1, 0];
  const d = r.dir;
  const side = [d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0]];
  const light = [0, 1, 2].map((k) => -0.55 * d[k]! + 0.8 * up[k]! + 0.3 * side[k]!);
  views.push({ out: `${prefix}-${name}.png`, dir: r.dir, up: r.up, center: r.center, width: r.width, aspect: r.aspect, px: r.px ?? 1200, grid: r.grid, labelEvery: 2, distance: r.distance, near: r.near, ambient: 0.6, keyIntensity: 2.0, light, points });
}
writeFileSync(`${prefix}-views.json`, JSON.stringify(views));
console.log(views.map((v) => `${v.out} ${v.points.length}`).join('\n'));
