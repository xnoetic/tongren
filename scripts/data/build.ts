// scripts/data/build.ts
// 数据构建管线：source/atlas.yml + source/internal-routes.json + [source/pinyin.json] + assets/models/body.glb
// → dist/atlas.json (version: 1)
// 运行命令：npm run data:atlas（或 node scripts/data/build.ts）

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import * as THREE from 'three';
import type { MeshBVH } from 'three-mesh-bvh';
import { loadBodyMesh } from './body-mesh.ts';

import { MERIDIAN_META } from '../../src/palette.ts';
import { TOUR_MERIDIAN_IDS } from '../../src/query.ts';
import type {
  AtlasData,
  AtlasPoint,
  BranchSegment,
  CameraView,
  InternalRoute,
  MeasureGuide,
  Meridian,
  MeridianPath,
  PathAnchor,
  Side,
  Vec3,
} from '../../src/types.ts';

interface RawPoint {
  id: string;
  name: string;
  positions: Vec3[];
  location: string;
  source: string;
  status: 'illustrative';
}

interface RawMeridian {
  id: string;
  code: string;
  name: string;
  category: 'regular' | 'extraordinary';
  route_source: string;
  paths?: Vec3[][];
  points?: RawPoint[];
  point_refs?: string[];
  /** 奇经循经穴序（交会穴，按循行方向） */
  tour_points?: string[];
}

interface RawAtlas {
  sources: AtlasData['sources'];
  disclaimer: string;
  meridians: RawMeridian[];
}

interface PinyinData {
  points?: Record<string, string>;
  meridians?: Record<string, string>;
}

const root = new URL('../../', import.meta.url);

const round4 = (v: number): number => Math.round(v * 1e4) / 1e4;
const r3 = (v: Vec3): Vec3 => [round4(v[0]), round4(v[1]), round4(v[2])];
const v3ToArr = (v: THREE.Vector3): Vec3 => [round4(v.x), round4(v.y), round4(v.z)];

function createProjector(
  bvh: MeshBVH,
  posArr: Float32Array,
  normArr: Float32Array,
  indArr: ArrayLike<number>
) {
  const uv = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const na = new THREE.Vector3();
  const nb = new THREE.Vector3();
  const nc = new THREE.Vector3();
  const tri = new THREE.Triangle();

  return function projectToSurface(pos: THREE.Vector3, offset: number) {
    const hit = bvh.closestPointToPoint(pos);
    if (!hit) {
      throw new Error(`BVH closestPointToPoint returned null for pos ${pos.x}, ${pos.y}, ${pos.z}`);
    }

    const faceIndex = (hit as any).faceIndex ?? 0;
    const i0 = indArr[faceIndex * 3]!;
    const i1 = indArr[faceIndex * 3 + 1]!;
    const i2 = indArr[faceIndex * 3 + 2]!;

    a.set(posArr[i0 * 3]!, posArr[i0 * 3 + 1]!, posArr[i0 * 3 + 2]!);
    b.set(posArr[i1 * 3]!, posArr[i1 * 3 + 1]!, posArr[i1 * 3 + 2]!);
    c.set(posArr[i2 * 3]!, posArr[i2 * 3 + 1]!, posArr[i2 * 3 + 2]!);

    tri.set(a, b, c);
    tri.getBarycoord(hit.point, uv);

    na.set(normArr[i0 * 3]!, normArr[i0 * 3 + 1]!, normArr[i0 * 3 + 2]!);
    nb.set(normArr[i1 * 3]!, normArr[i1 * 3 + 1]!, normArr[i1 * 3 + 2]!);
    nc.set(normArr[i2 * 3]!, normArr[i2 * 3 + 1]!, normArr[i2 * 3 + 2]!);

    const normal = new THREE.Vector3()
      .addScaledVector(na, uv.x)
      .addScaledVector(nb, uv.y)
      .addScaledVector(nc, uv.z)
      .normalize();

    const point = hit.point.clone().addScaledVector(normal, offset);
    return { point, normal, surfPoint: hit.point.clone() };
  };
}

function pathSide(points: THREE.Vector3[]): MeridianPath['side'] {
  const meanX = points.reduce((sum, p) => sum + p.x, 0) / points.length;
  return Math.abs(meanX) < 0.04 ? 'midline' : meanX > 0 ? 'left' : 'right';
}

function nearestOnPath(path: THREE.Vector3[], target: Vec3, max = 0.08): number {
  let best = -1;
  let bestD = max * max;
  const tv = new THREE.Vector3(...target);
  path.forEach((p, i) => {
    const d = p.distanceToSquared(tv);
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

function resampleAndProjectCurve(
  rawPoints: Vec3[],
  projectToSurface: (pos: THREE.Vector3, offset: number) => { point: THREE.Vector3; normal: THREE.Vector3 },
  step = 0.02,
  offset = 0.006
): THREE.Vector3[] {
  if (rawPoints.length < 2) {
    return rawPoints.map((p) => projectToSurface(new THREE.Vector3(...p), offset).point);
  }

  const projControl = rawPoints.map((p) => projectToSurface(new THREE.Vector3(...p), offset).point);
  const curve = new THREE.CatmullRomCurve3(projControl, false, 'centripetal', 0.5);

  const totalLength = curve.getLength();
  const numSteps = Math.max(3, Math.ceil(totalLength / step));

  const result: THREE.Vector3[] = [];
  for (let i = 0; i <= numSteps; i++) {
    const u = i / numSteps;
    const pt = curve.getPointAt(u);
    const reprojected = projectToSurface(pt, offset).point;
    result.push(reprojected);
  }

  return result;
}

function createViewFinder(
  mesh: THREE.Mesh,
  bvh: MeshBVH,
  projectToSurface: (pos: THREE.Vector3, offset: number) => { point: THREE.Vector3; normal: THREE.Vector3 }
) {
  const azimuths = [0, 20, -20, 40, -40, 60, -60, 90, -90, 120, -120];
  const elevations = [0, 15, -20, 30, 45, -35, 60];
  const raycaster = new THREE.Raycaster();
  const upVec = new THREE.Vector3(0, 1, 0);

  return function findView(targetPt: THREE.Vector3, normal: THREE.Vector3, region: string): CameraView | null {
    let dist = 2.4;
    if (/头|面|颈|颊|额|鼻|目|口|耳|颞|百会/.test(region)) {
      dist = 1.6;
    } else if (/手|掌|指|足|趾|掌|腕|踝/.test(region)) {
      dist = 1.8;
    }

    let right = new THREE.Vector3().crossVectors(upVec, normal);
    if (right.lengthSq() < 1e-4) {
      right = new THREE.Vector3(1, 0, 0);
    } else {
      right.normalize();
    }
    const realUp = new THREE.Vector3().crossVectors(normal, right).normalize();

    for (const el of elevations) {
      for (const az of azimuths) {
        const azRad = THREE.MathUtils.degToRad(az);
        const elRad = THREE.MathUtils.degToRad(el);

        const dir = new THREE.Vector3();
        dir.addScaledVector(normal, Math.cos(elRad) * Math.cos(azRad));
        dir.addScaledVector(right, Math.cos(elRad) * Math.sin(azRad));
        dir.addScaledVector(realUp, Math.sin(elRad));
        dir.normalize();

        const camPos = targetPt.clone().addScaledVector(dir, dist);
        if (camPos.length() > 12) continue;

        // Check 1: 相机到人体表面的最近距离 >= 0.35
        const hitInfo = bvh.closestPointToPoint(camPos);
        if (!hitInfo) continue;
        const distToSurface = camPos.distanceTo(hitInfo.point);
        if (distToSurface < 0.35) continue;

        // Check 2: 相机不在人体内（法向点积向外 + 沿固定方向射线交点判定）
        const surf = projectToSurface(hitInfo.point, 0);
        const toCam = camPos.clone().sub(hitInfo.point);
        if (toCam.dot(surf.normal) <= 0) continue;

        raycaster.set(camPos, new THREE.Vector3(0, 1, 0));
        raycaster.near = 0.001;
        raycaster.far = 100;
        const outHits = raycaster.intersectObject(mesh);
        if (outHits.length % 2 === 1) continue;

        // Check 3: 相机到穴位视线无遮挡
        const seg = targetPt.clone().sub(camPos);
        const totalDist = seg.length();
        seg.normalize();

        raycaster.set(camPos, seg);
        raycaster.near = 0.001;
        raycaster.far = Math.max(0.001, totalDist - 0.03);

        const hits = raycaster.intersectObject(mesh);
        if (hits.length === 0) {
          return {
            position: v3ToArr(camPos),
            target: v3ToArr(targetPt),
          };
        }
      }
    }
    return null;
  };
}

/**
 * 路线锚点求解器：使用动态规划在整条经的穴位序列上选择路线顶点，满足单调约束
 */
function solveAnchorsForMeridian(
  pointIds: string[],
  sideIdx: number,
  matchingPathIndices: number[],
  paths: { points: THREE.Vector3[] }[],
  points: Record<string, AtlasPoint>
): Array<PathAnchor | null> {
  const N = pointIds.length;
  if (N === 0 || matchingPathIndices.length === 0) {
    return pointIds.map(() => null);
  }

  // 1. 为每个穴位查找候选锚点（离穴位 <= 0.06 的同侧路线顶点）
  interface Candidate {
    pathIndex: number;
    vertex: number;
    dist: number;
  }

  const candidatesPerPoint: Candidate[][] = [];
  for (let i = 0; i < N; i++) {
    const pid = pointIds[i]!;
    const pt = points[pid]!;
    const pos = new THREE.Vector3(...(pt.positions[sideIdx] || pt.positions[0]!));

    const cands: Candidate[] = [];
    for (const pIdx of matchingPathIndices) {
      const pPts = paths[pIdx]!.points;
      for (let vi = 0; vi < pPts.length; vi++) {
        const d = pos.distanceTo(pPts[vi]!);
        if (d <= 0.06) {
          cands.push({ pathIndex: pIdx, vertex: vi, dist: d });
        }
      }
    }
    candidatesPerPoint.push(cands);
  }

  // 若某穴无候选，则直接返回全 null（或针对性回退）
  if (candidatesPerPoint.some((c) => c.length === 0)) {
    return pointIds.map(() => null);
  }

  // 2. 动态规划求解最小化总距离的单调序列
  let prevStates = candidatesPerPoint[0]!.map((c) => ({
    cost: c.dist,
    pathIndex: c.pathIndex,
    vertex: c.vertex,
  }));
  const backpointers: number[][] = [];

  for (let i = 1; i < N; i++) {
    const currCands = candidatesPerPoint[i]!;
    const currStates: { cost: number; pathIndex: number; vertex: number }[] = [];
    const bp: number[] = [];

    for (let cIdx = 0; cIdx < currCands.length; cIdx++) {
      const c = currCands[cIdx]!;
      let bestCost = Infinity;
      let bestPrev = -1;

      for (let pIdx = 0; pIdx < prevStates.length; pIdx++) {
        const p = prevStates[pIdx]!;
        if (p.cost === Infinity) continue;
        const valid =
          c.pathIndex > p.pathIndex || (c.pathIndex === p.pathIndex && c.vertex >= p.vertex);
        if (valid && p.cost + c.dist < bestCost) {
          bestCost = p.cost + c.dist;
          bestPrev = pIdx;
        }
      }

      currStates.push({ cost: bestCost, pathIndex: c.pathIndex, vertex: c.vertex });
      bp.push(bestPrev);
    }

    backpointers.push(bp);
    prevStates = currStates;
  }

  let minFinalCost = Infinity;
  let bestFinalIdx = -1;
  for (let j = 0; j < prevStates.length; j++) {
    if (prevStates[j]!.cost < minFinalCost) {
      minFinalCost = prevStates[j]!.cost;
      bestFinalIdx = j;
    }
  }

  if (bestFinalIdx === -1) {
    return pointIds.map(() => null);
  }

  // 回溯路径
  const chosen: Candidate[] = [candidatesPerPoint[N - 1]![bestFinalIdx]!];
  let curr = bestFinalIdx;
  for (let i = N - 2; i >= 0; i--) {
    curr = backpointers[i]![curr]!;
    chosen.unshift(candidatesPerPoint[i]![curr]!);
  }

  return chosen.map((c) => ({ pathIndex: c.pathIndex, vertex: c.vertex }));
}

/**
 * 局部中轴估计与邻域面法向平均，确保法向朝外不穿透人体内部
 */
function estimateOutwardNormal(
  p: THREE.Vector3,
  bvh: MeshBVH,
  transformedPos: Float32Array,
  indArr: ArrayLike<number>
): THREE.Vector3 {
  const axis = new THREE.Vector3(0, p.y, 0);
  if (p.y > 2.0) {
    axis.set(0, p.y, 0.08); // 头部中心略微靠前
  } else if (Math.abs(p.x) > 0.4) {
    axis.set(Math.sign(p.x) * 0.45, p.y, -0.05); // 上臂轴线
  }
  const outwardFromAxis = p.clone().sub(axis).normalize();

  const matchingFaceNorms: THREE.Vector3[] = [];
  const ta = new THREE.Vector3();
  const tb = new THREE.Vector3();
  const tc = new THREE.Vector3();
  const fn = new THREE.Vector3();

  bvh.shapecast({
    intersectsBounds: (box) => box.distanceToPoint(p) <= 0.04,
    intersectsTriangle: (tri, tfi) => {
      const ti0 = indArr[tfi * 3]!;
      const ti1 = indArr[tfi * 3 + 1]!;
      const ti2 = indArr[tfi * 3 + 2]!;
      ta.set(transformedPos[ti0 * 3]!, transformedPos[ti0 * 3 + 1]!, transformedPos[ti0 * 3 + 2]!);
      tb.set(transformedPos[ti1 * 3]!, transformedPos[ti1 * 3 + 1]!, transformedPos[ti1 * 3 + 2]!);
      tc.set(transformedPos[ti2 * 3]!, transformedPos[ti2 * 3 + 1]!, transformedPos[ti2 * 3 + 2]!);
      fn.crossVectors(tb.clone().sub(ta), tc.clone().sub(ta)).normalize();
      if (fn.dot(outwardFromAxis) > 0.1) {
        matchingFaceNorms.push(fn.clone());
      }
      return false;
    },
  });

  if (matchingFaceNorms.length > 0) {
    const avg = new THREE.Vector3();
    matchingFaceNorms.forEach((n) => avg.add(n));
    return avg.normalize();
  }
  return outwardFromAxis;
}

/**
 * 取穴参照（量尺）构建器
 */
function buildGuideForPoint(
  pt: AtlasPoint,
  sideIdx: number,
  cun: number,
  surface: 'front' | 'back',
  bvh: MeshBVH,
  projectToSurface: (pos: THREE.Vector3, offset: number) => { point: THREE.Vector3; normal: THREE.Vector3 }
): MeasureGuide | null {
  const posArr = pt.positions[sideIdx] || pt.positions[0]!;
  const pos = new THREE.Vector3(...posArr);

  const targetObj = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  let curr = pos.clone();
  const rawPoints = [curr.clone()];
  const sign = pos.x > 0 ? -1 : 1;
  let iters = 0;

  while (Math.abs(curr.x) > 0.003 && iters < 200) {
    iters++;
    const nextX = Math.abs(curr.x) < 0.01 ? 0 : curr.x + sign * 0.01;
    let bestDist = Infinity;
    let bestPt: THREE.Vector3 | null = null;

    for (let dz = -0.2; dz <= 0.2; dz += 0.01) {
      const sampleZ = curr.z + dz;
      // 保持在前/后体表半球，防止跨越体轴穿透到另一侧
      if (surface === 'front' && sampleZ < -0.05) continue;
      if (surface === 'back' && sampleZ > 0.05) continue;

      bvh.closestPointToPoint(new THREE.Vector3(nextX, pos.y, sampleZ), targetObj);
      const p = targetObj.point.clone();
      if (surface === 'front' && p.z < -0.05) continue;
      if (surface === 'back' && p.z > 0.05) continue;

      const err = Math.hypot(p.x - nextX, (p.y - pos.y) * 2.0);
      if (err < bestDist) {
        bestDist = err;
        bestPt = p;
      }
    }

    if (!bestPt || Math.abs(bestPt.x - curr.x) < 0.0005) {
      break;
    }
    curr = bestPt;
    rawPoints.push(curr.clone());
  }

  // 反转为「正中线 → 穴位」
  rawPoints.reverse();
  rawPoints[0]!.x = 0; // 首点正中线
  rawPoints[rawPoints.length - 1]!.copy(pos); // 末点穴位

  if (rawPoints.length < 3) return null;

  // CatmullRom 平滑、约 0.01 等距重采样、外移 0.005 贴面
  const curve = new THREE.CatmullRomCurve3(rawPoints, false, 'centripetal', 0.5);
  const totalLen = curve.getLength();
  const numSteps = Math.max(3, Math.ceil(totalLen / 0.01));

  const guidePoints: Vec3[] = [];
  const guideVecs: THREE.Vector3[] = [];

  for (let s = 0; s <= numSteps; s++) {
    const u = s / numSteps;
    const ptOnCurve = curve.getPointAt(u);
    // 强制首点 x=0，末点 x=pos.x
    if (s === 0) ptOnCurve.x = 0;
    if (s === numSteps) ptOnCurve.copy(pos);

    const proj = projectToSurface(ptOnCurve, 0.005);
    if (s === 0) proj.point.x = 0;

    guidePoints.push(v3ToArr(proj.point));
    guideVecs.push(proj.point);
  }

  // Ticks 刻度点：按水平 x 投影把「正中线到穴位」等分为 N 份，取第 1...floor(N) 个分界点
  const x0 = guideVecs[0]!.x; // 0
  const x1 = guideVecs[guideVecs.length - 1]!.x; // pos.x
  const numTicks = Math.floor(cun);
  const ticks: Vec3[] = [];

  for (let t = 1; t <= numTicks; t++) {
    const targetX = x0 + (x1 - x0) * (t / cun);
    let tickPt: THREE.Vector3 | null = null;
    for (let i = 0; i < guideVecs.length - 1; i++) {
      const pa = guideVecs[i]!;
      const pb = guideVecs[i + 1]!;
      if ((pa.x <= targetX && pb.x >= targetX) || (pa.x >= targetX && pb.x <= targetX)) {
        const denom = pb.x - pa.x;
        const frac = Math.abs(denom) < 1e-6 ? 0 : (targetX - pa.x) / denom;
        tickPt = new THREE.Vector3().lerpVectors(pa, pb, frac);
        break;
      }
    }
    if (!tickPt) tickPt = guideVecs[guideVecs.length - 1]!.clone();
    ticks.push(v3ToArr(tickPt));
  }

  return {
    kind: 'midline-offset',
    surface,
    cun,
    points: guidePoints,
    ticks,
  };
}

async function main() {
  const ymlPath = new URL('source/atlas.yml', root).pathname;
  const internalPath = new URL('source/internal-routes.json', root).pathname;
  const pinyinPath = new URL('source/pinyin.json', root).pathname;
  const glbPath = new URL('assets/models/body.glb', root).pathname;
  const outputPath = new URL('dist/atlas.json', root).pathname;

  console.log('读取原始输入数据...');
  const raw = loadYaml(readFileSync(ymlPath, 'utf8')) as RawAtlas;
  const internal = JSON.parse(readFileSync(internalPath, 'utf8')) as Record<string, InternalRoute>;
  const pinyin: PinyinData = existsSync(pinyinPath)
    ? JSON.parse(readFileSync(pinyinPath, 'utf8'))
    : {};

  console.log('加载人体表面模型并构建 BVH 加速结构...');
  const { geom, mesh, bvh, transformedPos, transformedNorm, indArr, modelMeta } =
    await loadBodyMesh(glbPath);
  const projectToSurface = createProjector(bvh, transformedPos, transformedNorm, indArr);
  const findView = createViewFinder(mesh, bvh, projectToSurface);

  console.log('处理经络路线与穴位坐标...');
  const orderedMeridians = [
    ...TOUR_MERIDIAN_IDS.map((id) => raw.meridians.find((m) => m.id === id)!),
    ...raw.meridians.filter((m) => !(TOUR_MERIDIAN_IDS as readonly string[]).includes(m.id)),
  ];

  const points: Record<string, AtlasPoint> = {};
  const failedViews: string[] = [];
  let totalPointsCount = 0;

  // 记录法向修正与放宽清单
  interface NormalFixRecord {
    id: string;
    idx: number;
    hitDist: number;
    threshold: number;
    oldNorm: Vec3;
    newNorm: Vec3;
  }
  interface NormalRelaxRecord {
    id: string;
    idx: number;
    hitDist: number;
    loc: string;
  }
  const normalFixes: NormalFixRecord[] = [];
  const normalRelaxations: NormalRelaxRecord[] = [];
  const headPointDisplacements: { id: string; idx: number; dist: number }[] = [];

  const ray = new THREE.Ray();

  // 1. 预处理全部穴位的基础坐标、法线（含构建期法向自检与修正）与机位
  for (const m of orderedMeridians) {
    const rawPoints = m.points ?? [];
    rawPoints.forEach((p, index) => {
      totalPointsCount++;
      const number = Number(/\d+$/.exec(p.id)?.[0]);
      const bladderBranch =
        m.id === 'bl'
          ? number >= 11 && number <= 30
            ? 'inner'
            : number >= 41 && number <= 54
              ? 'outer'
              : undefined
          : undefined;

      const region = p.location.split(/[，,]/)[0] ?? '';
      const positions: Vec3[] = [];
      const normals: Vec3[] = [];
      const views: CameraView[] = [];

      p.positions.forEach((rawPos, posIdx) => {
        // 投影至体表并偏移 0.004
        const rawV = new THREE.Vector3(...rawPos);
        const proj = projectToSurface(rawV, 0.004);
        const ptArr = v3ToArr(proj.point);

        // 检查原始位置位移
        const hitSurf = bvh.closestPointToPoint(rawV);
        const dispDist = hitSurf ? rawV.distanceTo(hitSurf.point) : 0;
        if (dispDist > 0.02) {
          headPointDisplacements.push({ id: p.id, idx: posIdx, dist: dispDist });
        }

        // 构建期法向自检：从 pos + normal*0.01 沿 normal 发射射线
        let normalVec = proj.normal.clone();
        const isRelaxed = /耳|手|掌|指|足|趾|肩|腋/.test(p.location);
        const threshold = isRelaxed ? 0.04 : 0.15;

        ray.origin.copy(proj.point).addScaledVector(normalVec, 0.01);
        ray.direction.copy(normalVec);
        const rayHit = bvh.raycastFirst(ray);

        if (rayHit && rayHit.distance <= threshold) {
          // 法向朝内或被自身凹面遮挡，重新基于邻域面法向估计外向法向
          const oldNormArr = v3ToArr(normalVec);
          normalVec = estimateOutwardNormal(proj.point, bvh, transformedPos, indArr);
          const newNormArr = v3ToArr(normalVec);
          normalFixes.push({
            id: p.id,
            idx: posIdx,
            hitDist: rayHit.distance,
            threshold,
            oldNorm: oldNormArr,
            newNorm: newNormArr,
          });
        } else if (rayHit && rayHit.distance <= 0.15 && isRelaxed) {
          normalRelaxations.push({
            id: p.id,
            idx: posIdx,
            hitDist: rayHit.distance,
            loc: p.location,
          });
        }

        const normArr = v3ToArr(normalVec);
        positions.push(ptArr);
        normals.push(normArr);

        const view = findView(proj.point, normalVec, region);
        if (!view) {
          failedViews.push(`${p.id} pos[${posIdx}] (${region})`);
        } else {
          views.push(view);
        }
      });

      points[p.id] = {
        id: p.id,
        name: p.name,
        pinyin: pinyin.points?.[p.id] ?? '',
        meridianId: m.id,
        order: index + 1,
        location: p.location,
        region,
        positions,
        normals,
        views,
        anchors: positions.map(() => null),
        guides: positions.map(() => null),
        ...(bladderBranch ? { bladderBranch } : {}),
        source: p.source,
        status: p.status,
      };
    });
  }

  // 2. 处理经脉路线，并执行 E1（路线锚点求解）
  const anchorStats: {
    meridianId: string;
    totalPoints: number;
    leftAnchors: number;
    rightAnchors: number;
    coveragePct: number;
    adjacentPairsSamePath: number;
    monotonicViolations: number;
  }[] = [];

  const tourAnchorErrors: string[] = [];
  const meridians: Meridian[] = orderedMeridians.map((m) => {
    const meta = MERIDIAN_META[m.id];
    if (!meta) throw new Error(`Missing meridian meta palette for: ${m.id}`);

    const rawPaths = m.paths ?? [];
    const processedPaths = rawPaths.map((path) => {
      const resampled = resampleAndProjectCurve(path, projectToSurface, 0.02, 0.006);
      return {
        points: resampled,
        side: pathSide(resampled),
      };
    });

    const paths: MeridianPath[] = processedPaths.map((p) => ({
      points: p.points.map((pt) => v3ToArr(pt)),
      side: p.side,
    }));

    // E1 路线锚点求解（仅十二正经与任督中线穴，奇经引用穴不生成）
    const rawPoints = m.points ?? [];
    const pointIds = rawPoints.map((p) => p.id);

    if (m.category === 'regular') {
      const leftPaths = processedPaths
        .map((p, idx) => ({ idx, side: p.side }))
        .filter((p) => p.side === 'left')
        .map((p) => p.idx);
      const rightPaths = processedPaths
        .map((p, idx) => ({ idx, side: p.side }))
        .filter((p) => p.side === 'right')
        .map((p) => p.idx);

      const leftAnchors = solveAnchorsForMeridian(pointIds, 0, leftPaths, processedPaths, points);
      const rightAnchors = solveAnchorsForMeridian(pointIds, 1, rightPaths, processedPaths, points);

      let pairs = 0;
      let violations = 0;

      pointIds.forEach((pid, i) => {
        const pt = points[pid]!;
        pt.anchors[0] = leftAnchors[i] ?? null;
        pt.anchors[1] = rightAnchors[i] ?? null;

        if (i > 0) {
          // 检查单调性
          const prevL = leftAnchors[i - 1];
          const currL = leftAnchors[i];
          if (prevL && currL) {
            if (currL.pathIndex === prevL.pathIndex) pairs++;
            if (
              currL.pathIndex < prevL.pathIndex ||
              (currL.pathIndex === prevL.pathIndex && currL.vertex < prevL.vertex)
            ) {
              violations++;
            }
          }

          const prevR = rightAnchors[i - 1];
          const currR = rightAnchors[i];
          if (prevR && currR) {
            if (currR.pathIndex === prevR.pathIndex) pairs++;
            if (
              currR.pathIndex < prevR.pathIndex ||
              (currR.pathIndex === prevR.pathIndex && currR.vertex < prevR.vertex)
            ) {
              violations++;
            }
          }
        }
      });

      const coveredL = leftAnchors.filter(Boolean).length;
      const coveredR = rightAnchors.filter(Boolean).length;
      const totalPossible = pointIds.length * 2;
      anchorStats.push({
        meridianId: m.id,
        totalPoints: pointIds.length,
        leftAnchors: coveredL,
        rightAnchors: coveredR,
        coveragePct: round4(((coveredL + coveredR) / totalPossible) * 100),
        adjacentPairsSamePath: pairs,
        monotonicViolations: violations,
      });
    } else if (m.id === 'cv' || m.id === 'gv') {
      const midlinePaths = processedPaths
        .map((p, idx) => ({ idx, side: p.side }))
        .filter((p) => p.side === 'midline')
        .map((p) => p.idx);

      const midlineAnchors = solveAnchorsForMeridian(
        pointIds,
        0,
        midlinePaths,
        processedPaths,
        points
      );

      let pairs = 0;
      let violations = 0;

      pointIds.forEach((pid, i) => {
        const pt = points[pid]!;
        pt.anchors[0] = midlineAnchors[i] ?? null;

        if (i > 0) {
          const prev = midlineAnchors[i - 1];
          const curr = midlineAnchors[i];
          if (prev && curr) {
            if (curr.pathIndex === prev.pathIndex) pairs++;
            if (
              curr.pathIndex < prev.pathIndex ||
              (curr.pathIndex === prev.pathIndex && curr.vertex < prev.vertex)
            ) {
              violations++;
            }
          }
        }
      });

      const covered = midlineAnchors.filter(Boolean).length;
      anchorStats.push({
        meridianId: m.id,
        totalPoints: pointIds.length,
        leftAnchors: covered,
        rightAnchors: 0,
        coveragePct: round4((covered / pointIds.length) * 100),
        adjacentPairsSamePath: pairs,
        monotonicViolations: violations,
      });
    }

    // 奇经循经穴：在本脉自己的路线上求锚点（穴位归属其他经，不能用其本经锚点）
    let tourAnchors: Array<Array<PathAnchor | null>> | undefined;
    if (m.tour_points?.length) {
      for (const id of m.tour_points) if (!points[id]) throw new Error(`${m.id} tour_points 引用了不存在的穴位 ${id}`);
      const sidePaths = (side: MeridianPath['side']) =>
        processedPaths.map((p, idx) => ({ idx, side: p.side })).filter((p) => p.side === side).map((p) => p.idx);
      const left = solveAnchorsForMeridian(m.tour_points, 0, sidePaths('left'), processedPaths, points);
      const right = solveAnchorsForMeridian(m.tour_points, 1, sidePaths('right'), processedPaths, points);
      tourAnchors = m.tour_points.map((_, i) => [left[i] ?? null, right[i] ?? null]);
      const covered = tourAnchors.flat().filter(Boolean).length;
      let pairs = 0;
      for (let i = 1; i < tourAnchors.length; i++) {
        for (const s of [0, 1]) if (tourAnchors[i]![s] && tourAnchors[i - 1]![s]?.pathIndex === tourAnchors[i]![s]!.pathIndex) pairs++;
      }
      anchorStats.push({
        meridianId: m.id,
        totalPoints: m.tour_points.length,
        leftAnchors: left.filter(Boolean).length,
        rightAnchors: right.filter(Boolean).length,
        coveragePct: round4((covered / (m.tour_points.length * 2)) * 100),
        adjacentPairsSamePath: pairs,
        monotonicViolations: 0,
      });
      if (covered !== m.tour_points.length * 2) tourAnchorErrors.push(`${m.id} 循经锚点覆盖 ${covered}/${m.tour_points.length * 2}`);
    }

    // 膀胱经 branchSegments
    const branchSegments: BranchSegment[] = [];
    if (m.id === 'bl') {
      const candidates: [BranchSegment['branch'], string, string, number][] = [
        ['inner', 'BL11', 'BL30', 0],
        ['outer', 'BL41', 'BL54', 1],
      ];

      for (const [branch, from, to, targetPi] of candidates) {
        for (const side of ['left', 'right'] as Side[]) {
          const si = side === 'left' ? 0 : 1;
          const fromPt = points[from]!.positions[si]!;
          const toPt = points[to]!.positions[si]!;

          let matched = false;
          processedPaths.forEach((path, pathIndex) => {
            if (path.side !== side) return;
            const isTarget = side === 'left' ? pathIndex === targetPi : pathIndex === targetPi + 2;
            if (!isTarget) return;

            const s = nearestOnPath(path.points, fromPt, 0.08);
            const e = nearestOnPath(path.points, toPt, 0.08);
            if (s < 0 || e < 0) {
              throw new Error(
                `Bladder branch segment ${branch} (${side}) anchor distance > 0.08! s=${s}, e=${e}`
              );
            }
            branchSegments.push({
              branch,
              pathIndex,
              start: Math.min(s, e),
              end: Math.max(s, e),
            });
            matched = true;
          });
          if (!matched) {
            throw new Error(`Could not find path for Bladder branch ${branch} on ${side}`);
          }
        }
      }
    }

    return {
      id: m.id,
      code: m.code,
      name: m.name,
      pinyin: pinyin.meridians?.[m.id] ?? '',
      category: m.category,
      element: meta.element,
      yinyang: meta.yinyang,
      color: meta.color,
      paths,
      pointIds: rawPoints.map((p) => p.id),
      pointRefs: m.point_refs ?? [],
      ...(m.tour_points?.length ? { tourPointIds: m.tour_points, tourAnchors } : {}),
      branchSegments,
      ...(internal[m.id] ? { internal: internal[m.id] } : {}),
      routeSource: m.route_source,
    };
  });

  // 3. 执行 E2（取穴参照量尺构建）
  console.log('生成取穴参照量尺 (E2 Measure Guides)...');
  let totalGuidesGenerated = 0;
  const guideValidationErrors: string[] = [];
  const skippedGuidePoints: { id: string; name: string; cun: number; reason: string }[] = [];

  for (const pt of Object.values(points)) {
    const loc = pt.location || '';
    if (!loc.includes('旁开')) continue;

    const match = loc.match(/旁开\s*([0-9.]+)\s*B-cun/);
    if (!match) continue;
    const cun = parseFloat(match[1]!);

    // 【surface 由原文参照决定，不由法向/z 决定】
    // 前正中线/脐/胸骨/前发际/神庭 → front；后正中线/棘突/骶正中嵴/尾骨/后发际/枕外隆凸 → back
    let refSurface: 'front' | 'back' | null = null;
    if (/前正中线|脐|胸骨|前发际|神庭/.test(loc)) {
      refSurface = 'front';
    } else if (/后正中线|棘突|骶正中嵴|尾骨|后发际|枕外隆凸/.test(loc)) {
      refSurface = 'back';
    }

    const pos0 = pt.positions[0]!;
    const norm0 = pt.normals[0]!;

    let skipReason: string | null = null;
    if (!refSurface) {
      skipReason = '未匹配到明确的正中线参照物';
    } else if (refSurface === 'front' && pos0[2] < -0.05) {
      skipReason = `front 参照但 z < -0.05 (${pos0[2].toFixed(3)})，位置与 surface 矛盾`;
    } else if (refSurface === 'back' && pos0[2] > 0.05) {
      skipReason = `back 参照但 z > 0.05 (${pos0[2].toFixed(3)})，位置与 surface 矛盾`;
    } else if (pos0[1] > 2.6 && Math.abs(norm0[1]) > 0.65) {
      // 头顶面近水平：水平量尺会横切颅顶，没有取穴意义（额部、枕部仍生成）
      skipReason = `头顶 |normal.y| > 0.65 (${Math.abs(norm0[1]).toFixed(3)})，水平量尺横切颅顶无意义`;
    }

    if (skipReason) {
      skippedGuidePoints.push({ id: pt.id, name: pt.name, cun, reason: skipReason });
      continue;
    }

    for (let sideIdx = 0; sideIdx < pt.positions.length; sideIdx++) {
      const guide = buildGuideForPoint(pt, sideIdx, cun, refSurface!, bvh, projectToSurface);
      if (guide) {
        pt.guides[sideIdx] = guide;
        totalGuidesGenerated++;

        // 校验指南
        const first = guide.points[0]!;
        const last = guide.points[guide.points.length - 1]!;
        const pos = pt.positions[sideIdx]!;

        if (Math.abs(first[0]) >= 0.005) {
          guideValidationErrors.push(`${pt.id}[${sideIdx}] 首点 |x| >= 0.005 (${first[0]})`);
        }
        const dLast = Math.hypot(last[0] - pos[0], last[1] - pos[1], last[2] - pos[2]);
        if (dLast >= 0.01) {
          guideValidationErrors.push(`${pt.id}[${sideIdx}] 末点与穴位距离 >= 0.01 (${dLast})`);
        }
        if (guide.points.length < 3) {
          guideValidationErrors.push(`${pt.id}[${sideIdx}] 顶点数 < 3 (${guide.points.length})`);
        }
        if (guide.ticks.length !== Math.floor(cun)) {
          guideValidationErrors.push(
            `${pt.id}[${sideIdx}] ticks 数 != floor(cun) (${guide.ticks.length} vs ${Math.floor(cun)})`
          );
        }
      } else {
        guideValidationErrors.push(`${pt.id}[${sideIdx}] 量尺生成失败 (null)`);
      }
    }
  }

  const tourStops = TOUR_MERIDIAN_IDS.flatMap((id) => meridians.find((m) => m.id === id)!.pointIds);

  const atlasData: AtlasData = {
    version: 1,
    disclaimer: raw.disclaimer,
    sources: raw.sources,
    meridians,
    points,
    tour: tourStops,
    model: modelMeta,
  };

  // 校验报告与统计
  const errors: string[] = [];

  if (totalPointsCount !== 361) {
    errors.push(`Points count expected 361, got ${totalPointsCount}`);
  }
  if (tourStops.length !== 309) {
    errors.push(`Tour stops expected 309, got ${tourStops.length}`);
  }
  if (meridians.length !== 20) {
    errors.push(`Meridians count expected 20, got ${meridians.length}`);
  }
  if (failedViews.length > 0) {
    errors.push(`Camera views occluded or failed for: ${failedViews.join(', ')}`);
  }
  if (tourAnchorErrors.length > 0) {
    errors.push(`Extraordinary tour anchors incomplete: ${tourAnchorErrors.join('; ')}`);
  }
  if (guideValidationErrors.length > 0) {
    errors.push(`Guide validation failed:\n  ${guideValidationErrors.join('\n  ')}`);
  }

  // 检查 NaN、法向单位长度、顶点离面距离
  let hasNaN = false;
  let nonUnitNormals = 0;
  const pathDistances: number[] = [];

  const checkVec3 = (v: Vec3) => {
    if (v.some((val) => Number.isNaN(val) || !Number.isFinite(val))) hasNaN = true;
  };

  for (const pt of Object.values(points)) {
    pt.positions.forEach(checkVec3);
    pt.normals.forEach((n) => {
      checkVec3(n);
      const len = Math.hypot(...n);
      if (Math.abs(len - 1.0) > 0.01) {
        nonUnitNormals++;
      }
    });
    pt.views.forEach((v) => {
      checkVec3(v.position);
      checkVec3(v.target);
    });
    pt.guides.forEach((g) => {
      if (g) {
        g.points.forEach(checkVec3);
        g.ticks.forEach(checkVec3);
      }
    });
  }

  interface PathMidpointStat {
    meridian: string;
    pathIndex: number;
    medianMidpointDist: number;
    maxMidpointDist: number;
    exceedingCount: number;
  }
  const allMidpointDists: number[] = [];
  const pathStats: PathMidpointStat[] = [];
  let totalExceeding003 = 0;

  for (const m of meridians) {
    m.paths.forEach((p, pIdx) => {
      const midDists: number[] = [];
      for (let i = 0; i < p.points.length; i++) {
        const pt = p.points[i]!;
        checkVec3(pt);
        const v = new THREE.Vector3(...pt);
        const hit = bvh.closestPointToPoint(v);
        if (hit) {
          pathDistances.push(v.distanceTo(hit.point));
        }

        if (i < p.points.length - 1) {
          const nextPt = p.points[i + 1]!;
          const mid = new THREE.Vector3(
            (pt[0] + nextPt[0]) / 2,
            (pt[1] + nextPt[1]) / 2,
            (pt[2] + nextPt[2]) / 2
          );
          const hitMid = bvh.closestPointToPoint(mid);
          if (hitMid) {
            const dist = mid.distanceTo(hitMid.point);
            midDists.push(dist);
            allMidpointDists.push(dist);
            if (dist > 0.03) {
              totalExceeding003++;
            }
          }
        }
      }

      midDists.sort((a, b) => a - b);
      const medianMid = midDists[Math.floor(midDists.length / 2)] ?? 0;
      const maxMid = midDists[midDists.length - 1] ?? 0;
      const exceeding = midDists.filter((d) => d > 0.03).length;
      pathStats.push({
        meridian: m.id,
        pathIndex: pIdx,
        medianMidpointDist: medianMid,
        maxMidpointDist: maxMid,
        exceedingCount: exceeding,
      });
    });
  }

  if (hasNaN) {
    errors.push('Found NaN or non-finite numbers in output dataset');
  }
  if (nonUnitNormals > 0) {
    errors.push(`Found ${nonUnitNormals} non-unit normal vectors`);
  }

  pathDistances.sort((a, b) => a - b);
  const medianDist = pathDistances[Math.floor(pathDistances.length / 2)] ?? 0;
  const maxDist = pathDistances[pathDistances.length - 1] ?? 0;

  allMidpointDists.sort((a, b) => a - b);
  const medianMidpointAll = allMidpointDists[Math.floor(allMidpointDists.length / 2)] ?? 0;
  const maxMidpointAll = allMidpointDists[allMidpointDists.length - 1] ?? 0;

  pathStats.sort((a, b) => b.maxMidpointDist - a.maxMidpointDist);
  const top5Paths = pathStats.slice(0, 5);

  console.log('================ 数据构建校验报告 ================');
  console.log(`- 穴位总数: ${totalPointsCount} (预期 361)`);
  console.log(`- 循经穴位数: ${tourStops.length} (预期 309)`);
  console.log(`- 经脉数量: ${meridians.length} (预期 20)`);
  console.log(
    `- 膀胱经 branchSegments: ${meridians.find((m) => m.id === 'bl')?.branchSegments.length} 段 (预期 4)`
  );
  console.log(`- 数值健全性: ${hasNaN ? 'FAIL (包含 NaN/Inf)' : 'PASS (无 NaN)'}`);
  console.log(
    `- 法向单位长度: ${nonUnitNormals === 0 ? 'PASS (全部为单位长度)' : `FAIL (${nonUnitNormals} 个非单位向量)`}`
  );
  console.log(
    `- 穴位机位遮挡与安全距离 (≥0.35): ${failedViews.length === 0 ? 'PASS (全部机位无遮挡且在体外安全区)' : `FAIL (${failedViews.length} 个穴位机位不合规)`}`
  );
  console.log(`- 路线顶点离面距离: 中位数 = ${round4(medianDist)}, 最大 = ${round4(maxDist)} (目标外移 0.006)`);
  console.log(`- 路线中点离面距离: 中位数 = ${round4(medianMidpointAll)}, 最大 = ${round4(maxMidpointAll)}`);
  console.log(`- 中点离面 > 0.03 的采样点数: ${totalExceeding003} 个`);
  console.log('- 中点离面距离最大的 5 条路线:');
  top5Paths.forEach((p, idx) => {
    console.log(
      `  ${idx + 1}. 经脉: ${p.meridian.toUpperCase()} (路线索引 ${p.pathIndex}), 中位数 = ${round4(p.medianMidpointDist)}, 最大 = ${round4(p.maxMidpointDist)}, >0.03点数 = ${p.exceedingCount}`
    );
  });
  console.log(`- 路线总数: ${meridians.reduce((acc, m) => acc + m.paths.length, 0)} 条, 路线顶点总数: ${pathDistances.length}`);

  console.log('\n--- 构建期穴位法向与位置自检 ---');
  console.log(`- 头面部与全穴体表投影位移 > 0.02: ${headPointDisplacements.length} 个`);
  console.log(`- 法向朝内或遮挡修正点数: ${normalFixes.length} 个`);
  normalFixes.forEach((f) => {
    console.log(
      `  * ${f.id}[${f.idx}]: 前向命中遮挡距离 = ${f.hitDist.toFixed(4)}m (阈值 ${f.threshold}m) | 旧法向: [${f.oldNorm.join(', ')}] -> 新法向: [${f.newNorm.join(', ')}]`
    );
  });
  console.log(`- 局部凹陷放宽检测穴位点数: ${normalRelaxations.length} 个 (耳/手/足/肩/腋阈值 0.04m)`);
  normalRelaxations.forEach((r) => {
    console.log(`  * ${r.id}[${r.idx}]: 命中遮挡距离 = ${r.hitDist.toFixed(4)}m | 区域: ${r.loc.split(/[，,]/)[0]}`);
  });

  console.log('\n--- E1 路线锚点统计 (Path Anchors) ---');
  let totalViolations = 0;
  anchorStats.forEach((s) => {
    totalViolations += s.monotonicViolations;
    console.log(
      `  [${s.meridianId.toUpperCase().padEnd(4)}] 覆盖率: ${s.coveragePct}% (${s.leftAnchors + s.rightAnchors}/${s.meridianId === 'cv' || s.meridianId === 'gv' ? s.totalPoints : s.totalPoints * 2}) | 同线相邻穴对: ${s.adjacentPairsSamePath} | 违反单调对数: ${s.monotonicViolations}`
    );
  });
  console.log(`- 锚点违反单调总对数: ${totalViolations} (必须为 0)`);

  console.log('\n--- E2 取穴参照量尺统计 (Measure Guides) ---');
  console.log(`- 旁开穴位生成量尺数: ${totalGuidesGenerated} 根`);
  console.log(`- 跳过旁开穴位数: ${skippedGuidePoints.length} 个 (颅顶/与 surface 矛盾)`);
  skippedGuidePoints.forEach((s) => {
    console.log(`  * ${s.id} (${s.name}, 旁开 ${s.cun} 寸): ${s.reason}`);
  });
  console.log(`- 量尺几何校验: ${guideValidationErrors.length === 0 ? 'PASS (首点在正中线、末点在穴位、ticks 匹配、折线光顺)' : 'FAIL'}`);
  console.log('==================================================');

  if (errors.length > 0) {
    console.error('构建失败，发现以下错误:');
    errors.forEach((e) => console.error(`  - ${e}`));
    process.exit(1);
  }

  writeFileSync(outputPath, JSON.stringify(atlasData, null, 2), 'utf8');
  console.log(`\n构建成功！输出文件已写入: ${outputPath}`);
}

main().catch((err) => {
  console.error('构建过程异常退出:', err);
  process.exit(1);
});
