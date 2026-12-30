// 体内循行与脏腑示意：站名和经文标签一致，说到的脏腑线确实穿到，线与脏腑都在人体以内。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { body, dist, near } from '../../scripts/data/calib/geo.ts';
import { organForm, organMesh } from '../../src/engine/organ-forms.ts';
import { throughPoints } from '../../src/engine/paths.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const atlas = JSON.parse(readFileSync(resolve(root, 'dist/atlas.json'), 'utf8'));
const tcm = JSON.parse(readFileSync(resolve(root, 'dist/atlas-tcm.json'), 'utf8'));
const branches = atlas.meridians.flatMap((m) => (m.internal?.branches ?? []).map((b) => ({ id: m.id, ...b })));

const RAYS = [[0.31, 0.2, 0.93], [-0.7, 0.1, 0.7], [0.1, -0.4, -0.9], [0.9, 0.35, -0.2], [-0.2, 0.95, 0.24]].map((d) => new THREE.Vector3(...d).normalize());
const ray = new THREE.Ray();
/** 从 p 朝几个方向数穿过体表的次数，多数为奇数即在体内 */
const inBody = (p) => RAYS.filter((d) => body.bvh.raycast(ray.set(new THREE.Vector3(...p), d), THREE.DoubleSide).length % 2 === 1).length * 2 > RAYS.length;
/** 离体表多远，在体内记 0 */
const outBy = (p) => (inBody(p) ? 0 : dist(p, near(p)));

/** 站名里提到的脏腑；排在前面的先认，「肝膈」「肺系」「胃口」这类不是脏腑本身 */
const ORGAN_OF = [
  [/大肠/, 'dachang'], [/小肠/, 'xiaochang'], [/心包/, 'xinbao'], [/肺系|心系|胃口|胃别/, null], [/肺/, 'fei'], [/心/, 'xin'],
  [/肾/, 'shen'], [/膀胱/, 'pangguang'], [/胃/, 'wei'], [/脾/, 'pi'], [/肝/, 'gan'], [/胆/, 'dan'], [/脑/, 'nao'], [/舌本/, 'sheben'],
  [/目系/, 'muxi'], [/中焦/, 'zhongjiao'], [/三焦/, 'sanjiao'], [/胸中/, 'xiongzhong'], [/膈/, 'ge'],
];
/** p 相对脏腑各叶的位置，1 为叶的边缘；成对的脏腑左右都算 */
const inLobes = (key, [x, y, z]) =>
  Math.min(...tcm.organs[key].lobes.flatMap(({ pos, radii }) => [x, -x].map((sx) => Math.hypot((sx - pos[0]) / radii[0], (y - pos[1]) / radii[1], (z - pos[2]) / radii[2]))));

test('体内循行每一站都有落点，站名照经文标签的次序', () => {
  assert.equal(branches.length, 22);
  for (const { id, label, stations, points } of branches) {
    assert.equal(stations.length, points.length, `${id} ${label} 站名与落点个数不同`);
    assert.deepEqual(stations.filter(Boolean), label.split('：')[1].split('→'), `${id} 站名与标签不符`);
  }
});

test('经文说属、络、贯到的脏腑，那一站就落在该脏腑里', () => {
  for (const { id, stations, points } of branches) {
    stations.forEach((name, i) => {
      const organ = ORGAN_OF.find(([re]) => re.test(name))?.[1];
      if (organ) assert.ok(inLobes(organ, points[i]) <= 1, `${id}「${name}」不在${tcm.organs[organ].name}内`);
    });
  }
});

test('肝、胆在右：肝经、胆经的体内段走右侧，所到脏腑与图上同侧', () => {
  for (const { id, stations, points } of branches) {
    stations.forEach((name, i) => {
      if (/肝|胆/.test(name) && !/膈/.test(name)) assert.ok(points[i][0] < 0, `${id}「${name}」应在右侧`);
      if (/脾/.test(name)) assert.ok(points[i][0] > 0, `${id}「${name}」应在左侧`);
    });
  }
});

test('体内循行的曲线不穿出体表', () => {
  for (const { id, label, points } of branches) {
    // 环唇内一支贴着口腔走，唇齿之间本来就是空的
    const most = label.includes('环唇内') ? 0.025 : 0.012;
    const curve = throughPoints(points.map((p) => new THREE.Vector3(...p)));
    const worst = Math.max(...curve.getSpacedPoints(120).map((q) => outBy(q.toArray())));
    assert.ok(worst <= most, `${id} ${label} 露出体表 ${worst.toFixed(3)}`);
  }
});

/** 口、眼、肛门处的几个开口，形体会伸进空腔 */
const AT_OPENINGS = { muxi: 0.045, sheben: 0.065, erzhong: 0.02, gang: 0.015 };

test('27 个脏腑示意的网格封闭、朝外，并且收在人体以内', () => {
  assert.equal(Object.keys(tcm.organs).length, 27);
  for (const [key, organ] of Object.entries(tcm.organs)) {
    const { positions, normals, indices } = organMesh(organForm(key, organ.lobes));
    const edges = new Map();
    let volume = 0;
    let flipped = 0;
    const [a, b, c, n] = [0, 0, 0, 0].map(() => new THREE.Vector3());
    for (let i = 0; i < indices.length; i += 3) {
      const t = [indices[i], indices[i + 1], indices[i + 2]];
      t.forEach((v, k) => {
        const edge = `${v},${t[(k + 1) % 3]}`;
        edges.set(edge, (edges.get(edge) ?? 0) + 1);
      });
      [a, b, c].forEach((v, k) => v.fromArray(positions, t[k] * 3));
      n.set(0, 0, 0);
      for (const v of t) n.x += normals[v * 3], n.y += normals[v * 3 + 1], n.z += normals[v * 3 + 2];
      volume += a.dot(b.clone().cross(c)) / 6;
      if (b.clone().sub(a).cross(c.clone().sub(a)).dot(n) < 0) flipped++;
    }
    const open = [...edges].filter(([edge, count]) => edges.get(edge.split(',').reverse().join(',')) !== count).length;
    assert.equal(open, 0, `${organ.name} 有 ${open} 条边没有合拢`);
    assert.ok(volume > 0, `${organ.name} 里外翻了`);
    assert.ok(flipped < indices.length / 3 / 100, `${organ.name} 有 ${flipped} 个面与法向相反`);

    let worst = 0;
    for (let i = 0; i < positions.length; i += 21) worst = Math.max(worst, outBy([positions[i], positions[i + 1], positions[i + 2]]));
    assert.ok(worst <= (AT_OPENINGS[key] ?? 0.006), `${organ.name} 露出体表 ${worst.toFixed(3)}`);
  }
});
