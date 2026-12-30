// 开发用：人体网格几何查询。node scripts/probe/measure.ts '<表达式>'
// 可用：ray(o, d) 首个命中；front(x, y) / back(x, y) 前后体表点；side(sign, y, z) 侧面；
// section(y) 水平截面线段；profile(x, y0, y1, step, 'front'|'back') 竖向轮廓；near(p) 最近表面点
import * as THREE from 'three';
import { loadBodyMesh } from '../data/body-mesh.ts';

const glb = new URL('../../assets/models/body.glb', import.meta.url).pathname;
const body = await loadBodyMesh(glb);
const { bvh, geom } = body;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const arr = (v: THREE.Vector3) => [r4(v.x), r4(v.y), r4(v.z)];

function ray(o: number[], d: number[], all = false) {
  const r = new THREE.Ray(new THREE.Vector3(...o), new THREE.Vector3(...d).normalize());
  if (all) return bvh.raycast(r, THREE.DoubleSide).sort((a, b) => a.distance - b.distance).map((h) => arr(h.point));
  const h = bvh.raycastFirst(r, THREE.DoubleSide);
  return h ? arr(h.point) : null;
}
const first = (o: number[], d: number[]) => ray(o, d) as number[] | null;
const front = (x: number, y: number) => first([x, y, 5], [0, 0, -1]);
const back = (x: number, y: number) => first([x, y, -5], [0, 0, 1]);
const side = (sign: number, y: number, z: number) => first([sign * 5, y, z], [-sign, 0, 0]);
const near = (p: number[]) => arr(bvh.closestPointToPoint(new THREE.Vector3(...p))!.point);

function section(y: number) {
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const idx = geom.getIndex()!;
  const segs: number[][][] = [];
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < idx.count; i += 3) {
    for (let k = 0; k < 3; k++) v[k]!.fromBufferAttribute(pos, idx.getX(i + k));
    const pts: number[][] = [];
    for (let k = 0; k < 3; k++) {
      const a = v[k]!;
      const b = v[(k + 1) % 3]!;
      if ((a.y - y) * (b.y - y) < 0) {
        const t = (y - a.y) / (b.y - a.y);
        pts.push([r4(a.x + (b.x - a.x) * t), r4(a.z + (b.z - a.z) * t)]);
      }
    }
    if (pts.length === 2) segs.push(pts);
  }
  return segs;
}
/** 截面点云在 x 区间内的 z 极值 */
function sectionRange(y: number, x0: number, x1: number) {
  const pts = section(y).flat().filter((p) => p[0]! >= x0 && p[0]! <= x1);
  if (!pts.length) return null;
  const zs = pts.map((p) => p[1]!);
  const xs = pts.map((p) => p[0]!);
  return { n: pts.length, xmin: Math.min(...xs), xmax: Math.max(...xs), zmin: Math.min(...zs), zmax: Math.max(...zs) };
}
function profile(x: number, y0: number, y1: number, step = 0.01, face: 'front' | 'back' = 'front') {
  const out: string[] = [];
  for (let y = y0; y <= y1 + 1e-9; y += step) {
    const h = face === 'front' ? front(x, y) : back(x, y);
    out.push(`${y.toFixed(3)}:${h ? h[2]!.toFixed(4) : '-'}`);
  }
  return out.join(' ');
}
/** 竖直剖面（固定 y，沿 x 扫描）前/后表面 z */
function rowProfile(y: number, x0: number, x1: number, step = 0.01, face: 'front' | 'back' = 'front') {
  const out: string[] = [];
  for (let x = x0; x <= x1 + 1e-9; x += step) {
    const h = face === 'front' ? front(x, y) : back(x, y);
    out.push(`${x.toFixed(3)}:${h ? h[2]!.toFixed(4) : '-'}`);
  }
  return out.join(' ');
}

/** 平面截面折线（按连通顺序串联）：plane = { n: 法向, d: 常数 }，返回 3D 点列（最长的一条） */
function slice(n: number[], d: number, filter?: (p: number[]) => boolean) {
  const normal = new THREE.Vector3(...n).normalize();
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const idx = geom.getIndex()!;
  const segs: [THREE.Vector3, THREE.Vector3][] = [];
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < idx.count; i += 3) {
    for (let k = 0; k < 3; k++) v[k]!.fromBufferAttribute(pos, idx.getX(i + k));
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k < 3; k++) {
      const a = v[k]!;
      const b = v[(k + 1) % 3]!;
      const da = a.dot(normal) - d;
      const db = b.dot(normal) - d;
      if (da * db < 0) pts.push(a.clone().lerp(b, da / (da - db)));
    }
    if (pts.length === 2 && (!filter || (filter(arr(pts[0]!)) && filter(arr(pts[1]!))))) segs.push([pts[0]!, pts[1]!]);
  }
  // 串联：端点哈希
  const key = (p: THREE.Vector3) => `${Math.round(p.x * 1e5)},${Math.round(p.y * 1e5)},${Math.round(p.z * 1e5)}`;
  const adj = new Map<string, { p: THREE.Vector3; next: string[] }>();
  for (const [a, b] of segs) {
    const ka = key(a), kb = key(b);
    if (!adj.has(ka)) adj.set(ka, { p: a, next: [] });
    if (!adj.has(kb)) adj.set(kb, { p: b, next: [] });
    adj.get(ka)!.next.push(kb);
    adj.get(kb)!.next.push(ka);
  }
  const seen = new Set<string>();
  const chains: THREE.Vector3[][] = [];
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    // 从端点（度为 1）开始，否则任意
    let s0 = start;
    const comp: string[] = [];
    const stack = [start];
    const compSeen = new Set<string>();
    while (stack.length) { const k = stack.pop()!; if (compSeen.has(k)) continue; compSeen.add(k); comp.push(k); for (const nk of adj.get(k)!.next) stack.push(nk); }
    const ends = comp.filter((k) => adj.get(k)!.next.length === 1);
    if (ends.length) s0 = ends[0]!;
    const chain: THREE.Vector3[] = [];
    let cur: string | undefined = s0;
    let prev: string | undefined;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      chain.push(adj.get(cur)!.p);
      const nxt: string | undefined = adj.get(cur)!.next.find((k) => k !== prev && !seen.has(k));
      prev = cur;
      cur = nxt;
    }
    for (const k of comp) seen.add(k);
    chains.push(chain);
  }
  chains.sort((a, b) => b.length - a.length);
  return chains;
}
/** 截面闭合环：返回每个环的点数、质心、包围盒 */
function loops(n: number[], d: number) {
  return slice(n, d).filter((c) => c.length > 8).map((c) => {
    const ctr = new THREE.Vector3();
    c.forEach((p) => ctr.add(p));
    ctr.divideScalar(c.length);
    const box = new THREE.Box3().setFromPoints(c);
    return { n: c.length, c: arr(ctr), min: arr(box.min), max: arr(box.max) };
  });
}
/** 每顶点起伏高度：原位置相对 N 次拉普拉斯平滑面沿法向的高差（凸 > 0，凹 < 0） */
const reliefCache = new Map<number, Float32Array>();
function reliefH(iterations: number): Float32Array {
  const hit = reliefCache.get(iterations);
  if (hit) return hit;
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const nor = geom.getAttribute('normal') as THREE.BufferAttribute;
  const idx = geom.getIndex()!.array;
  const n = pos.count;
  const P = new Float32Array(pos.array as Float32Array);
  const deg = new Uint32Array(n);
  for (let i = 0; i < idx.length; i++) deg[idx[i]!]! += 2;
  const start = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) start[i + 1] = start[i]! + deg[i]!;
  const fill = start.slice(0, n);
  const adj = new Uint32Array(start[n]!);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i]!, b = idx[i + 1]!, c = idx[i + 2]!;
    adj[fill[a]!++] = b; adj[fill[a]!++] = c; adj[fill[b]!++] = a; adj[fill[b]!++] = c; adj[fill[c]!++] = a; adj[fill[c]!++] = b;
  }
  let S = P.slice();
  let T = new Float32Array(n * 3);
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < n; i++) {
      let sx = 0, sy = 0, sz = 0;
      for (let k = start[i]!; k < start[i + 1]!; k++) { const j = adj[k]! * 3; sx += S[j]!; sy += S[j + 1]!; sz += S[j + 2]!; }
      const m = start[i + 1]! - start[i]!;
      T[i * 3] = 0.5 * S[i * 3]! + (0.5 * sx) / m; T[i * 3 + 1] = 0.5 * S[i * 3 + 1]! + (0.5 * sy) / m; T[i * 3 + 2] = 0.5 * S[i * 3 + 2]! + (0.5 * sz) / m;
    }
    [S, T] = [T, S];
  }
  const h = new Float32Array(n);
  for (let i = 0; i < n; i++) h[i] = (P[i * 3]! - S[i * 3]!) * nor.getX(i) + (P[i * 3 + 1]! - S[i * 3 + 1]!) * nor.getY(i) + (P[i * 3 + 2]! - S[i * 3 + 2]!) * nor.getZ(i);
  reliefCache.set(iterations, h);
  return h;
}
/** 盒内起伏极值顶点：sign 1 取最凸，-1 取最凹；返回前 k 个（互相间隔 > gap） */
function extremes(box: { min: number[]; max: number[] }, iterations = 10, sign = 1, k = 3, gap = 0.02) {
  const h = reliefH(iterations);
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const cand: { i: number; h: number; p: number[] }[] = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (x < box.min[0]! || x > box.max[0]! || y < box.min[1]! || y > box.max[1]! || z < box.min[2]! || z > box.max[2]!) continue;
    cand.push({ i, h: h[i]! * sign, p: [x, y, z] });
  }
  cand.sort((a, b) => b.h - a.h);
  const out: string[] = [];
  const kept: number[][] = [];
  for (const c of cand) {
    if (kept.some((q) => Math.hypot(q[0]! - c.p[0]!, q[1]! - c.p[1]!, q[2]! - c.p[2]!) < gap)) continue;
    kept.push(c.p);
    out.push(`(${c.p.map((v) => v.toFixed(3)).join(',')}) h=${(c.h * sign * 1000).toFixed(2)}mm`);
    if (kept.length >= k) break;
  }
  return out.join('  ');
}
const arcLen = (pts: number[][]) => { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i]![0]! - pts[i - 1]![0]!, pts[i]![1]! - pts[i - 1]![1]!, pts[i]![2]! - pts[i - 1]![2]!); return s; };

const expr = process.argv.slice(2).join(' ');
const fn = new Function('ray', 'front', 'back', 'side', 'near', 'section', 'sectionRange', 'profile', 'rowProfile', 'body', 'slice', 'arcLen', 'arr', 'THREE', 'loops', 'extremes', `return (${expr});`);
const result = fn(ray, front, back, side, near, section, sectionRange, profile, rowProfile, body, slice, arcLen, arr, THREE, loops, extremes);
console.log(typeof result === 'string' ? result : JSON.stringify(result));
