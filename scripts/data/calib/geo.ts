// 标定用几何工具：在人体网格上按解剖标志与骨度分寸求体表点（左侧 = +x）
import * as THREE from 'three';
import { loadBodyMesh, type BodyMesh } from '../body-mesh.ts';

export type V = [number, number, number];

const glb = new URL('../../../assets/models/body.glb', import.meta.url).pathname;
export const body: BodyMesh = await loadBodyMesh(glb);
const { bvh } = body;

const tmpRay = new THREE.Ray();
export const vec = (p: V) => new THREE.Vector3(p[0], p[1], p[2]);
export const arr = (v: THREE.Vector3): V => [v.x, v.y, v.z];
export const lerp = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const add = (a: V, b: V, s = 1): V => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const dist = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** 射线首个命中（双面） */
export function hit(o: V, d: V): V | null {
  tmpRay.origin.set(...o);
  tmpRay.direction.set(...d).normalize();
  const h = bvh.raycastFirst(tmpRay, THREE.DoubleSide);
  return h ? arr(h.point) : null;
}

function must(p: V | null, what: string): V {
  if (!p) throw new Error(`no surface hit: ${what}`);
  return p;
}

/** 正面 / 背面 / 左外侧 体表点 */
export const F = (x: number, y: number, from = 5) => must(hit([x, y, from], [0, 0, -1]), `F(${x},${y})`);
export const B = (x: number, y: number, from = -5) => must(hit([x, y, from], [0, 0, 1]), `B(${x},${y})`);
export const L = (y: number, z: number, from = 1.2) => must(hit([from, y, z], [-1, 0, 0]), `L(${y},${z})`);
/** 从体内中心朝目标方向射出，取首个（离开体表的）命中，避开耳廓、手臂等外部遮挡 */
export const S = (center: V, toward: V) =>
  must(hit(center, [toward[0] - center[0], toward[1] - center[1], toward[2] - center[2]]), `S(${center} → ${toward})`);
export const near = (p: V): V => arr(bvh.closestPointToPoint(vec(p))!.point);

/** 体表点处的外法向（最近三角面顶点法向的平均） */
export function normalAt(p: V): V {
  const h = bvh.closestPointToPoint(vec(p))!;
  const n = new THREE.Vector3();
  for (let k = 0; k < 3; k++) {
    const i = body.indArr[h.faceIndex! * 3 + k]! * 3;
    n.x += body.transformedNorm[i]!;
    n.y += body.transformedNorm[i + 1]!;
    n.z += body.transformedNorm[i + 2]!;
  }
  return arr(n.normalize());
}

const SPHERE: V[] = Array.from({ length: 64 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 64;
  const r = Math.sqrt(1 - y * y);
  return [Math.cos(i * 2.399963) * r, y, Math.sin(i * 2.399963) * r];
});
/** p 是否落在网格的内表面（口腔、鼻腔、眼窝内壁）：朝外法向半球打射线，全部在近处撞上体表即是。腋窝等褶皱仍有出口，不算 */
export function isInside(p: V, reach = 0.35): boolean {
  const n = normalAt(p);
  const o = add(p, n, 0.004);
  return SPHERE.every((d) => {
    if (d[0] * n[0] + d[1] * n[1] + d[2] * n[2] < 0.15) return true;
    const h = hit(o, d);
    return !!h && dist(h, o) < reach;
  });
}

/** 头部中心与球坐标方向：az 0 = 前(+z)，90 = 左(+x)；el 0 = 水平，90 = 正上 */
export const HEAD_C: V = [0, 2.52, 0.03];
export function dirAE(azDeg: number, elDeg: number): V {
  const a = (azDeg * Math.PI) / 180;
  const e = (elDeg * Math.PI) / 180;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)];
}

/**
 * 头面体表弧线：在过 center 的平面内按角度扫描体表，返回按弧长参数化的折线。
 * plane 由两个单位方向 u（角度 0）与 v（角度 90°）张成。
 */
export class Arc {
  readonly pts: V[] = [];
  readonly s: number[] = [];
  constructor(center: V, u: V, v: V, a0: number, a1: number, step = 0.25) {
    for (let a = a0; a <= a1 + 1e-9; a += step) {
      const r = (a * Math.PI) / 180;
      const d: V = [u[0] * Math.cos(r) + v[0] * Math.sin(r), u[1] * Math.cos(r) + v[1] * Math.sin(r), u[2] * Math.cos(r) + v[2] * Math.sin(r)];
      const p = hit(center, d);
      if (!p) continue;
      this.s.push(this.pts.length ? this.s[this.s.length - 1]! + dist(p, this.pts[this.pts.length - 1]!) : 0);
      this.pts.push(p);
    }
  }
  /** 按弧长取点 */
  at(s: number): V {
    let k = this.s.findIndex((v) => v >= s);
    if (k < 0) k = this.s.length - 1;
    if (k < 1) k = 1;
    const s0 = this.s[k - 1]!;
    const s1 = this.s[k]!;
    return lerp(this.pts[k - 1]!, this.pts[k]!, s1 > s0 ? (s - s0) / (s1 - s0) : 0);
  }
  /** 离给定点最近的弧长参数 */
  sOf(p: V): number {
    let best = 0;
    let bd = Infinity;
    this.pts.forEach((q, i) => {
      const d = dist(p, q);
      if (d < bd) {
        bd = d;
        best = this.s[i]!;
      }
    });
    return best;
  }
  /** 满足 y 条件的首个点的弧长 */
  sAtY(y: number, from = 0, descending = false): number {
    for (let i = 1; i < this.pts.length; i++) {
      if (this.s[i]! < from) continue;
      const a = this.pts[i - 1]![1];
      const b = this.pts[i]![1];
      if (descending ? a >= y && b < y : a <= y && b > y) {
        const t = (y - a) / (b - a);
        return this.s[i - 1]! + t * (this.s[i]! - this.s[i - 1]!);
      }
    }
    throw new Error(`arc never reaches y=${y}`);
  }
}

/**
 * 肢体节段：近端参照 a → 远端参照 b（均在肢体轴线上）。u0/u1 为两端的「前」参照方向（允许沿轴扭转，
 * 如前臂掌面从肘到腕约旋 90°）；vHint 指定 deg = +90° 一侧（上臂/腿为外侧，前臂为桡侧）。
 * at(t, deg)：轴向 t∈[0,1]（可越界），绕轴角度 deg（0 = u，+90 = v，180 = 后/背）向外射线求体表点。
 */
export class Segment {
  readonly a: V;
  readonly b: V;
  readonly axis: THREE.Vector3;
  private readonly u0: THREE.Vector3;
  private readonly twist: number;
  private readonly flip: number;
  constructor(a: V, b: V, u0: V, u1: V = u0, vHint?: V) {
    this.a = a;
    this.b = b;
    this.axis = vec(b).sub(vec(a)).normalize();
    const perp = (u: V) => vec(u).addScaledVector(this.axis, -vec(u).dot(this.axis)).normalize();
    this.u0 = perp(u0);
    const p1 = perp(u1);
    const c = new THREE.Vector3().crossVectors(this.u0, p1);
    this.twist = Math.atan2(c.dot(this.axis), this.u0.dot(p1));
    const v0 = new THREE.Vector3().crossVectors(this.u0, this.axis);
    this.flip = vHint && v0.dot(vec(vHint)) < 0 ? -1 : 1;
  }
  get length() {
    return dist(this.a, this.b);
  }
  center(t: number): V {
    return lerp(this.a, this.b, t);
  }
  frame(t: number) {
    const u = this.u0.clone().applyAxisAngle(this.axis, this.twist * t);
    const v = new THREE.Vector3().crossVectors(u, this.axis).multiplyScalar(this.flip);
    return { u, v };
  }
  dir(t: number, deg: number): V {
    const { u, v } = this.frame(t);
    const r = (deg * Math.PI) / 180;
    return arr(u.multiplyScalar(Math.cos(r)).addScaledVector(v, Math.sin(r)));
  }
  at(t: number, deg: number): V {
    return must(hit(this.center(t), this.dir(t, deg)), `Segment.at(${t},${deg})`);
  }
  /** 体表点高度恰为 y 的 at(t, deg)：射线随轴线倾斜，体表点会比轴心略高或略低，这里迭代修正 */
  atY(y: number, deg: number): V {
    const dy = this.b[1] - this.a[1];
    let t = (y - this.a[1]) / dy;
    let p = this.at(t, deg);
    for (let i = 0; i < 12 && Math.abs(p[1] - y) > 1e-5; i++) {
      t += (y - p[1]) / dy;
      p = this.at(t, deg);
    }
    return p;
  }
  /** 体表两点 p、q 连线上轴向参数为 t 的体表点：取弦上该处，再自轴心朝它射出（前臂旋转时比按角度插值更贴近皮面直线） */
  onLine(p: V, q: V, t: number): V {
    const tp = this.tOf(p);
    const c = lerp(p, q, (t - tp) / (this.tOf(q) - tp));
    const o = this.center(t);
    return must(hit(o, [c[0] - o[0], c[1] - o[1], c[2] - o[2]]), `Segment.onLine(${t})`);
  }
  /** 体表点 p 在本节段上的轴向参数 */
  tOf(p: V): number {
    return vec(p).sub(vec(this.a)).dot(this.axis) / this.length;
  }
}

/** 躯干/颈部水平射线：自 (0, y, cz) 沿方位角 az（0 = 前 +z，90 = 左 +x，180 = 后）射出 */
export function T(y: number, az: number, cz = -0.05): V {
  const r = (az * Math.PI) / 180;
  return must(hit([0, y, cz], [Math.sin(r), 0, Math.cos(r)]), `T(${y},${az})`);
}

/**
 * 头皮坐标：正中矢状弧（自头心向前下 -30° 扫到后下 248°）按弧长 s 取点；
 * lateral(s, d) 自正中点沿垂直于正中线的大圆向左量体表弧长 d。
 */
export class Scalp {
  readonly c: V;
  readonly mid: Arc;
  constructor(c: V = [0, 2.55, 0]) {
    this.c = c;
    this.mid = new Arc(c, [0, 0, 1], [0, 1, 0], -30, 248, 0.2);
  }
  at(s: number): V {
    return this.mid.at(s);
  }
  /** 前额自下而上首次到达 y 的弧长 */
  front(y: number): number {
    return this.mid.sAtY(y);
  }
  /** 头顶之后自上而下首次到达 y 的弧长 */
  back(y: number): number {
    const top = this.mid.pts.reduce((best, p, i) => (p[1] > this.mid.pts[best]![1] ? i : best), 0);
    return this.mid.sAtY(y, this.mid.s[top]!, true);
  }
  lateral(s: number, d: number): V {
    if (d <= 0) return this.at(s);
    const p = this.at(s);
    const t = vec(this.at(s + 0.01)).sub(vec(this.at(s - 0.01))).normalize();
    const D = vec(p).sub(vec(this.c)).normalize();
    const L = new THREE.Vector3().crossVectors(t, D).normalize();
    if (L.x < 0) L.negate();
    return new Arc(this.c, arr(D), arr(L), 0, 100, 0.2).at(d);
  }
}

/** 水平截面闭合环的质心（用于求肢体轴心） */
export function sectionCentroid(y: number, keep: (x: number, z: number) => boolean): V {
  const pos = body.geom.getAttribute('position') as THREE.BufferAttribute;
  const idx = body.geom.getIndex()!;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  let sx = 0;
  let sz = 0;
  let n = 0;
  for (let i = 0; i < idx.count; i += 3) {
    for (let k = 0; k < 3; k++) {
      a.fromBufferAttribute(pos, idx.getX(i + k));
      b.fromBufferAttribute(pos, idx.getX(i + ((k + 1) % 3)));
      if ((a.y - y) * (b.y - y) < 0) {
        const t = (y - a.y) / (b.y - a.y);
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        if (keep(x, z)) {
          sx += x;
          sz += z;
          n++;
        }
      }
    }
  }
  if (!n) throw new Error(`empty section at y=${y}`);
  return [sx / n, y, sz / n];
}
