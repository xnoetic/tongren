// 贴着皮肤描线、入里描线与六经皮部分区：在真实人体网格上复核几何，不涉及绘制。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { loadBodyMesh } from '../../scripts/data/body-mesh.ts';
import { planPath, retraces, throughPoints } from '../../src/engine/paths.ts';
import { surfaceRibbon, surfaceTube } from '../../src/engine/strokes.ts';
import { SurfaceIndex } from '../../src/engine/surface.ts';
import { ZONE_MERIDIANS, zoneAt, zoneField } from '../../src/engine/zones.ts';
import { nodeCentroid, resolveTcmNode } from '../../src/tcm.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const atlas = JSON.parse(readFileSync(resolve(root, 'dist/atlas.json'), 'utf8'));
const tcm = JSON.parse(readFileSync(resolve(root, 'dist/atlas-tcm.json'), 'utf8'));
const body = await loadBodyMesh(resolve(root, 'assets/models/body.glb'));
const surface = new SurfaceIndex(body.geom, new THREE.Matrix4());

const lines = new Map();
/** 图例里写的一个节点，解析成描线用的样子 */
function node(ref) {
  const found = resolveTcmNode(atlas, tcm, ref, 'left');
  const { position, normal } = nodeCentroid(found);
  const point = atlas.points[found.id];
  const anchor = point?.anchors[point.positions.indexOf(found.positions[0])];
  const key = anchor && `${point.meridianId}:${anchor.pathIndex}`;
  if (key && !lines.has(key)) lines.set(key, atlas.meridians.find((m) => m.id === point.meridianId).paths[anchor.pathIndex].points.map((p) => new THREE.Vector3(...p)));
  return {
    id: found.id,
    position: new THREE.Vector3(...position),
    normal: new THREE.Vector3(...normal).normalize(),
    internal: found.internal,
    lobes: found.kind === 'organ' ? tcm.organs[found.id.slice(4)].lobes : undefined,
    line: key ? { points: lines.get(key), vertex: anchor.vertex } : undefined,
  };
}
const nodes = (...refs) => refs.map(node);
const offSkin = (p) => body.bvh.closestPointToPoint(p).distance;

test('两穴之间的线贴着皮肤走：绕过躯干与四肢，不悬空也不穿过去', () => {
  // 前后对穿、跨肩、绕臂、足背到踝、头侧
  for (const [a, b] of [['CV12', 'GV6'], ['ST12', 'GB21'], ['LU5', 'LI11'], ['ST42', 'BL60'], ['GB8', 'GV16'], ['SP6', 'GB39']]) {
    const [from, to] = nodes(a, b);
    const { points, normals, lengths } = surface.trace([from.position, to.position], [from.normal, to.normal]);
    assert.ok(points[0].distanceTo(from.position) < 0.012 && points.at(-1).distanceTo(to.position) < 0.012, `${a}→${b} 两端要落在穴位上`);
    assert.equal(points.length, normals.length);
    assert.equal(points.length, lengths.length);
    points.forEach((p, i) => {
      assert.ok(offSkin(p) < 0.012, `${a}→${b} 第 ${i} 点离皮肤 ${offSkin(p).toFixed(3)}`);
      if (i) assert.ok(p.distanceTo(points[i - 1]) < 0.06, `${a}→${b} 第 ${i} 点前断开`);
    });
    assert.ok(lengths.at(-1) >= from.position.distanceTo(to.position), `${a}→${b} 不该比直线还短`);
  }
});

test('线与筋束的三角面都朝外：朝里的一面会画成发黑的内壁', () => {
  const [from, to] = nodes('LI11', 'LI5');
  const path = surface.trace([from.position, to.position], [from.normal, to.normal]);
  for (const geometry of [surfaceTube(path, 0.008), surfaceRibbon(path, surface, () => 0.025)]) {
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const index = geometry.getIndex();
    let inward = 0;
    for (let i = 0; i < index.count; i += 3) {
      const t = [0, 1, 2].map((k) => index.getX(i + k));
      const [a, b, c] = t.map((v) => new THREE.Vector3().fromBufferAttribute(position, v));
      const n = t.reduce((sum, v) => sum.add(new THREE.Vector3().fromBufferAttribute(normal, v)), new THREE.Vector3());
      if (b.sub(a).cross(c.sub(a)).dot(n) < 0) inward++;
    }
    assert.equal(inward, 0, `${index.count / 3} 个面里有 ${inward} 个朝里`);
  }
});

test('同经两穴之间照经脉的走线，不另抄近路', () => {
  const [from, to] = nodes('ST36', 'ST41');
  const [run] = planPath([from, to], surface, { followLines: true });
  const line = from.line.points.slice(from.line.vertex, to.line.vertex + 1);
  for (const p of line) assert.ok(Math.min(...run.path.points.map((q) => q.distanceTo(p))) < 0.03, '应经过经脉线上的每一点');
});

test('四肢的穴位入里，先沿本经走到躯干再进去，曲线不穿出体表', () => {
  const runs = planPath(nodes('LU7', 'ORG:dachang'), surface, { followLines: true });
  assert.deepEqual(runs.map((r) => r.inner), [false, true]);
  assert.deepEqual(runs[0].nodes.map((n) => n.id), ['LU7'], '引线只认起点这一个穴');
  const normal = new THREE.Vector3();
  for (const q of runs[1].curve.getSpacedPoints(80)) {
    if (surface.depth(q, normal) < 0) assert.ok(offSkin(q) < 0.012, `体内段露出体表 ${offSkin(q).toFixed(3)}`);
  }
});

test('图例照着体内循行再描一遍的线认得出来，另起一路的络脉不会误删', () => {
  const trail = atlas.meridians.find((m) => m.id === 'lu').internal.branches.flatMap((b) => {
    const curve = throughPoints(b.points.map((p) => new THREE.Vector3(...p)));
    return curve.getSpacedPoints(Math.ceil(curve.getLength() / 0.04));
  });
  const inner = ['ORG:zhongjiao', 'ORG:dachang', 'ORG:wei', 'ORG:ge', 'ORG:fei', 'ORG:hou'];
  assert.equal(retraces(nodes(...inner, 'LU1'), trail), true);
  assert.equal(retraces(nodes(...inner.slice(0, 5), 'LI11'), trail), false, '出体表的地方不同，就不是同一条');
  assert.equal(retraces(nodes('ST36', 'ORG:yan'), trail), false);
  assert.equal(retraces(nodes('LU7', 'ORG:dachang'), trail), false);
  assert.equal(retraces(nodes('ORG:zhongjiao', 'LU1'), []), false);
});

test('六经皮部由经脉的走行分出：各经的穴位落在自己那一部，全身没有空白', () => {
  const field = zoneField(atlas, surface, body.geom.getIndex().array);
  assert.deepEqual(ZONE_MERIDIANS.map(([zone]) => zone).sort(), ['jueyin', 'shaoyang', 'shaoyin', 'taiyang', 'taiyin', 'yangming']);
  assert.equal(new Set(ZONE_MERIDIANS.flatMap(([, ids]) => ids)).size, 12, '十二正经各归一部');
  const zoneOf = ([x, y, z]) => zoneAt(field, surface.vertexAt(x, y, z));
  let own = 0;
  let all = 0;
  for (const [zone, ids] of ZONE_MERIDIANS) {
    for (const id of ids) {
      for (const pid of atlas.meridians.find((m) => m.id === id).pointIds) {
        for (const p of atlas.points[pid].positions) {
          all++;
          if (zoneOf(p) === zone) own++;
        }
      }
    }
  }
  assert.ok(own / all >= 0.98, `只有 ${own}/${all} 处穴位在本经的皮部里`);
  // 督脉随太阳，任脉随少阴
  assert.equal(zoneOf(atlas.points.GV17.positions[0]), 'taiyang');
  for (const id of ['CV12', 'CV18']) assert.equal(zoneOf(atlas.points[id].positions[0]), 'shaoyin');
  for (let v = 0; v < surface.positions.length / 3; v++) {
    const share = [0, 1, 2, 3].reduce((s, k) => s + field.a[v * 4 + k], 0) + field.b[v * 4] + field.b[v * 4 + 1];
    if (share < 240) assert.fail(`第 ${v} 个顶点不归任何一部`);
  }
});
