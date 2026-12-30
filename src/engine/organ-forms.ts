import type { TcmAtlasData, Vec3 } from '../types.ts';

/**
 * 脏腑的外形。每个脏腑由几块简单形体平滑拼成，位置与大小取自图谱里标定过的 lobes，
 * 这里只补上辨认得出是哪个脏腑的特征：肺裂与心切迹、胃的弯、结肠袋、小肠的盘曲。
 * 都是学习示意，不是解剖模型。
 */

export type OrganLobe = TcmAtlasData['organs'][string]['lobes'][number];
type Field = (x: number, y: number, z: number) => number;

/** 一块形体：到表面的有向距离（里面为负）与它占的范围 */
interface Solid {
  field: Field;
  min: Vec3;
  max: Vec3;
}

/**
 * - solid：实体
 * - shell：包在外面的膜，只看得清边缘
 * - mist：有名无形或位置笼统的部位（三焦、胞宫、胸中……），画成一团雾
 */
export type OrganKind = 'solid' | 'shell' | 'mist';

export interface OrganForm extends Solid {
  kind: OrganKind;
  /** 取样格子的边长 */
  cell: number;
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const bump = (d: number, width: number) => Math.exp(-(d * d) / (width * width));

// ---- 基本形体 ----

function ellipsoid(c: Vec3, r: Vec3): Solid {
  const inner = -Math.min(...r);
  return {
    field: (x, y, z) => {
      const [dx, dy, dz] = [(x - c[0]) / r[0], (y - c[1]) / r[1], (z - c[2]) / r[2]];
      const slope = Math.hypot(dx / r[0], dy / r[1], dz / r[2]);
      const k = Math.hypot(dx, dy, dz);
      return slope < 1e-6 ? inner : (k * (k - 1)) / slope;
    },
    min: [c[0] - r[0], c[1] - r[1], c[2] - r[2]],
    max: [c[0] + r[0], c[1] + r[1], c[2] + r[2]],
  };
}

const ball = (c: Vec3, r: number) => ellipsoid(c, [r, r, r]);

/** 过各控制点的平滑曲线，按 step 取样；每个点带三维位置与管半径 */
function sampleCurve(nodes: ReadonlyArray<readonly [at: Vec3, radius: number]>, step: number): number[][] {
  const at = (i: number) => nodes[Math.min(nodes.length - 1, Math.max(0, i))]!;
  const out: number[][] = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const n = Math.max(2, Math.ceil(Math.hypot(...b[0].map((v, k) => v - c[0][k]!)) / step));
    for (let j = 0; j < n + (i === nodes.length - 2 ? 1 : 0); j++) {
      const t = j / n;
      const blend = (p: number, q: number, r: number, s: number) =>
        0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - s) * t * t + (3 * q - p - 3 * r + s) * t * t * t);
      out.push([...[0, 1, 2].map((k) => blend(a[0][k]!, b[0][k]!, c[0][k]!, d[0][k]!)), b[1] + (c[1] - b[1]) * t]);
    }
  }
  return out;
}

/** 管子周围这么远以外不再细算距离 */
const TUBE_REACH = 0.1;

/** 粗细随走向变化的管子。modulate 按弧长改粗细，用来做结肠袋与气管环 */
function tube(nodes: ReadonlyArray<readonly [at: Vec3, radius: number]>, modulate: (s: number) => number = () => 1): Solid {
  const curve = sampleCurve(nodes, 0.016);
  const segments: number[][] = [];
  let s = 0;
  const widest = Math.max(...curve.map((p) => p[3]!)) * 1.25;
  const cells = new Map<string, number[]>();
  const cellOf = (v: number) => Math.floor(v / TUBE_REACH);
  for (let i = 0; i < curve.length - 1; i++) {
    const [ax, ay, az, ar] = curve[i]! as [number, number, number, number];
    const [bx, by, bz, br] = curve[i + 1]! as [number, number, number, number];
    const [dx, dy, dz] = [bx - ax, by - ay, bz - az];
    const length = Math.hypot(dx, dy, dz);
    segments.push([ax, ay, az, dx, dy, dz, Math.max(1e-9, length * length), ar, br - ar, s, length]);
    s += length;
    const key = `${cellOf(ax + dx / 2)},${cellOf(ay + dy / 2)},${cellOf(az + dz / 2)}`;
    cells.set(key, [...(cells.get(key) ?? []), i]);
  }
  /** 邻近格子里的管段：盘绕的小肠有几百段，逐段比太慢 */
  const nearby = new Map<number, readonly number[]>();
  const segmentsAround = (x: number, y: number, z: number): readonly number[] => {
    const [ix, iy, iz] = [cellOf(x), cellOf(y), cellOf(z)];
    const key = (ix + 128) * 65536 + (iy + 128) * 256 + iz + 128;
    let found = nearby.get(key);
    if (!found) {
      const list: number[] = [];
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) list.push(...(cells.get(`${ix + i},${iy + j},${iz + k}`) ?? []));
      nearby.set(key, (found = list));
    }
    return found;
  };
  const reach = TUBE_REACH - 0.01;
  return {
    field: (x, y, z) => {
      let best = reach;
      for (const i of segmentsAround(x, y, z)) {
        const g = segments[i]!;
        const [px, py, pz] = [x - g[0]!, y - g[1]!, z - g[2]!];
        const t = Math.min(1, Math.max(0, (px * g[3]! + py * g[4]! + pz * g[5]!) / g[6]!));
        const d = Math.hypot(px - g[3]! * t, py - g[4]! * t, pz - g[5]! * t) - (g[7]! + g[8]! * t) * modulate(g[9]! + g[10]! * t);
        if (d < best) best = d;
      }
      return best;
    },
    min: [0, 1, 2].map((k) => Math.min(...curve.map((p) => p[k]!)) - widest) as Vec3,
    max: [0, 1, 2].map((k) => Math.max(...curve.map((p) => p[k]!)) + widest) as Vec3,
  };
}

// ---- 拼接 ----

/** 平滑并集，k 为接缝处过渡的宽度，0 为硬接 */
function join(k: number, ...parts: Solid[]): Solid {
  return {
    field: (x, y, z) => {
      let d = Infinity;
      for (const part of parts) {
        const e = part.field(x, y, z);
        const h = k > 0 ? Math.max(0, k - Math.abs(d - e)) / k : 0;
        d = Math.min(d, e) - h * h * k * 0.25;
      }
      return d;
    },
    min: [0, 1, 2].map((i) => Math.min(...parts.map((p) => p.min[i]!))) as Vec3,
    max: [0, 1, 2].map((i) => Math.max(...parts.map((p) => p.max[i]!))) as Vec3,
  };
}

/** 从 a 里挖去 b，挖口修圆 */
function carve(a: Solid, b: { field: Field }, k: number): Solid {
  return {
    ...a,
    field: (x, y, z) => {
      const d = a.field(x, y, z);
      const e = -b.field(x, y, z);
      const h = Math.max(0, k - Math.abs(d - e)) / k;
      return Math.max(d, e) + h * h * k * 0.25;
    },
  };
}

/** 在表面压出沟：depth 给出每处往里压多少 */
const groove = (a: Solid, depth: Field): Solid => ({ ...a, field: (x, y, z) => a.field(x, y, z) + depth(x, y, z) });

/** 绕 c 在前后方向的平面里转动（x 轴为轴），正角度让上端向后倒 */
function tilt(a: Solid, c: Vec3, angle: number): Solid {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const reach = Math.max(...[0, 1, 2].flatMap((i) => [Math.abs(a.min[i]! - c[i]!), Math.abs(a.max[i]! - c[i]!)]));
  return {
    field: (x, y, z) => a.field(x, c[1] + (y - c[1]) * cos - (z - c[2]) * sin, c[2] + (y - c[1]) * sin + (z - c[2]) * cos),
    min: [a.min[0], c[1] - reach, c[2] - reach],
    max: [a.max[0], c[1] + reach, c[2] + reach],
  };
}

/** 三个方向上的平滑噪声，做脑回 */
function noise(x: number, y: number, z: number): number {
  const hash = (i: number, j: number, k: number) => {
    const n = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const [ix, iy, iz] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, w] = [smooth(0, 1, x - ix), smooth(0, 1, y - iy), smooth(0, 1, z - iz)];
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  const plane = (k: number) =>
    mix(mix(hash(ix, iy, k), hash(ix + 1, iy, k), u), mix(hash(ix, iy + 1, k), hash(ix + 1, iy + 1, k), u), v);
  return mix(plane(iz), plane(iz + 1), w);
}

// ---- 各脏腑 ----

/** 肺：上尖下宽，底面随膈内凹，内侧让出纵隔；左肺留心切迹，右肺多一道水平裂 */
function lung({ pos: [cx, cy, cz], radii: [rx, ry, rz] }: OrganLobe): Solid {
  const side = Math.sign(cx);
  const base = ellipsoid([0, cy, 0], [rx, ry, rz]);
  const body: Solid = {
    field: (x, y, z) => {
      const h = (y - cy) / ry;
      const w = 1.1 - 0.46 * smooth(-0.5, 1.1, h);
      // 越往上越靠近中线
      return base.field((x - cx + side * 0.05 * smooth(-0.2, 1, h)) / w, y, (z - cz) / w) * Math.min(1, w);
    },
    min: [cx - rx * 1.12, cy - ry, cz - rz * 1.12],
    max: [cx + rx * 1.12, cy + ry, cz + rz * 1.12],
  };
  let shape = carve(body, ellipsoid([cx * 1.05, cy - ry * 1.16, cz], [rx * 1.25, ry * 0.42, rz * 1.25]), 0.035);
  shape = carve(shape, ellipsoid([0, cy - ry * 0.05, cz + 0.02], [0.092, ry * 1.1, 0.14]), 0.03);
  if (side > 0) shape = carve(shape, ellipsoid([0.075, cy - ry * 0.42, cz + 0.125], [0.125, 0.155, 0.115]), 0.03);
  return groove(shape, (x, y, z) => {
    const oblique = (y - cy + ry * 0.15 + ((ry * 0.57) / rz) * (z - cz)) / Math.hypot(1, (ry * 0.57) / rz);
    const horizontal = side < 0 && oblique > 0 ? bump(y - cy + ry * 0.02 * ((x - cx) / rx), 0.01) : 0;
    return 0.014 * Math.max(bump(oblique, 0.011), horizontal);
  });
}

function lungs(lobes: readonly OrganLobe[]): Solid {
  const { pos: [, cy], radii: [, ry] } = lobes[0]!;
  const fork: Vec3 = [0, cy + ry * 0.36, -0.005];
  const windpipe = tube([[[0, cy + ry * 1.08, 0.05], 0.023], [[0, cy + ry * 0.7, 0.02], 0.023], [fork, 0.022]], rings);
  const bronchi = [1, -1].map((side) => tube([[fork, 0.02], [[side * 0.05, fork[1] - 0.035, -0.008], 0.018], [[side * 0.12, fork[1] - 0.07, -0.012], 0.014]]));
  return join(0, ...lobes.map(lung), join(0.012, windpipe, ...bronchi));
}

/** 软骨环：一圈圈细密的起伏 */
const rings = (s: number) => 1 + 0.07 * Math.sin((s / 0.026) * Math.PI * 2);

/** 心：尖端指向左前下，底上连着主动脉弓、肺动脉与上腔静脉 */
function heartBody(p: Vec3, grow = 0): Solid {
  const ventricles = tube([[add(p, [-0.02, 0.025, -0.012]), 0.081 + grow], [add(p, [0.024, -0.04, 0.016]), 0.067 + grow], [add(p, [0.062, -0.092, 0.042]), 0.04 + grow]]);
  return join(0.03, ventricles, ball(add(p, [-0.066, 0.02, 0]), 0.046 + grow), ball(add(p, [0.03, 0.055, -0.045]), 0.05 + grow));
}

function heart([{ pos: p }]: readonly OrganLobe[]): Solid {
  const [ax, ay, az] = [0.536, -0.765, 0.353];
  const muscle = groove(heartBody(p), (x, y, z) => {
    const [dx, dy, dz] = [x - p[0] + 0.02, y - p[1] - 0.025, z - p[2] + 0.012];
    const along = dx * ax + dy * ay + dz * az;
    // 前室间沟与冠状沟
    const between = bump(-0.819 * dx - 0.574 * dy + 0.024, 0.009) * smooth(0, 0.02, dz) * smooth(0, 0.03, along);
    return 0.008 * Math.max(between, bump(along + 0.012, 0.01));
  });
  const aorta = tube([
    [add(p, [-0.012, 0.06, 0]), 0.026], [add(p, [-0.024, 0.145, 0.004]), 0.024], [add(p, [0.002, 0.192, -0.02]), 0.023],
    [add(p, [0.042, 0.186, -0.058]), 0.021], [add(p, [0.05, 0.12, -0.085]), 0.019],
  ]);
  const pulmonary = tube([[add(p, [0.024, 0.05, 0.046]), 0.024], [add(p, [0.036, 0.11, 0.032]), 0.022], [add(p, [0.062, 0.146, -0.004]), 0.018], [add(p, [0.104, 0.146, -0.03]), 0.013]]);
  const cava = tube([[add(p, [-0.068, 0.02, -0.006]), 0.018], [add(p, [-0.066, 0.17, -0.014]), 0.016]]);
  return join(0.012, muscle, aorta, pulmonary, cava);
}

/** 心包：比心大一圈的囊，上口收在大血管根部 */
const pericardium = ([{ pos: p }]: readonly OrganLobe[]): Solid =>
  join(0.05, heartBody(add(p, [0.01, 0, 0]), 0.026), tube([[add(p, [0, 0.07, 0]), 0.06], [add(p, [0, 0.165, -0.01]), 0.036]]));

/** 膈：右高左低两个穹隆连成的薄壳，罩在肝与胃上面，前下缘沿肋弓中间高、两侧低 */
function diaphragm([{ pos: [cx, cy, cz], radii: [rx, ry, rz] }]: readonly OrganLobe[]): Solid {
  const rim = cy - 0.12;
  const cupola = (at: number, top: number) => ellipsoid([cx + at, rim, cz], [rx - Math.abs(at), top - rim, rz * 0.97]);
  const dome = join(0.05, cupola(-0.155, cy + 0.05), cupola(0.155, cy + 0.026), ellipsoid([cx, rim, cz], [0.2, cy - 0.004 - rim, rz]));
  return {
    field: (x, y, z) => {
      const arch = rim + 0.075 * bump(x - cx, 0.13) * smooth(0, 0.12, z - cz);
      const skin = dome.field(x, y, z) + 0.011;
      const cut = (arch - y) * 0.85;
      // 切口收成一圈圆边，不然薄边上的朝向忽上忽下，看着是断续的虚线
      return Math.min(Math.max(Math.abs(skin) - 0.011, cut), Math.hypot(skin, cut) - 0.0145);
    },
    min: [cx - rx, rim - 0.03, cz - rz],
    max: [cx + rx, cy + ry + 0.01, cz + rz],
  };
}

/** 肝：右叶厚大、左叶渐薄过中线，下缘自右下斜向左上 */
function liver([right, left]: readonly OrganLobe[]): Solid {
  const [r, l] = [right!, left!];
  const whole = join(0.08, ellipsoid(r.pos, r.radii), ellipsoid(add(l.pos, [0.02, 0.012, -0.01]), [l.radii[0] * 1.1, l.radii[1], l.radii[2]]));
  const [x0, y0] = [r.pos[0] - r.radii[0], r.pos[1] - r.radii[1] * 0.92];
  const [x1, y1] = [l.pos[0] + l.radii[0], l.pos[1] - l.radii[1] * 0.12];
  const slope = (y1 - y0) / (x1 - x0);
  const scale = Math.hypot(1, slope);
  const under = carve(whole, { field: (x, y) => (y - y0 - slope * (x - x0)) / scale }, 0.05);
  // 镰状韧带处左右叶分界
  return groove(under, (x, y, z) => 0.01 * bump(x - (r.pos[0] + r.radii[0] * 0.68) - 0.18 * (y - r.pos[1]), 0.009) * smooth(0, 0.05, z - r.pos[2]));
}

/** 胆：梨形的囊，颈上接一段弯管 */
const gallbladder = ([{ pos: p }]: readonly OrganLobe[]): Solid =>
  join(
    0.012,
    tube([[add(p, [0, -0.022, 0.005]), 0.044], [add(p, [0.008, 0.022, -0.004]), 0.032], [add(p, [0.022, 0.056, -0.022]), 0.015]]),
    tube([[add(p, [0.022, 0.056, -0.022]), 0.012], [add(p, [0.048, 0.058, -0.045]), 0.009], [add(p, [0.07, 0.02, -0.062]), 0.009], [add(p, [0.082, -0.04, -0.07]), 0.009]]),
  );

/** 胃：食管接贲门，胃底高出贲门，胃体下行后向右弯到幽门 */
const stomach = ([{ pos: p }]: readonly OrganLobe[]): Solid =>
  join(
    0.02,
    tube([[add(p, [-0.105, 0.25, -0.055]), 0.017], [add(p, [-0.09, 0.175, -0.048]), 0.018], [add(p, [-0.045, 0.118, -0.03]), 0.024], [add(p, [0.01, 0.08, -0.015]), 0.034]]),
    tube([
      [add(p, [0.048, 0.092, -0.018]), 0.07], [add(p, [0.056, 0.02, 0]), 0.067], [add(p, [0.038, -0.05, 0.014]), 0.06],
      [add(p, [-0.016, -0.1, 0.026]), 0.05], [add(p, [-0.082, -0.106, 0.028]), 0.037], [add(p, [-0.136, -0.08, 0.014]), 0.024],
      [add(p, [-0.168, -0.062, -0.004]), 0.027],
    ]),
  );

/** 脾：扁长的豆形，内侧凹向胃，长轴顺着第十肋 */
function spleen([{ pos: p, radii: r }]: readonly OrganLobe[]): Solid {
  const hollow = ellipsoid(add(p, [-0.088, 0, 0.018]), [0.062, r[1] * 0.9, r[2] * 0.8]);
  return tilt(carve(ellipsoid(p, [r[0] * 0.92, r[1], r[2] * 0.78]), hollow, 0.025), p, 0.55);
}

/** 结肠袋：一节节鼓起，节间收紧 */
const haustra = (s: number) => 0.84 + 0.22 * Math.abs(Math.sin((s / 0.062) * Math.PI)) ** 0.7;

/** 大肠：右侧升、上方横、左侧降，经乙状结肠接直肠 */
function colon([across, down, up]: readonly OrganLobe[]): Solid {
  const [t, d, a] = [across!, down!, up!];
  const [right, left] = [a.pos[0], d.pos[0]];
  const low = a.pos[1] - a.radii[1];
  const frame = tube([
    [[right, low + 0.035, a.pos[2] + 0.015], 0.054], [[right, a.pos[1], a.pos[2]], 0.047], [[right * 0.96, t.pos[1] - 0.01, t.pos[2] - 0.035], 0.045],
    [[right * 0.5, t.pos[1] - 0.005, t.pos[2] + 0.01], 0.043], [[0, t.pos[1] - 0.03, t.pos[2] + 0.02], 0.042], [[left * 0.5, t.pos[1] + 0.005, t.pos[2] + 0.005], 0.041],
    [[left * 0.98, t.pos[1] + 0.045, t.pos[2] - 0.055], 0.041], [[left * 1.03, d.pos[1] + 0.05, d.pos[2] - 0.015], 0.037], [[left * 0.98, low + 0.05, d.pos[2]], 0.035],
  ], haustra);
  const sigmoid = tube([
    [[left * 0.98, low + 0.05, d.pos[2]], 0.035], [[left * 0.72, low - 0.045, d.pos[2] + 0.035], 0.033], [[left * 0.36, low - 0.01, d.pos[2] + 0.035], 0.033],
    [[left * 0.1, low - 0.06, d.pos[2] - 0.01], 0.034], [[0, low - 0.17, d.pos[2] - 0.085], 0.036], [[0, low - 0.32, d.pos[2] - 0.125], 0.034], [[0, low - 0.43, d.pos[2] - 0.14], 0.022],
  ], (s) => 0.94 + 0.08 * Math.abs(Math.sin((s / 0.075) * Math.PI)));
  const appendix = tube([[[right + 0.03, low + 0.01, a.pos[2] + 0.02], 0.014], [[right + 0.062, low - 0.03, a.pos[2] + 0.02], 0.0125], [[right + 0.055, low - 0.075, a.pos[2] + 0.015], 0.012]]);
  return join(0.008, frame, sigmoid, appendix);
}

/** 小肠：一根管子来回盘曲，行间互相嵌着 */
function bowel([{ pos: p, radii: r }]: readonly OrganLobe[]): Solid {
  const rows = 6;
  const width = 0.0265;
  const nodes: Array<readonly [Vec3, number]> = [[add(p, [0.06, r[1] + 0.02, -0.05]), width]];
  for (let row = 0; row < rows; row++) {
    const v = 0.86 - (1.72 * row) / (rows - 1);
    const half = (r[0] - width) * Math.sqrt(1 - v * v * 0.72);
    const steps = Math.max(4, Math.round(half / 0.026));
    for (let i = 0; i <= steps; i++) {
      const u = ((i / steps) * 2 - 1) * (row % 2 ? 1 : -1);
      const wave = Math.sin(i * 1.9 + row * 2.3);
      const front = r[2] * 0.62 * Math.sqrt(Math.max(0, 1 - u * u * 0.8 - v * v * 0.4));
      nodes.push([add(p, [u * half, v * (r[1] - width * 0.6) + wave * 0.013, front + Math.cos(i * 1.4 + row) * 0.012 - 0.01]), width]);
    }
  }
  return tube(nodes);
}

/** 肾：蚕豆形，门朝内，上端向中线靠，门里接一段输尿管 */
const kidneys = (lobes: readonly OrganLobe[]): Solid =>
  join(0, ...lobes.map(({ pos: p, radii: r }) => {
    const side = Math.sign(p[0]);
    const upright = ellipsoid([0, p[1], p[2]], r);
    const lean: Solid = {
      field: (x, y, z) => upright.field(x - p[0] + side * 0.16 * (y - p[1]), y, z),
      min: [p[0] - r[0] - 0.025, p[1] - r[1], p[2] - r[2]],
      max: [p[0] + r[0] + 0.025, p[1] + r[1], p[2] + r[2]],
    };
    const bean = carve(lean, ellipsoid(add(p, [-side * r[0] * 1.18, 0, 0.012]), [r[0] * 0.72, r[1] * 0.42, r[2] * 1.1]), 0.045);
    const ureter = tube([
      [add(p, [-side * r[0] * 0.3, 0, 0.004]), 0.02], [add(p, [-side * r[0] * 0.95, -0.02, 0.008]), 0.014],
      [add(p, [-side * r[0] * 1.04, -0.1, 0.012]), 0.0115], [add(p, [-side * r[0] * 1.04, -0.22, 0.03]), 0.0115],
    ]);
    return join(0.014, bean, ureter);
  }));

/** 膀胱：上圆下收，接一小段尿道 */
const bladder = ([{ pos: p, radii: r }]: readonly OrganLobe[]): Solid =>
  join(0.05, ellipsoid(p, [r[0], r[1] * 0.92, r[2] * 0.92]), tube([[add(p, [0, -0.05, -0.012]), 0.045], [add(p, [0, -0.115, -0.022]), 0.016]]));

/** 脑：两半球分开，表面有沟回，后下方是小脑，底下接脑干 */
function brain([{ pos: p, radii: r }]: readonly OrganLobe[]): Solid {
  const cerebrum = groove(ellipsoid(add(p, [0, 0.012, 0]), [r[0] * 0.96, r[1] * 0.92, r[2] * 0.98]), (x, y, z) => {
    const swirl = noise(x * 13 + 5, y * 13, z * 13) * 1.6;
    const fold = Math.abs(Math.sin((noise(Math.abs(x) * 22 + swirl, y * 22 + swirl, z * 22) + z * 6) * Math.PI * 2.1));
    return 0.026 * bump(x, 0.008) * smooth(-0.6, -0.1, (y - p[1]) / r[1]) + 0.0125 * (1 - fold ** 0.6);
  });
  const cerebellum = groove(ellipsoid(add(p, [0, -r[1] * 0.78, -r[2] * 0.52]), [r[0] * 0.62, r[1] * 0.36, r[2] * 0.38]), (_, y) => 0.004 * (0.5 + 0.5 * Math.cos((y / 0.017) * Math.PI * 2)));
  const stem = tube([[add(p, [0, -r[1] * 0.5, -0.01]), 0.034], [add(p, [0, -r[1] * 1.1, -0.045]), 0.026], [add(p, [0, -r[1] * 1.85, -0.06]), 0.019]]);
  return join(0.006, cerebrum, cerebellum, stem);
}

/** 喉：甲状软骨在前上方鼓起，下接有软骨环的气管 */
const larynx = ([{ pos: p, radii: r }]: readonly OrganLobe[]): Solid =>
  join(
    0.014,
    tube([[add(p, [0, r[1] * 0.55, 0]), 0.032], [add(p, [0, 0, 0]), 0.029], [add(p, [0, -r[1], -0.012]), 0.027]], rings),
    ellipsoid(add(p, [0, r[1] * 0.52, 0.012]), [0.04, 0.046, 0.036]),
  );

/** 咽：上宽下窄的肌性管道 */
const pharynx = ([{ pos: p, radii: r }]: readonly OrganLobe[]): Solid =>
  tube([[add(p, [0, r[1] * 0.9, 0]), 0.046], [add(p, [0, 0.01, 0]), 0.04], [add(p, [0, -r[1] * 0.6, -0.006]), 0.027], [add(p, [0, -r[1] * 1.3, -0.014]), 0.02]]);

/** 脊内：一节节椎体，后面带棘突 */
function spine([{ pos: p, radii: r }]: readonly OrganLobe[]): Solid {
  const pitch = 0.062;
  const count = Math.max(2, Math.round((r[1] * 2) / pitch));
  const top = p[1] + ((count - 1) * pitch) / 2;
  const [rx, rz] = [r[0] * 0.78, r[2] * 0.66];
  return {
    field: (x, y, z) => {
      const i = Math.min(count - 1, Math.max(0, Math.round((top - y) / pitch)));
      const dy = y - (top - i * pitch);
      // 椎体：腰身略收的圆柱，上下修圆
      const waist = 1 - 0.13 * bump(dy, 0.012);
      const round = (Math.hypot((x - p[0]) / (rx * waist), (z - p[2]) / (rz * waist)) - 1) * rz;
      const [a, b] = [round + 0.01, Math.abs(dy) - pitch * 0.4 + 0.01];
      const body = Math.min(Math.max(a, b), 0) + Math.hypot(Math.max(a, 0), Math.max(b, 0)) - 0.01;
      // 棘突：自椎体后缘斜向下
      const t = Math.min(1, Math.max(0, (p[2] - rz * 0.6 - z) / 0.075));
      const spinous = Math.hypot(x - p[0], (dy + 0.03 * t) * 0.8, z - (p[2] - rz * 0.6 - 0.075 * t)) - 0.0125;
      return Math.min(body, spinous);
    },
    min: [p[0] - r[0], p[1] - r[1] - 0.05, p[2] - r[2] - 0.09],
    max: [p[0] + r[0], p[1] + r[1] + 0.05, p[2] + r[2]],
  };
}

/** 目系：两眼之后的系带向内会合，再入脑 */
function eyeCords([{ pos: p }]: readonly OrganLobe[]): Solid {
  const meet: Vec3 = [0, p[1] - 0.005, p[2] - 0.115];
  const cords = [1, -1].map((side) =>
    tube([[[side * (p[0] + 0.016), p[1] + 0.003, p[2] + 0.044], 0.0165], [[side * p[0], p[1] + 0.002, p[2] + 0.012], 0.0095], [[side * p[0] * 0.5, p[1], p[2] - 0.06], 0.0085], [meet, 0.0095]]));
  return join(0.012, ...cords, tube([[meet, 0.0105], [add(meet, [0, 0.01, -0.05]), 0.011]]));
}

/** 舌本：舌根粗、舌尖薄 */
function tongue([{ pos: p }]: readonly OrganLobe[]): Solid {
  const body = tube([[add(p, [0, -0.025, -0.045]), 0.04], [add(p, [0, 0.012, 0]), 0.044], [add(p, [0, 0.03, 0.06]), 0.034], [add(p, [0, 0.022, 0.105]), 0.02]]);
  return groove(body, (x, y) => 0.007 * bump(x - p[0], 0.007) * smooth(0, 0.03, y - p[1]));
}

const cloud = (lobes: readonly OrganLobe[]): Solid => join(0, ...lobes.map((l) => ellipsoid(l.pos, l.radii)));

const FORMS: Record<string, readonly [shape: (lobes: readonly OrganLobe[]) => Solid, kind: OrganKind, cell: number]> = {
  fei: [lungs, 'solid', 0.0125],
  xin: [heart, 'solid', 0.0085],
  xinbao: [pericardium, 'shell', 0.012],
  ge: [diaphragm, 'shell', 0.0105],
  gan: [liver, 'solid', 0.012],
  dan: [gallbladder, 'solid', 0.007],
  wei: [stomach, 'solid', 0.0095],
  pi: [spleen, 'solid', 0.01],
  dachang: [colon, 'solid', 0.0105],
  xiaochang: [bowel, 'solid', 0.0095],
  shen: [kidneys, 'solid', 0.0085],
  pangguang: [bladder, 'solid', 0.01],
  hou: [larynx, 'solid', 0.0075],
  yan: [pharynx, 'solid', 0.0095],
  xiongjinei: [spine, 'solid', 0.0095],
  yaojinei: [spine, 'solid', 0.0095],
  nao: [brain, 'solid', 0.0085],
  muxi: [eyeCords, 'solid', 0.006],
  sheben: [tongue, 'solid', 0.009],
};

/** 没有专门形状的部位画成雾 */
export function organForm(key: string, lobes: readonly OrganLobe[]): OrganForm {
  const [shape, kind, cell] = FORMS[key] ?? ([cloud, 'mist', 0.016] as const);
  return { ...shape(lobes), kind, cell };
}

export interface OrganMesh {
  positions: Float32Array;
  normals: Float32Array;
  /** 每个顶点的开阔程度：0 在沟缝深处，1 完全敞开 */
  openness: Float32Array;
  indices: Uint32Array;
}

/** 一次跳过这么多格：离表面远的整块不用逐格取样 */
const BLOCK = 4;
/** 开阔程度往外探多远 */
const PROBE = 0.026;

/**
 * 把距离场转成网格（surface nets）：每个跨过表面的格子出一个顶点，再压回表面。
 * 大的脏腑要算一两百毫秒，写成生成器，由调用方分到几帧里做完。
 */
export function* organMeshSteps({ field, min, max, cell }: OrganForm): Generator<void, OrganMesh> {
  const start = min.map((v) => v - cell * 1.5) as Vec3;
  const size = max.map((v, i) => Math.ceil((v - start[i]!) / cell / BLOCK + 0.4) * BLOCK + 1) as Vec3;
  const [nx, ny, nz] = size;
  const samples = new Float32Array(nx * ny * nz).fill(NaN);
  const index = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const at = (i: number, j: number, k: number) => field(start[0] + i * cell, start[1] + j * cell, start[2] + k * cell);

  const half = BLOCK / 2;
  const far = Math.sqrt(3) * half * cell * 1.7;
  for (let k = 0; k < nz - 1; k += BLOCK) for (let j = 0; j < ny - 1; j += BLOCK) {
    for (let i = 0; i < nx - 1; i += BLOCK) {
      const middle = at(i + half, j + half, k + half);
      const skip = Math.abs(middle) > far;
      for (let c = k; c <= k + BLOCK; c++) for (let b = j; b <= j + BLOCK; b++) for (let a = i; a <= i + BLOCK; a++) {
        const o = index(a, b, c);
        if (Number.isNaN(samples[o])) samples[o] = skip ? middle : at(a, b, c);
      }
    }
    yield;
  }

  const positions: number[] = [];
  const vertexOf = new Int32Array(nx * ny * nz).fill(-1);
  const corner = new Float64Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let inside = 0;
    for (let c = 0; c < 8; c++) {
      corner[c] = samples[index(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))]!;
      if (corner[c]! < 0) inside++;
    }
    if (inside === 0 || inside === 8) continue;
    let [x, y, z, n] = [0, 0, 0, 0];
    for (let c = 0; c < 8; c++) for (const bit of [1, 2, 4]) {
      if (c & bit) continue;
      const [a, b] = [corner[c]!, corner[c | bit]!];
      if (a < 0 === b < 0) continue;
      const t = a / (a - b);
      x += (c & 1) + (bit === 1 ? t : 0);
      y += ((c >> 1) & 1) + (bit === 2 ? t : 0);
      z += (c >> 2) + (bit === 4 ? t : 0);
      n++;
    }
    vertexOf[index(i, j, k)] = positions.length / 3;
    positions.push(start[0] + (i + x / n) * cell, start[1] + (j + y / n) * cell, start[2] + (k + z / n) * cell);
  }
  yield;

  const indices: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) =>
    flip ? indices.push(a, c, b, b, c, d) : indices.push(a, b, c, b, d, c);
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const here = samples[index(i, j, k)]! < 0;
    const cellAt = (a: number, b: number, c: number) => vertexOf[index(a, b, c)]!;
    if (samples[index(i + 1, j, k)]! < 0 !== here) quad(cellAt(i, j - 1, k - 1), cellAt(i, j, k - 1), cellAt(i, j - 1, k), cellAt(i, j, k), !here);
    if (samples[index(i, j + 1, k)]! < 0 !== here) quad(cellAt(i - 1, j, k - 1), cellAt(i - 1, j, k), cellAt(i, j, k - 1), cellAt(i, j, k), !here);
    if (samples[index(i, j, k + 1)]! < 0 !== here) quad(cellAt(i - 1, j - 1, k), cellAt(i, j - 1, k), cellAt(i - 1, j, k), cellAt(i, j, k), !here);
  }
  yield;

  const count = positions.length / 3;
  const normals = new Float32Array(positions.length);
  const openness = new Float32Array(count);
  const e = cell * 0.5;
  for (let v = 0; v < count; v++) {
    if (v % 200 === 199) yield;
    let [x, y, z] = [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!];
    let [gx, gy, gz] = [0, 0, 0];
    for (let pass = 0; pass < 2; pass++) {
      gx = field(x + e, y, z) - field(x - e, y, z);
      gy = field(x, y + e, z) - field(x, y - e, z);
      gz = field(x, y, z + e) - field(x, y, z - e);
      const length = Math.hypot(gx, gy, gz) || 1;
      [gx, gy, gz] = [gx / length, gy / length, gz / length];
      if (pass) break;
      // 平均出来的顶点略偏离表面，沿法向压回去，光照才平顺
      const off = Math.max(-0.6 * cell, Math.min(0.6 * cell, (field(x, y, z) * 2 * e) / length));
      [x, y, z] = [x - gx * off, y - gy * off, z - gz * off];
    }
    [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]] = [x, y, z];
    normals.set([gx, gy, gz], v * 3);
    openness[v] = Math.min(1, Math.max(0, field(x + gx * PROBE, y + gy * PROBE, z + gz * PROBE) / PROBE));
  }
  return { positions: Float32Array.from(positions), normals, openness, indices: Uint32Array.from(indices) };
}

/** 一次做完，供脚本与测试使用 */
export function organMesh(form: OrganForm): OrganMesh {
  const steps = organMeshSteps(form);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
