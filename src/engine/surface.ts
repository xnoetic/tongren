import * as THREE from 'three';

const CELL = 0.045;
/** 贴面折线的取样间距 */
const STEP = 0.02;

export interface SurfacePath {
  points: THREE.Vector3[];
  normals: THREE.Vector3[];
  /** 起点到每一点的弧长 */
  lengths: number[];
}

/**
 * 体表最近点查询。图例里的路径只写了几个节点，节点之间要沿皮肤走，
 * 不能悬在指缝上，也不能从胸廓里穿过去。
 */
export class SurfaceIndex {
  /** 顶点的世界坐标，编号与网格一致 */
  public readonly positions: Float32Array;
  private readonly normals: Float32Array;
  private readonly min = new THREE.Vector3();
  private readonly size: [number, number, number];
  private readonly starts: Uint32Array;
  private readonly items: Uint32Array;

  constructor(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4) {
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const count = position.count;
    this.positions = new Float32Array(count * 3);
    this.normals = new Float32Array(count * 3);
    const box = new THREE.Box3();
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(position, i).applyMatrix4(matrix).toArray(this.positions, i * 3);
      box.expandByPoint(v);
      v.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize().toArray(this.normals, i * 3);
    }
    this.min.copy(box.min);
    const extent = box.getSize(new THREE.Vector3());
    this.size = [Math.floor(extent.x / CELL) + 1, Math.floor(extent.y / CELL) + 1, Math.floor(extent.z / CELL) + 1];

    // 计数排序：每格的顶点编号连续存放
    const cells = new Uint32Array(count);
    this.starts = new Uint32Array(this.size[0] * this.size[1] * this.size[2] + 1);
    for (let i = 0; i < count; i++) {
      const p = i * 3;
      const cell = this.cellIndex(
        this.axisCell(this.positions[p]!, 0),
        this.axisCell(this.positions[p + 1]!, 1),
        this.axisCell(this.positions[p + 2]!, 2),
      );
      cells[i] = cell;
      this.starts[cell + 1]!++;
    }
    for (let c = 1; c < this.starts.length; c++) this.starts[c]! += this.starts[c - 1]!;
    const cursor = this.starts.slice();
    this.items = new Uint32Array(count);
    for (let i = 0; i < count; i++) this.items[cursor[cells[i]!]!++] = i;
  }

  private axisCell(value: number, axis: 0 | 1 | 2): number {
    const cell = Math.floor((value - this.min.getComponent(axis)) / CELL);
    return Math.max(0, Math.min(this.size[axis] - 1, cell));
  }

  private cellIndex(x: number, y: number, z: number): number {
    return (y * this.size[2] + z) * this.size[0] + x;
  }

  /** 离 p 最近的顶点；朝向与 facing 相反的面按更远计，躯干前后两面才不会取错 */
  private nearest(p: THREE.Vector3, facing: THREE.Vector3): number {
    const { positions, normals, size, starts, items } = this;
    const cx = this.axisCell(p.x, 0);
    const cy = this.axisCell(p.y, 1);
    const cz = this.axisCell(p.z, 2);
    const rings = Math.max(...size);
    let best = 0;
    let bestCost = Infinity;
    for (let ring = 0; ring < rings; ring++) {
      // 再往外一圈至少隔着 (ring - 1) 格，已有更近的就不必找了
      if (bestCost < Math.max(0, ring - 1) * CELL) break;
      for (let y = Math.max(0, cy - ring); y <= Math.min(size[1] - 1, cy + ring); y++) {
        for (let z = Math.max(0, cz - ring); z <= Math.min(size[2] - 1, cz + ring); z++) {
          const shell = Math.abs(y - cy) === ring || Math.abs(z - cz) === ring;
          const stride = shell || ring === 0 ? 1 : ring * 2;
          for (let x = cx - ring; x <= cx + ring; x += stride) {
            if (x < 0 || x >= size[0]) continue;
            const cell = this.cellIndex(x, y, z);
            for (let k = starts[cell]!; k < starts[cell + 1]!; k++) {
              const i = items[k]! * 3;
              const distance = Math.hypot(positions[i]! - p.x, positions[i + 1]! - p.y, positions[i + 2]! - p.z);
              if (distance >= bestCost) continue;
              const along = normals[i]! * facing.x + normals[i + 1]! * facing.y + normals[i + 2]! * facing.z;
              const cost = distance * (1 + 0.9 * (1 - along));
              if (cost < bestCost) {
                bestCost = cost;
                best = i;
              }
            }
          }
        }
      }
    }
    return best;
  }

  /** 离这一点最近的顶点编号，不论朝向 */
  public vertexAt(x: number, y: number, z: number): number {
    return this.nearest(new THREE.Vector3(x, y, z), new THREE.Vector3()) / 3;
  }

  /** p 在皮下多深，体外为负；normal 带回最近一处体表的外法向 */
  public depth(p: THREE.Vector3, normal: THREE.Vector3): number {
    const seed = this.nearest(p, normal.set(0, 0, 0));
    const dx = p.x - this.positions[seed]!;
    const dy = p.y - this.positions[seed + 1]!;
    const dz = p.z - this.positions[seed + 2]!;
    normal.fromArray(this.normals, seed);
    const along = dx * normal.x + dy * normal.y + dz * normal.z;
    // 深处离最近顶点的直线距离更准；贴近皮肤时顶点有疏密，用切平面的高度
    const away = Math.hypot(dx, dy, dz);
    return away > 0.06 ? -Math.sign(along) * away : -along;
  }

  /** 把 p 移到体表上，normal 传入期望朝向、带回该处的外法向 */
  public snap(p: THREE.Vector3, normal: THREE.Vector3) {
    let away = Infinity;
    // 踝前、腋窝这类凹处，沿切平面落下去的点可能还悬着，从落点再找
    for (let attempt = 0; attempt < 3 && away > 0.04; attempt++) {
      const seed = this.nearest(p, normal);
      const x = this.positions[seed]!;
      const y = this.positions[seed + 1]!;
      const z = this.positions[seed + 2]!;
      normal.fromArray(this.normals, seed);
      p.addScaledVector(normal, -((p.x - x) * normal.x + (p.y - y) * normal.y + (p.z - z) * normal.z));
      away = Math.hypot(p.x - x, p.y - y, p.z - z);
    }
    this.settle(p, normal, Math.max(0.02, Math.min(0.09, away * 2.2)));
  }

  /** 用 reach 内各顶点的切平面加权拟合出光滑的局部体表。大腿等平缓处网格稀，reach 要跟着顶点间距放宽 */
  private settle(p: THREE.Vector3, normal: THREE.Vector3, reach: number) {
    const { positions, normals, starts, items } = this;
    const { x: sx, y: sy, z: sz } = normal;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let height = 0;
    let total = 0;
    const x1 = this.axisCell(p.x + reach, 0);
    const y1 = this.axisCell(p.y + reach, 1);
    const z1 = this.axisCell(p.z + reach, 2);
    for (let y = this.axisCell(p.y - reach, 1); y <= y1; y++) {
      for (let z = this.axisCell(p.z - reach, 2); z <= z1; z++) {
        for (let x = this.axisCell(p.x - reach, 0); x <= x1; x++) {
          const cell = this.cellIndex(x, y, z);
          for (let k = starts[cell]!; k < starts[cell + 1]!; k++) {
            const i = items[k]! * 3;
            const dx = p.x - positions[i]!;
            const dy = p.y - positions[i + 1]!;
            const dz = p.z - positions[i + 2]!;
            const near = 1 - (dx * dx + dy * dy + dz * dz) / (reach * reach);
            if (near <= 0) continue;
            const ix = normals[i]!;
            const iy = normals[i + 1]!;
            const iz = normals[i + 2]!;
            if (ix * sx + iy * sy + iz * sz < 0.2) continue;
            const w = near * near;
            nx += ix * w;
            ny += iy * w;
            nz += iz * w;
            height += (dx * ix + dy * iy + dz * iz) * w;
            total += w;
          }
        }
      }
    }
    if (total <= 0) return;
    normal.set(nx, ny, nz).normalize();
    p.addScaledVector(normal, -height / total);
  }

  /**
   * 依次经过各节点、一路贴着皮肤的折线。
   * rounded 为真时转折处走圆角（宽带用，免得内侧叠起来），否则准确穿过每个节点。
   */
  public trace(nodes: readonly THREE.Vector3[], normals: readonly THREE.Vector3[], rounded = false): SurfacePath {
    const points: THREE.Vector3[] = [];
    const facing: THREE.Vector3[] = [];
    for (let i = 0; i + 1 < nodes.length; i++) {
      const leg = this.leg(nodes[i]!, nodes[i + 1]!, normals[i]!, normals[i + 1]!);
      // 后一段的起点就是前一段的终点
      points.push(...leg.points.slice(i === 0 ? 0 : 1));
      facing.push(...leg.normals.slice(i === 0 ? 0 : 1));
    }
    if (rounded) this.relax(points, facing, 10);
    return { points, normals: facing, lengths: cumulative(points) };
  }

  private leg(a: THREE.Vector3, b: THREE.Vector3, na: THREE.Vector3, nb: THREE.Vector3) {
    const chord = b.clone().sub(a);
    const span = chord.lengthSq();
    // 先疏后密：长路径取点太密时，折角要抹很多遍才传得开
    const count = Math.max(1, Math.min(24, Math.ceil(Math.sqrt(span) / 0.05)));
    const opposed = Math.max(0, -na.dot(nb));
    const points: THREE.Vector3[] = [];
    const facing: THREE.Vector3[] = [];
    let reached = -1;
    for (let k = 0; k <= count; k++) {
      const t = k / count;
      const p = a.clone().addScaledVector(chord, t);
      const n = na.clone().lerp(nb, t);
      // 从身前绕到身后：中途没有现成的朝向，取靠外侧的一面
      if (opposed > 0.2) n.x += Math.sign(p.x || 1) * opposed * Math.sin(Math.PI * t);
      if (n.lengthSq() < 1e-6) n.set(Math.sign(p.x || 1), 0, 0);
      n.normalize();
      this.snap(p, n);
      // 只留一直朝终点前进的点，贴面时往回落的会折成来回线
      const progress = span > 0 ? p.clone().sub(a).dot(chord) / span : 0;
      const last = k === count;
      if (!last && k > 0 && (progress <= reached + 0.2 / count || progress >= 1)) continue;
      reached = progress;
      points.push(p);
      facing.push(n);
    }
    let path = { points, normals: facing };
    for (const [spacing, rounds] of [[0.05, 10], [STEP, 6], [STEP, 2]] as const) {
      this.relax(path.points, path.normals, rounds);
      path = resample(path.points, path.normals, spacing);
    }
    this.relax(path.points, path.normals, 1);
    return path;
  }

  /** 反复取相邻两点的中点再贴回体表：抹平折角，绕弯的一段收向最短。首尾不动 */
  private relax(points: THREE.Vector3[], normals: THREE.Vector3[], rounds: number) {
    for (let round = 0; round < rounds; round++) {
      for (let i = 1; i + 1 < points.length; i++) {
        const p = points[i]!;
        p.addScaledVector(points[i - 1]!, 0.5).addScaledVector(points[i + 1]!, 0.5).multiplyScalar(0.5);
        this.snap(p, normals[i]!);
      }
    }
  }
}

function cumulative(points: readonly THREE.Vector3[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1]! + points[i]!.distanceTo(points[i - 1]!));
  return out;
}

function resample(points: readonly THREE.Vector3[], normals: readonly THREE.Vector3[], spacing: number) {
  const lengths = cumulative(points);
  const total = lengths[lengths.length - 1]!;
  const count = Math.max(1, Math.ceil(total / spacing));
  const out = { points: [] as THREE.Vector3[], normals: [] as THREE.Vector3[] };
  let i = 0;
  for (let k = 0; k <= count; k++) {
    const s = (k / count) * total;
    while (i + 2 < points.length && lengths[i + 1]! < s) i++;
    const span = lengths[i + 1]! - lengths[i]! || 1;
    const t = Math.min(1, (s - lengths[i]!) / span);
    out.points.push(points[i]!.clone().lerp(points[i + 1]!, t));
    out.normals.push(normals[i]!.clone().lerp(normals[i + 1]!, t).normalize());
  }
  return out;
}
