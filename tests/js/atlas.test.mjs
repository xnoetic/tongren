import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { searchPoints, getMeridianPointIds, sideIndex } from '../../src/query.ts';
import { meridianColor, MERIDIAN_META } from '../../src/palette.ts';
import { buildStepRouteOverlay, LANDMARKS, resolveStepAnchor } from '../../src/landmarks.ts';
import { createTourState, updateTour, ringFraction } from '../../src/tour.ts';
import { pitchForMeridian } from '../../src/audio/chime.ts';
import { pitchFor, VoiceDebounceScheduler } from '../../src/audio/model.ts';
import { computeCardPlacement, computeViewOffset, facesCamera, pickClosestPoint, placeLabel } from '../../src/engine/math.ts';
import { resolveTcmNode, nodeCentroid, specNeedsTcmData } from '../../src/tcm.ts';
import { restingOpacity } from '../../src/solidity.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const atlasPath = resolve(root, 'dist/atlas.json');
const tcmPath = resolve(root, 'dist/atlas-tcm.json');
const data = JSON.parse(readFileSync(atlasPath, 'utf8'));
const tcm = JSON.parse(readFileSync(tcmPath, 'utf8'));

test('dist/atlas.json 包含完整 20 条经脉、361 穴位与 309 循经序列', () => {
  assert.equal(data.meridians.length, 20);
  assert.equal(Object.keys(data.points).length, 361);
  assert.equal(data.tour.length, 309);
  for (const id of ['lu', 'li', 'st', 'sp', 'ht', 'si', 'bl', 'ki', 'pc', 'te', 'gb', 'lr', 'cv', 'gv', 'chong', 'dai', 'yinqiao', 'yangqiao', 'yinwei', 'yangwei']) {
    assert.ok(data.meridians.some((m) => m.id === id), `缺少经脉 ${id}`);
    assert.ok(MERIDIAN_META[id], `MERIDIAN_META 缺少经脉 ${id}`);
  }
});

test('穴位搜索支持 WHO 编号、中文名与去声调拼音', () => {
  assert.equal(searchPoints(data, 'ST36')[0]?.id, 'ST36');
  assert.equal(searchPoints(data, '足三里')[0]?.id, 'ST36');
  assert.equal(searchPoints(data, 'zusanli')[0]?.id, 'ST36');
  assert.equal(searchPoints(data, '中府')[0]?.id, 'LU1');
  assert.equal(searchPoints(data, '').length, 0);
});

test('明暗主题经脉调色表全覆盖 20 条经脉且明暗区分', () => {
  for (const m of data.meridians) {
    const dark = meridianColor(m.id, 'dark');
    const light = meridianColor(m.id, 'light');
    assert.match(dark, /^#[0-9a-f]{6}$/i);
    assert.match(light, /^#[0-9a-f]{6}$/i);
    assert.notEqual(dark, light, `${m.id} 明暗主题应有各自调色`);
    assert.ok(getMeridianPointIds(m).length > 0);
  }
});

test('丹道与中医受控关窍字典均可正确解析坐标与机位，并生成闭环河车路线', () => {
  for (const [id, lm] of Object.entries(LANDMARKS)) {
    const anchor = resolveStepAnchor(data, { label: lm.name, landmark: id }, 'left');
    assert.ok(anchor, `关窍 ${id} 解析失败`);
    assert.equal(anchor.position.length, 3);
    assert.equal(anchor.view.position.length, 3);
    assert.equal(anchor.view.target.length, 3);
  }

  const renduSteps = [
    { id: 'd', label: '下丹田', landmark: 'lower-dantian' },
    { id: 'w', label: '尾闾关', landmark: 'weilv' },
    { id: 'j', label: '夹脊关', landmark: 'jiaji' },
    { id: 'n', label: '泥丸宫', landmark: 'niwan' },
  ];
  const { overlay, stepToStation } = buildStepRouteOverlay(data, renduSteps, 'left', {
    color: '#e8c66a',
    style: 'flow',
    loop: true,
  });
  assert.ok(overlay);
  assert.equal(overlay.stations.length, 4);
  assert.equal(overlay.links.length, 4, 'loop=true 应首尾闭合为 4 段');
  assert.equal(stepToStation.size, 4);
});

test('循经状态机、五声音阶映射与语音去抖调度器正确', () => {
  let st = createTourState(10);
  st = updateTour(st, { type: 'PLAY' }, 3);
  assert.equal(st.status, 'playing');
  st = updateTour(st, { type: 'TICK', elapsedMs: 10000 }, 3);
  assert.equal(st.index, 1);
  st = updateTour(st, { type: 'TICK', elapsedMs: 10000 }, 3);
  assert.equal(st.index, 2);
  st = updateTour(st, { type: 'TICK', elapsedMs: 10000 }, 3);
  assert.equal(st.status, 'completed');
  assert.equal(ringFraction(5000, 10), 0.5);

  const lu = data.meridians.find((m) => m.id === 'lu');
  const li = data.meridians.find((m) => m.id === 'li');
  assert.equal(pitchForMeridian(lu), pitchFor(lu));
  assert.ok(pitchForMeridian(li) > pitchForMeridian(lu), '阳经频率应高于同五行阴经');

  const sched = new VoiceDebounceScheduler(50);
  const fired = [];
  const first = sched.schedule('LU1', 1000, (pid) => fired.push(pid));
  assert.equal(first.isDebounced, false);
  assert.deepEqual(fired, ['LU1']);
  const second = sched.schedule('LU2', 1010, (pid) => fired.push(pid));
  assert.equal(second.isDebounced, true);
  sched.cancel();
});

test('3D 拾取优先非遮挡穴位、卡片避让不出安全视口', () => {
  const hit = pickClosestPoint(100, 100, [
    { id: 'A', side: 'left', screenX: 101, screenY: 100, isOccluded: true },
    { id: 'B', side: 'left', screenX: 106, screenY: 100, isOccluded: false },
  ], 14);
  assert.equal(hit?.id, 'B');

  const off = computeViewOffset(1000, 800, { top: 0, right: 200, bottom: 0, left: 0 });
  assert.equal(off.x, 100);

  const card = computeCardPlacement(950, 40, 180, 70, 1000, 800, { top: 10, right: 10, bottom: 10, left: 10 });
  assert.ok(card.cardLeft >= 18 && card.cardLeft + 180 <= 982);
  assert.ok(card.cardTop >= 18 && card.cardTop + 70 <= 782);

  // 睛明在脸上：从身后看时不标，免得名字落在后颈
  const [position, normal] = [data.points.BL1.positions[0], data.points.BL1.normals[0]];
  assert.equal(facesCamera({ position, normal, kind: 'point' }, [0, 0, 12]), true);
  assert.equal(facesCamera({ position, normal, kind: 'point' }, [0, 0, -12]), false);
  // 肩峰在肩头：从身后看刚过轮廓边，圈还看得见，名字也要在
  assert.equal(facesCamera({ position: [0.72, 1.78, -0.05], normal: [0.73, 0.67, 0.14], kind: 'landmark' }, [0, 0, -12]), true);

  // 站名先放落点右上，被引线注字占了就换地方
  const place = (...taken) => placeLabel({ x: 200, y: 200 }, { width: 100, height: 30 }, { width: 400, height: 400 }, { top: 0, right: 0, bottom: 0, left: 0 }, taken);
  const upRight = { x: 214, y: 156, width: 100, height: 30 };
  const downRight = { x: 214, y: 214, width: 100, height: 30 };
  assert.deepEqual(place(), { x: 214, y: 156 });
  assert.deepEqual(place(upRight), { x: 214, y: 214 });
  assert.deepEqual(place(upRight, downRight), { x: 86, y: 156 });

  assert.equal(sideIndex(data.points.CV4, 'right'), 0, '中线穴左右共用索引 0');
  assert.equal(sideIndex(data.points.ST36, 'right'), 1, '双侧穴右侧取索引 1');
});

test('dist/atlas-tcm.json 包含完整经外奇穴、脏腑与体表骨度标志，节点解析与按需加载判断正确', () => {
  assert.equal(Object.keys(tcm.extraPoints).length, 70);
  assert.equal(Object.keys(tcm.organs).length, 27);
  assert.equal(Object.keys(tcm.anatomy).length, 44);

  const leftLi20 = resolveTcmNode(data, tcm, 'LI20', 'left');
  const oppLi20 = resolveTcmNode(data, tcm, '-LI20', 'left');
  assert.ok(leftLi20 && oppLi20);
  assert.ok(leftLi20.positions[0][0] > 0 && oppLi20.positions[0][0] < 0, '对侧 -LI20 应在另一侧');

  const ssc = resolveTcmNode(data, tcm, 'EX-SISHENCONG', 'left');
  assert.ok(ssc && ssc.positions.length === 4);
  const jiaji = resolveTcmNode(data, tcm, 'EX-XIONGJIAJI', 'left', 'both');
  assert.ok(jiaji && jiaji.positions.length === 24, '胸夹脊双侧应为 24 穴');
  assert.equal(nodeCentroid(ssc).position.length, 3);

  const fei = resolveTcmNode(data, tcm, 'ORG:fei', 'left');
  assert.ok(fei && fei.internal && fei.name === '肺');
  const qianfaji = resolveTcmNode(data, tcm, 'ANAT:qianfaji', 'left');
  assert.ok(qianfaji && !qianfaji.internal && qianfaji.positions.length === 1);

  assert.equal(specNeedsTcmData({
    meridians: ['lu'],
    steps: [{ id: 's1', label: '肺经', points: ['LU1'], detail: 'd', quote: 'q' }],
  }), false);
  assert.equal(specNeedsTcmData({
    meridians: [],
    steps: [{ id: 's1', label: '四神聪', points: ['EX-SISHENCONG'], detail: 'd', quote: 'q' }],
  }), true);
  assert.equal(specNeedsTcmData({
    meridians: [],
    steps: [{ id: 's1', label: '骨度', brackets: [{ from: 'ANAT:qianfaji', to: 'ANAT:houfaji', label: '12寸' }], detail: 'd', quote: 'q' }],
  }), true);
});

test('人偶默认有多实：写实与铜质是不透光的材料，玉质按图的种类透光', () => {
  for (const style of ['realistic', 'bronze']) {
    assert.equal(restingOpacity(style, 'meridian'), 1);
    assert.equal(restingOpacity(style, 'sinew', 0.68), 1, '0.6 以上按实心画');
    assert.equal(restingOpacity(style, 'meridian', 0.6), 1);
    assert.equal(restingOpacity(style, 'meridian', 0.4), 0.4, '写得更淡，当作有意要透');
    assert.equal(restingOpacity(style, 'meridian', 0.02), 0.15);
  }
  assert.equal(restingOpacity('jade', 'meridian', 0.72), 0.72, '玉质照写的来');
  assert.equal(restingOpacity('jade', 'meridian', 3), 1);
  assert.equal(restingOpacity('jade', 'meridian'), 0.62);
  assert.ok(restingOpacity('jade', 'divergent') < restingOpacity('jade', 'cutaneous'), '看经别要透，看皮部要实');
});
