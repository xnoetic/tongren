// 骨度分寸回归：只用成品数据（dist/atlas.json、dist/atlas-tcm.json）和人体网格复核穴位位置，不引用标定规则。
// 每条量尺由两处体表标志和其间寸数定出 1 寸，穴位按 WHO 西太区 2008 定位原文写出离起点的寸数。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isInside, near } from '../../scripts/data/calib/geo.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const atlas = JSON.parse(readFileSync(resolve(root, 'dist/atlas.json'), 'utf8'));
const tcm = JSON.parse(readFileSync(resolve(root, 'dist/atlas-tcm.json'), 'utf8'));

const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const dist = (a, b) => Math.hypot(...sub(a, b));
const mid = (a, b) => a.map((v, i) => (v + b[i]) / 2);
const extra = (id, i = 0) => tcm.extraPoints[id].positions[i];
/** 左侧（或正中）体表点；# 开头取骨度标志，数组取两处的中点（肢体轴线） */
const at = (id) =>
  Array.isArray(id) ? mid(at(id[0]), at(id[1])) : id.startsWith('EX-') ? extra(id) : (id[0] === '#' ? tcm.anatomy[id.slice(1)] : atlas.points[id]).positions[0];
const normal = (id) => atlas.points[id].normals[0];

const ELBOW = ['PC3', 'EX-ZHOUJIAN'];
const WRIST = ['PC7', 'TE4'];
/** 臑会在肩峰角下 3 寸；肩峰角至肘尖按上臂 1 寸折算共约 13.9 寸，臑会离肘尖约 10.9 寸 */
const TE13_FROM_ELBOW = 10.9;
/**
 * 量尺：a→b 共 cun 寸，axis 给出时只量该方向（躯干、下肢近乎竖直）；origin 为起量点，缺省即 a。
 */
const RULERS = [
  { name: '胸剑联合→脐 8 寸', a: '#qigu', b: '#qizhong', cun: 8, axis: 1, points: { CV15: 1, CV14: 2, CV13: 3, CV12: 4, CV11: 5, CV10: 6, CV9: 7, KI21: 2, KI20: 3, KI19: 4, KI18: 5, KI17: 6, ST19: 2, ST20: 3, ST21: 4, ST22: 5, ST23: 6, ST24: 7, SP16: 5 } },
  { name: '脐→横骨上廉 5 寸', a: '#qizhong', b: '#henggu', cun: 5, axis: 1, points: { CV7: 1, CV6: 1.5, CV5: 2, CV4: 3, CV3: 4, CV2: 5, KI15: 1, KI14: 2, KI13: 3, KI12: 4, KI11: 5, ST26: 1, ST27: 2, ST28: 3, ST29: 4, ST30: 5, SP14: 1.3, SP13: 4.3 } },
  { name: '正中线→乳头 4 寸', a: '#qigu', b: '#rutou', cun: 4, axis: 0, points: { KI16: 0.5, KI21: 0.5, ST25: 2, ST19: 2, KI22: 2, KI26: 2, SP15: 4, SP16: 4, ST14: 4, ST18: 4 } },
  { name: '后正中线→肩胛骨内缘 3 寸', a: 'GV12', b: 'BL42', cun: 3, axis: 0, points: { BL11: 1.5, BL13: 1.5, BL17: 1.5, BL23: 1.5, BL28: 1.5, BL43: 3, BL47: 3, BL52: 3 } },
  { name: '腋前纹头水平→肘横纹 9 寸', a: '#yexia-ping', b: ELBOW, cun: 9, points: { PC2: 2, LI14: 2, LU3: 3, LU4: 4, LI13: 6 } },
  { name: '少海→极泉 9 寸', a: 'HT3', b: 'HT1', cun: 9, points: { HT2: 3 } },
  { name: '肩峰角→肘尖连线（自肘尖向上）', a: 'EX-ZHOUJIAN', b: 'TE13', cun: TE13_FROM_ELBOW, points: { TE10: 1, TE11: 2, TE12: 5 } },
  { name: '肘横纹→腕横纹 12 寸', a: ELBOW, b: WRIST, cun: 12, points: { PC4: 7, PC5: 9, PC6: 10, LU6: 5, LU7: 10.5, LU8: 11, HT4: 10.5, HT5: 11, LI10: 2, LI9: 3, LI8: 4, LI7: 7, LI6: 9, TE5: 10, TE6: 9, TE7: 9, TE8: 8, SI7: 7 } },
  { name: '肘尖下 5 寸（四渎）', a: ELBOW, b: WRIST, cun: 12, axis: 1, origin: 'EX-ZHOUJIAN', points: { TE9: 5 } },
  { name: '横骨上廉→内辅骨上廉 18 寸', a: '#henggu', b: '#neifushang', cun: 18, axis: 1, points: { LR9: 14, ST32: 12, ST33: 15, ST34: 16, SP10: 16 } },
  { name: '髀枢→腘横纹 19 寸', a: '#bishu', b: '#xishang', cun: 19, axis: 1, points: { GB32: 12 } },
  { name: '臀横纹→腘横纹 14 寸', a: '#tunhengwen', b: '#guohengwen', cun: 14, axis: 1, points: { BL37: 6 } },
  { name: '腘横纹→外踝尖 16 寸', a: '#xishang', b: '#waihuai', cun: 16, axis: 1, points: { ST40: 8, BL55: 2, BL56: 5, BL57: 8, BL58: 9, BL59: 13, GB35: 9, GB36: 9, GB37: 11, GB38: 12, GB39: 13 } },
  { name: '小腿 16 寸（自犊鼻向下）', a: '#xishang', b: '#waihuai', cun: 16, axis: 1, origin: 'ST35', points: { ST36: 3, ST37: 6, ST38: 8, ST39: 9 } },
  { name: '内辅骨下廉→内踝尖 13 寸', a: '#neifuxia', b: '#neihuai', cun: 13, axis: 1, points: { SP8: 3, LR6: 6, SP7: 7, LR5: 8, KI9: 8, SP6: 10, KI7: 11, KI8: 11 } },
];

for (const { name, a, b, cun, axis, origin = a, points } of RULERS) {
  test(`骨度：${name}`, () => {
    const ruler = sub(at(b), at(a));
    for (const [id, want] of Object.entries(points)) {
      const d = sub(at(id), at(origin));
      const got = axis === undefined ? (dot(d, ruler) / dot(ruler, ruler)) * cun : (d[axis] / ruler[axis]) * cun;
      if (process.env.CALIB_REPORT) console.log(name, id, want, got.toFixed(2));
      else assert.ok(Math.abs(got - want) <= 0.4, `${id} 应在 ${want} 寸，实为 ${got.toFixed(2)} 寸`);
    }
  });
}

test('头部督脉各穴间距与 12 寸前后发际相符', () => {
  // 相邻两穴寸数；头前部 1 寸由前发际→百会 5 寸定，头后部 1 寸由百会→后发际 7 寸定
  const front = [['#qianfaji', 'GV24', 0.5], ['GV24', 'GV23', 0.5], ['GV23', 'GV22', 1], ['GV22', 'GV21', 1.5], ['GV21', 'GV20', 1.5]];
  const back = [['GV20', 'GV19', 1.5], ['GV19', 'GV18', 1.5], ['GV18', 'GV17', 1.5], ['GV17', 'GV16', 1.5], ['GV16', 'GV15', 0.5], ['GV15', '#houfaji', 0.5]];
  for (const part of [front, back]) {
    const total = part.reduce((s, [p, q]) => s + dist(at(p), at(q)), 0);
    const cun = total / part.reduce((s, [, , n]) => s + n, 0);
    for (const [p, q, n] of part) {
      const got = dist(at(p), at(q)) / cun;
      if (process.env.CALIB_REPORT) console.log('头部', `${p}-${q}`, n, got.toFixed(2));
      else assert.ok(Math.abs(got - n) <= 0.2, `${p}→${q} 应为 ${n} 寸，实为 ${got.toFixed(2)} 寸`);
    }
  }
});

test('前臂、手足各穴落在应在的一面', () => {
  // 左臂自然下垂、掌心朝内：掌面法向 -x，背面 +x
  for (const id of ['PC4', 'PC5', 'PC6', 'PC7', 'PC8', 'HT4', 'HT5', 'HT6', 'HT7', 'HT8']) assert.ok(normal(id)[0] < 0, `${id} 应在掌侧`);
  for (const id of ['TE2', 'TE3', 'TE4', 'TE5', 'TE6', 'TE7', 'TE8', 'TE9', 'LI4']) assert.ok(normal(id)[0] > 0, `${id} 应在背侧`);
  assert.ok(dist(at('TE6'), at('TE7')) < 0.06, '会宗应紧贴支沟尺侧');
  assert.ok(normal('KI1')[1] < -0.8, '涌泉应在足底');
  for (const id of ['SP6', 'SP7', 'SP8', 'SP9', 'LR5', 'LR6', 'KI7', 'KI9']) assert.ok(normal(id)[0] < 0, `${id} 应在小腿内侧`);
  for (const id of ['GB34', 'GB35', 'GB36', 'GB37', 'GB39', 'BL58', 'BL59']) assert.ok(normal(id)[0] > 0, `${id} 应在小腿外侧`);
});

test('腕部桡动脉沟：经渠与太渊在同一条沟里，太渊比阳溪偏掌侧', () => {
  // 以腕横纹中点（大陵）为 0°，向桡侧为正，绕前臂轴线量方位
  const [elbow, wrist] = [at(ELBOW), at(WRIST)];
  const axis = sub(wrist, elbow).map((v, _, a) => v / Math.hypot(...a));
  const across = (p) => {
    const d = sub(p, wrist);
    return d.map((v, i) => v - dot(d, axis) * axis[i]);
  };
  const unit = (v) => v.map((x) => x / Math.hypot(...v));
  const front = unit(across(at('PC7')));
  const towardThumb = across(at('LI5'));
  const radial = unit(towardThumb.map((v, i) => v - dot(towardThumb, front) * front[i]));
  const azimuth = (id) => (Math.atan2(dot(across(at(id)), radial), dot(across(at(id)), front)) * 180) / Math.PI;
  const [jingqu, taiyuan, yangxi] = ['LU8', 'LU9', 'LI5'].map(azimuth);
  if (process.env.CALIB_REPORT) console.log('腕部方位', { jingqu, taiyuan, yangxi });
  assert.ok(Math.abs(taiyuan - jingqu) < 20, `太渊 ${taiyuan.toFixed(0)}°，经渠 ${jingqu.toFixed(0)}°，应在同一条沟里`);
  assert.ok(yangxi - taiyuan > 25, `太渊 ${taiyuan.toFixed(0)}°，阳溪 ${yangxi.toFixed(0)}°，太渊应在掌侧`);
});

test('指趾端、指缝、关节处的奇穴与同处十四经穴互相吻合', () => {
  assert.ok(dist(extra('EX-SHIXUAN', 2), at('PC9')) < 0.02, '十宣中指端即中冲');
  ['LU11', 'LI1', 'PC9', 'TE1', 'SI1'].forEach((id, i) => assert.ok(dist(extra('EX-SHIXUAN', i), at(id)) < 0.06, `十宣第 ${i + 1} 指应在 ${id} 同一指端`));
  ['SP1', 'ST45', null, 'GB44', 'BL67'].forEach((id, i) => id && assert.ok(dist(extra('EX-QIDUAN', i), at(id)) < 0.09, `气端第 ${i + 1} 趾应在 ${id} 同一趾端`));
  assert.ok(dist(extra('EX-BAXIE', 3), at('TE2')) < 0.03, '八邪环小指间即液门处');
  ['LR2', 'ST44', null, 'GB43'].forEach((id, i) => id && assert.ok(dist(extra('EX-BAFENG', i), at(id)) < 0.01, `八风第 ${i + 1} 趾缝即 ${id}`));
  assert.ok(dist(extra('EX-XIYAN', 0), at('ST35')) < 0.01, '外膝眼即犊鼻');
  for (const [a, b] of [[0, 1], [1, 2], [2, 3]]) {
    assert.ok(dist(extra('EX-BAXIE', a), extra('EX-BAXIE', b)) > 0.05, '八邪应分处不同指缝');
    assert.ok(dist(extra('EX-BAFENG', a), extra('EX-BAFENG', b)) > 0.03, '八风应分处不同趾缝');
  }
});

test('穴位、路线、奇穴与骨度标志都贴在体表外侧，不落进口鼻内壁', () => {
  const check = (what, p) => {
    assert.ok(dist(p, near(p)) < 0.012, `${what} 离体表 ${dist(p, near(p)).toFixed(3)}`);
    assert.ok(!isInside(p), `${what} 在口鼻等内壁上`);
  };
  for (const [id, p] of Object.entries(atlas.points)) p.positions.forEach((q) => check(id, q));
  for (const m of atlas.meridians) for (const path of m.paths) path.points.forEach((q, i) => check(`${m.id} ${path.side} 第 ${i} 点`, q));
  for (const [id, e] of Object.entries(tcm.extraPoints)) if (!e.internal) e.positions.forEach((q) => check(id, q));
  for (const [id, e] of Object.entries(tcm.anatomy)) e.positions.forEach((q) => check(id, q));
});

test('双侧穴位左右对称', () => {
  for (const [id, p] of Object.entries(atlas.points)) {
    if (p.positions.length < 2) continue;
    const [l, r] = p.positions;
    assert.ok(l[0] > 0 && r[0] < 0, `${id} 左右次序`);
    assert.ok(dist([-l[0], l[1], l[2]], r) < 0.06, `${id} 左右不对称`);
  }
});

test('每条路线都贴着本经的穴位走，转角不出现尖折', () => {
  // 真正折返的几处（完骨→本神、耳门→和髎等）除外
  const FOLDS = 12;
  let sharp = 0;
  for (const m of atlas.meridians) {
    for (const id of m.pointIds) {
      atlas.points[id].positions.forEach((p) => {
        const d = Math.min(...m.paths.flatMap((path) => path.points.map((q) => dist(p, q))));
        assert.ok(d < 0.03, `${m.id} 的路线离 ${id} 有 ${d.toFixed(3)}`);
      });
    }
    for (const { points } of m.paths) {
      for (let i = 1; i < points.length - 1; i++) {
        const u = sub(points[i], points[i - 1]);
        const w = sub(points[i + 1], points[i]);
        if (dot(u, w) < 0 && Math.min(Math.hypot(...u), Math.hypot(...w)) > 0.004) sharp++;
      }
    }
  }
  if (process.env.CALIB_REPORT) console.log('折返', sharp);
  assert.ok(sharp <= FOLDS, `路线上有 ${sharp} 处超过 90° 的折返`);
});
