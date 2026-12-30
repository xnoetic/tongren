// scripts/model/bake_detail.ts
// 人体顶点细节烘焙：给 assets/models/body.glb 增加自定义属性 _DETAIL（UNSIGNED_BYTE normalized VEC4）
//   x 曲率：0.5 为平，偏大为凸（骨节、肌腹、指节），偏小为凹（肌间沟、眼睑沟、指缝）
//   y 厚度：向体内看出去的平均厚度，越小越薄（耳廓、鼻翼、指端），供皮肤透光
//   z 血色：0–0.6 为面颊、肘膝、指节、掌跖等处的潮红，0.8 以上为唇红与乳晕
//   w 毛发：发际以内与眉（起于攒竹、止于丝竹空）
// 顶点位置、三角形与 COLOR_0（AO）原样保留，法线重新编码后个别分量差一个量化级；只追加一个属性，旧版脚本读新模型时会忽略它。
// 运行命令：node scripts/model/bake_detail.ts [input.glb] [output.glb]

import fs from 'node:fs';
import * as THREE from 'three';
import { Accessor, NodeIO } from '@gltf-transform/core';
import { KHRMeshQuantization, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { body, dist, F, HEAD_C, hit, type V } from '../data/calib/geo.ts';
import { FINGER_TIPS, FINGERS, LATERAL_MALLEOLUS, MEDIAL_MALLEOLUS, OLECRANON, PATELLA, THUMB, TOE_TIPS } from '../data/calib/landmarks.ts';

const input = process.argv[2] ?? 'assets/models/body.glb';
const output = process.argv[3] ?? 'assets/models/body.glb';

const { transformedPos: P, transformedNorm: N, indArr, bvh } = body;
const count = P.length / 3;
const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---------- 邻接表与平滑 ----------
const neighbors: Set<number>[] = Array.from({ length: count }, () => new Set<number>());
for (let i = 0; i < indArr.length; i += 3) {
  const a = indArr[i]!;
  const b = indArr[i + 1]!;
  const c = indArr[i + 2]!;
  neighbors[a]!.add(b).add(c);
  neighbors[b]!.add(a).add(c);
  neighbors[c]!.add(a).add(b);
}
function relax(field: Float32Array, passes: number): Float32Array {
  let cur = field;
  for (let k = 0; k < passes; k++) {
    const next = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      let sum = 0;
      for (const j of neighbors[i]!) sum += cur[j]!;
      next[i] = neighbors[i]!.size ? (cur[i]! + sum / neighbors[i]!.size) / 2 : cur[i]!;
    }
    cur = next;
  }
  return cur;
}

// ---------- 曲率：邻域顶点相对切平面的平均高度，小尺度取细节、大尺度取体块 ----------
const CELL = 0.05;
const grid = new Map<string, number[]>();
const key = (x: number, y: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)},${Math.floor(z / CELL)}`;
for (let i = 0; i < count; i++) {
  const k = key(P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!);
  const bucket = grid.get(k);
  if (bucket) bucket.push(i);
  else grid.set(k, [i]);
}
function convexity(radius: number): Float32Array {
  const out = new Float32Array(count);
  const reach = Math.ceil(radius / CELL);
  for (let i = 0; i < count; i++) {
    const px = P[i * 3]!;
    const py = P[i * 3 + 1]!;
    const pz = P[i * 3 + 2]!;
    const nx = N[i * 3]!;
    const ny = N[i * 3 + 1]!;
    const nz = N[i * 3 + 2]!;
    let sum = 0;
    let weight = 0;
    for (let a = -reach; a <= reach; a++) {
      for (let b = -reach; b <= reach; b++) {
        for (let c = -reach; c <= reach; c++) {
          const bucket = grid.get(key(px + a * CELL, py + b * CELL, pz + c * CELL));
          if (!bucket) continue;
          for (const j of bucket) {
            if (j === i) continue;
            const dx = P[j * 3]! - px;
            const dy = P[j * 3 + 1]! - py;
            const dz = P[j * 3 + 2]! - pz;
            const d = Math.hypot(dx, dy, dz);
            if (d > radius) continue;
            // 只看同一片皮面：指缝、腋窝对侧的顶点法向相背，不计
            if (N[j * 3]! * nx + N[j * 3 + 1]! * ny + N[j * 3 + 2]! * nz < 0.1) continue;
            const w = 1 - d / radius;
            sum += (-(dx * nx + dy * ny + dz * nz) / radius) * w;
            weight += w;
          }
        }
      }
    }
    out[i] = weight ? sum / weight : 0;
  }
  return out;
}
const fine = relax(convexity(0.022), 1);
const broad = relax(convexity(0.075), 2);
const curvature = new Float32Array(count);
for (let i = 0; i < count; i++) {
  curvature[i] = Math.min(1, Math.max(0, 0.46 + fine[i]! * 1.7 + broad[i]! * 1.3));
}

// ---------- 厚度：向内锥形射线的平均出射距离 ----------
const CONE: V[] = Array.from({ length: 24 }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / 24) * Math.sin((50 * Math.PI) / 180);
  const t = i * 2.399963;
  return [Math.cos(t) * r, Math.sin(t) * r, Math.sqrt(1 - r * r)];
});
const FULL = 0.34;
const ray = new THREE.Ray();
let thickness: Float32Array = new Float32Array(count);
{
  const n = new THREE.Vector3();
  const t = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    n.set(-N[i * 3]!, -N[i * 3 + 1]!, -N[i * 3 + 2]!);
    t.set(Math.abs(n.y) < 0.9 ? 0 : 1, Math.abs(n.y) < 0.9 ? 1 : 0, 0).cross(n).normalize();
    b.crossVectors(n, t);
    let sum = 0;
    for (const s of CONE) {
      ray.direction.set(t.x * s[0] + b.x * s[1] + n.x * s[2], t.y * s[0] + b.y * s[1] + n.y * s[2], t.z * s[0] + b.z * s[1] + n.z * s[2]);
      ray.origin.set(P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!).addScaledVector(ray.direction, 0.002);
      const h = bvh.raycastFirst(ray, THREE.DoubleSide);
      sum += h ? Math.min(FULL, h.distance) : FULL;
    }
    thickness[i] = sum / CONE.length / FULL;
  }
  thickness = relax(thickness, 2);
  // 口腔与眼窝是空腔，射线在内壁就停了：唇颊、眼睑按实处理，不让它们透光
  for (let i = 0; i < count; i++) {
    const y = P[i * 3 + 1]!;
    const z = P[i * 3 + 2]!;
    const mouth = smooth(0.12, 0.24, z) * smooth(2.08, 2.14, y) * (1 - smooth(2.31, 2.35, y));
    const orbit = smooth(0.2, 0.27, z) * smooth(2.41, 2.44, y) * (1 - smooth(2.52, 2.55, y));
    thickness[i] = Math.max(thickness[i]!, Math.max(mouth, orbit) * 0.8);
  }
}

// ---------- 血色与毛发 ----------
/** 正视投影里的唇红轮廓（左半，右半镜像）：上缘唇峰、口角、下缘 */
const LIPS: [number, number][] = [
  [0, 2.2745], [0.012, 2.2775], [0.022, 2.2795], [0.035, 2.277], [0.05, 2.2715], [0.065, 2.2645], [0.08, 2.256], [0.092, 2.248], [0.098, 2.2435],
  [0.09, 2.236], [0.08, 2.2285], [0.065, 2.219], [0.05, 2.214], [0.03, 2.2105], [0, 2.2105],
];
/** 眉：起于攒竹、止于丝竹空的弧，[x, y, 半宽] */
const BROW: [number, number, number][] = [
  [0.044, 2.5235, 0.0085], [0.062, 2.529, 0.0098], [0.085, 2.535, 0.0095], [0.11, 2.5385, 0.008], [0.135, 2.5355, 0.006], [0.152, 2.529, 0.0045], [0.166, 2.5205, 0.0028],
];
/** 发际线：以头部中心为原点的（方位角, 仰角），方位 0 为正前、90 为左耳、180 为正后 */
const HAIRLINE: [number, number][] = [
  [0, 36.4], [14, 37.2], [28, 38.2], [38, 37.6], [45.4, 34.7], [47, 27], [52, 17.6], [58.5, 7], [65, -3.4], [68, -12], [70.5, -20.5], [79.5, -20.5], [82, -8], [86, 2.5],
  [100, 3.5], [108, -8], [111, -24], [115, -34], [122, -42], [133, -49], [147, -52.8], [163, -54.4], [180, -55.4], [180, 90], [0, 90],
];

function polygonDistance(poly: readonly (readonly [number, number])[], x: number, y: number): number {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [x1, y1] = poly[i]!;
    const [x2, y2] = poly[j]!;
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const t = Math.min(1, Math.max(0, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - x1 - t * dx, y - y1 - t * dy));
  }
  return inside ? best : -best;
}
/** 左右唇半轮廓在中线相接，中线那条边不算边界 */
const LIP_LOOP: [number, number][] = [...LIPS, ...[...LIPS].slice(1, -1).reverse().map(([x, y]) => [-x, y] as [number, number])];

const nipple = F(0.4, 1.24);
/** 手背标志为自手背看的 [z, y]，足趾为自上看的 [x, z]，落到皮面上取三维点 */
const dorsum = ([z, y]: readonly [number, number]): V => hit([3, y, z], [-1, 0, 0])!;
const instep = ([x, z]: readonly [number, number]): V => hit([x, -2.3, z - 0.02], [0, -1, 0])!;
const blush: Array<{ at: V; r: number; k: number }> = [
  { at: F(0, 2.375), r: 0.055, k: 0.42 }, // 鼻头
  { at: F(0.135, 2.385), r: 0.085, k: 0.34 }, // 颧颊
  { at: F(0, 2.15), r: 0.06, k: 0.2 }, // 颏
  { at: OLECRANON, r: 0.1, k: 0.42 },
  { at: F((PATELLA.medial + PATELLA.lateral) / 2, (PATELLA.base + PATELLA.apex) / 2), r: 0.15, k: 0.36 },
  { at: MEDIAL_MALLEOLUS, r: 0.07, k: 0.24 },
  { at: LATERAL_MALLEOLUS, r: 0.07, k: 0.24 },
  { at: THUMB.ip, r: 0.05, k: 0.34 },
  ...FINGER_TIPS.map((at) => ({ at, r: 0.055, k: 0.5 })),
  ...TOE_TIPS.map((at) => ({ at: instep(at), r: 0.06, k: 0.46 })),
  ...Object.values(FINGERS).flatMap((f) => [f.mcp, f.pip, f.dip].map((at) => ({ at: dorsum(at), r: 0.036, k: 0.36 }))),
];
for (const b of blush) if (!b.at?.every(Number.isFinite)) throw new Error(`血色标志不在皮面上：${JSON.stringify(b)}`);

const flush = new Float32Array(count);
const hair = new Float32Array(count);
for (let i = 0; i < count; i++) {
  const x = Math.abs(P[i * 3]!);
  const y = P[i * 3 + 1]!;
  const z = P[i * 3 + 2]!;
  const nx = N[i * 3]! * Math.sign(P[i * 3]! || 1);
  const ny = N[i * 3 + 1]!;
  const nz = N[i * 3 + 2]!;
  const p: V = [x, y, z];

  let f = 0;
  for (const b of blush) f = Math.max(f, b.k * Math.exp(-((dist(p, b.at) / b.r) ** 2)));
  // 耳廓（离头侧面远、薄）、掌面与足底
  if (y > 2.3 && y < 2.53 && x > 0.245) f = Math.max(f, 0.4 * smooth(0.245, 0.28, x));
  if (x > 1.12 && y > -0.62 && y < 0.2) f = Math.max(f, 0.3 * smooth(0.1, 0.6, -nx * 0.6 - ny * 0.3 + nz * 0.2));
  if (y < -2.62) f = Math.max(f, 0.34 * smooth(0.35, 0.85, -ny));

  // 唇红与乳晕
  if (z > 0.28 && y > 2.18 && y < 2.3) f = Math.max(f, smooth(-0.0035, 0.0045, polygonDistance(LIP_LOOP, P[i * 3]!, y)));
  const areola = dist(p, nipple);
  if (areola < 0.08) f = Math.max(f, 0.9 * (1 - smooth(0.032, 0.05, areola)));
  flush[i] = f;

  let h = 0;
  if (y > 2.1) {
    const dx = x - HEAD_C[0];
    const dy = y - HEAD_C[1];
    const dz = z - HEAD_C[2];
    const az = (Math.atan2(dx, dz) * 180) / Math.PI;
    const el = (Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI;
    // 边线两侧渐变，向发内约 8°、向外约 4°：窄了会露出网格的锯齿。中线与头顶是多边形的人为边，往外推开
    const loop = HAIRLINE.map(([a, e]) => [a === 0 ? -30 : a === 180 ? 210 : a, e] as [number, number]);
    h = smooth(-4, 8, polygonDistance(loop, az, el));
    if (z > 0.2 && y < 2.56 && y > 2.5) {
      let brow = 0;
      for (let k = 1; k < BROW.length; k++) {
        const [x1, y1, w1] = BROW[k - 1]!;
        const [x2, y2, w2] = BROW[k]!;
        const ex = x2 - x1;
        const ey = y2 - y1;
        const t = Math.min(1, Math.max(0, ((x - x1) * ex + (y - y1) * ey) / (ex * ex + ey * ey)));
        const d = Math.hypot(x - x1 - t * ex, y - y1 - t * ey);
        const w = w1 + (w2 - w1) * t;
        brow = Math.max(brow, 1 - smooth(w * 0.35, w * 1.35, d));
      }
      h = Math.max(h, brow);
    }
  }
  hair[i] = h;
}
const flushSoft = relax(flush, 1);
const hairSoft = relax(hair, 1);

// ---------- 写回 ----------
const data = new Uint8Array(count * 4);
/** 量化到 5–6 位：顶点间插值已足够平滑，少几位可省下约三成体积 */
const byte = (v: number, bits: number) => {
  const top = 2 ** bits - 1;
  return Math.round((Math.round(Math.max(0, Math.min(1, v)) * top) / top) * 255);
};
for (let i = 0; i < count; i++) {
  data[i * 4] = byte(curvature[i]!, 6);
  data[i * 4 + 1] = byte(Math.sqrt(thickness[i]!), 6);
  data[i * 4 + 2] = byte(flushSoft[i]!, 5);
  data[i * 4 + 3] = byte(hairSoft[i]!, 5);
}

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions([KHRMeshQuantization, EXTMeshoptCompression])
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(input);
const prim = doc.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
if (prim.getAttribute('POSITION')!.getCount() !== count) throw new Error('输入模型与标定用的 assets/models/body.glb 顶点数不一致');
const accessor = prim.getAttribute('_DETAIL') ?? doc.createAccessor('_DETAIL').setBuffer(doc.getRoot().listBuffers()[0]!);
accessor.setType(Accessor.Type.VEC4!).setArray(data).setNormalized(true);
prim.setAttribute('_DETAIL', accessor);
doc
  .createExtension(EXTMeshoptCompression)
  .setRequired(true)
  .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
const before = fs.statSync(input).size;
const out = await io.writeBinary(doc);
fs.writeFileSync(output, out);

const stat = (a: ArrayLike<number>) => {
  const s = Array.from(a).sort((p, q) => p - q);
  return [0, 0.05, 0.5, 0.95, 1].map((q) => s[Math.min(s.length - 1, Math.floor(q * s.length))]!.toFixed(2)).join(' / ');
};
console.log(`[detail] ${count} 顶点；曲率 ${stat(curvature)}；厚度 ${stat(thickness)}；血色>0.8 ${flushSoft.filter((v) => v > 0.8).length}；毛发>0.5 ${hairSoft.filter((v) => v > 0.5).length}`);
console.log(`[detail] ${output}：${before} → ${out.byteLength} 字节`);
