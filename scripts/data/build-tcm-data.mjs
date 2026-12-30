// 从 assets/models/body.glb 与 dist/atlas.json 离线生成 dist/atlas-tcm.json：
// 1) 《腧穴学》全部 67+ 经外奇穴（含多点组穴：四神聪、胸/腰夹脊、脐中四边、三角灸、十宣、八邪、五虎、四缝、二白、八风、气端、膝眼等）的贴面 3D 坐标、外法向与无遮挡机位；
// 2) 脏腑与体内深层结构（肺、大肠、胃、脾、心、小肠、膀胱、肾、心包、三焦、上中下焦、胆、肝、膈/贲、喉、咽、目系、耳中、舌本、胸中、胸脊内、腰脊内、肛、胞宫、脑、脊髓）的体内坐标与半透明轮廓参数；
// 3) 常用骨度分寸、同身寸与体表部位解剖标志（ANAT:*）的贴面 3D 坐标与外法向。
// 运行：npm run data:tcm（或 node scripts/data/build-tcm-data.mjs）

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { loadBodyMesh } from './body-mesh.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const glbPath = resolve(root, 'assets/models/body.glb');
const atlasPath = resolve(root, 'dist/atlas.json');
const outPath = resolve(root, 'dist/atlas-tcm.json');

const body = await loadBodyMesh(glbPath);
const atlas = JSON.parse(readFileSync(atlasPath, 'utf8'));
const P = atlas.points;

const r4 = (v) => Math.round(v * 1e4) / 1e4;
const v3 = (p) => new THREE.Vector3(p[0], p[1], p[2]);
const arr = (v) => [r4(v.x), r4(v.y), r4(v.z)];
const tmpRay = new THREE.Ray();

function hit(o, d) {
  tmpRay.origin.set(o[0], o[1], o[2]);
  tmpRay.direction.set(d[0], d[1], d[2]).normalize();
  const h = body.bvh.raycastFirst(tmpRay, THREE.DoubleSide);
  return h ? [h.point.x, h.point.y, h.point.z] : null;
}

function near(p) {
  const h = body.bvh.closestPointToPoint(v3(p));
  return [h.point.x, h.point.y, h.point.z];
}

function normalAt(p) {
  const h = body.bvh.closestPointToPoint(v3(p));
  const n = new THREE.Vector3();
  for (let k = 0; k < 3; k++) {
    const idx = body.indArr[h.faceIndex * 3 + k] * 3;
    n.x += body.transformedNorm[idx];
    n.y += body.transformedNorm[idx + 1];
    n.z += body.transformedNorm[idx + 2];
  }
  if (n.lengthSq() < 1e-6) return [0, 0, 1];
  n.normalize();
  return [n.x, n.y, n.z];
}

function mirrorSurface(p) {
  const n = normalAt(p);
  const pm = [-p[0], p[1], p[2]];
  const nm = [-n[0], n[1], n[2]];
  const h = hit([pm[0] + nm[0] * 0.03, pm[1] + nm[1] * 0.03, pm[2] + nm[2] * 0.03], [-nm[0], -nm[1], -nm[2]]);
  if (h && v3(h).distanceTo(v3(pm)) < 0.04) return h;
  return near(pm);
}

/** 沿参考点线性插值后投影到体表（可选沿方向偏移再贴面） */
function pt(id, side = 0) {
  const x = P[id];
  if (!x) throw new Error(`Missing WHO point ${id}`);
  return x.positions[side] ?? x.positions[0];
}

function lerp3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function avg3(list) {
  const s = [0, 0, 0];
  for (const p of list) { s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; }
  return [s[0] / list.length, s[1] / list.length, s[2] / list.length];
}

function add3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

/** 正/背/侧射线贴面（比直接 near 更稳，避免落到另一面） */
function snapFront(x, y, zFrom = 3.0) { return hit([x, y, zFrom], [0, 0, -1]) ?? near([x, y, 0.3]); }
function snapBack(x, y, zFrom = -3.0) { return hit([x, y, zFrom], [0, 0, 1]) ?? near([x, y, -0.3]); }
function snapTop(x, z, yFrom = 4.0) { return hit([x, yFrom, z], [0, -1, 0]) ?? near([x, 2.85, z]); }
function snapBottom(x, z, yFrom = -3.5) { return hit([x, yFrom, z], [0, 1, 0]) ?? near([x, -2.74, z]); }
function snapNear(p) { return near(p); }

/** 从局部参考点出发按指定方向射线或贴面 */
function makeEntry(name, region, location, leftPts, opts = {}) {
  const bilateral = opts.bilateral ?? true;
  const internal = Boolean(opts.internal);
  const pointsL = leftPts.map((p) => internal ? p.map(r4) : near(p).map(r4));
  const normalsL = leftPts.map((p, i) => {
    if (opts.normals?.[i]) return v3(opts.normals[i]).normalize().toArray().map(r4);
    if (internal) return [0, 0, 1];
    return normalAt(pointsL[i]).map(r4);
  });
  let positions, normals;
  if (bilateral) {
    const pointsR = pointsL.map((p) => internal ? [-p[0], p[1], p[2]].map(r4) : mirrorSurface(p).map(r4));
    const normalsR = pointsR.map((p, i) => internal ? [-normalsL[i][0], normalsL[i][1], normalsL[i][2]].map(r4) : normalAt(p).map(r4));
    // 单点经外奇穴保持 [left, right] 两个元素与 atlas.json 一致；多点组穴存 leftPoints 与 rightPoints 供按侧渲染
    if (pointsL.length === 1) {
      positions = [pointsL[0], pointsR[0]];
      normals = [normalsL[0], normalsR[0]];
    } else {
      return {
        name,
        region,
        location,
        internal,
        multi: true,
        bilateral: true,
        positions: pointsL,
        normals: normalsL,
        rightPositions: pointsR,
        rightNormals: normalsR,
      };
    }
  } else {
    positions = pointsL;
    normals = normalsL;
  }
  return {
    name,
    region,
    location,
    internal,
    multi: pointsL.length > 1,
    bilateral,
    positions,
    normals,
  };
}

// ---------- 1. 67 经外奇穴（《腧穴学》2-93 ~ 2-120） ----------
const extraPoints = {};

// 2-93 四神聪（百会前后左右各 1 寸，4 点中线对称组）
{
  const gv20 = pt('GV20');
  const d = 0.085;
  const f = snapTop(0, gv20[2] + d);
  const b = snapTop(0, gv20[2] - d);
  const l = snapTop(d, gv20[2]);
  const r = snapTop(-d, gv20[2]);
  extraPoints['EX-SISHENCONG'] = makeEntry('四神聪', '头顶部', '在百会前后左右各 1 寸，共四穴。', [f, b, l, r], { bilateral: false });
}

// 2-94 印堂、鱼腰、球后、上迎香、夹承浆
extraPoints['EX-YINTANG'] = makeEntry('印堂', '额部', '在两眉头连线的中点。', [snapFront(0, pt('BL2')[1])], { bilateral: false });
extraPoints['EX-YUYAO'] = makeEntry('鱼腰', '眉部', '在瞳孔直上，眉毛中。', [snapFront(pt('ST1')[0], pt('BL2')[1] + 0.012)]);
extraPoints['EX-QIUHOU'] = makeEntry('球后', '眼眶部', '在眶下缘外 1/4 与内 3/4 交界处。', [snapFront(lerp3(pt('ST1'), pt('GB1'), 0.42)[0], pt('ST1')[1] - 0.005)]);
extraPoints['EX-SHANGYINGXIANG'] = makeEntry('上迎香', '鼻旁', '在鼻翼软骨与鼻甲的交界处，近鼻唇沟上端尽处。', [snapFront(pt('LI20')[0] * 0.86, lerp3(pt('LI20'), pt('ST2'), 0.42)[1])]);
extraPoints['EX-JIACHENGJIANG'] = makeEntry('夹承浆', '颏部', '在下颌颏唇沟承浆旁开 1 寸。', [snapFront(pt('ST4')[0] * 0.62, pt('CV24')[1])]);

// 2-95 太阳、牵正、翳明、安眠
extraPoints['EX-TAIYANG'] = makeEntry('太阳', '颞部', '在眉梢与目外眦之间，向后约一横指凹陷处。', [
  snapNear(add3(lerp3(pt('GB1'), pt('TE23'), 0.5), [0.025, 0.0, -0.055])),
]);
extraPoints['EX-QIANZHENG'] = makeEntry('牵正', '面颊部', '在耳垂前 0.5～1 寸。', [
  snapNear(lerp3(pt('GB2'), pt('ST6'), 0.45)),
]);
extraPoints['EX-YIMING'] = makeEntry('翳明', '项侧', '在翳风后 1 寸。', [
  snapNear(lerp3(pt('TE17'), pt('GB12'), 0.42)),
]);
extraPoints['EX-ANMIAN'] = makeEntry('安眠', '项侧', '在翳风与风池连线的中点。', [
  snapNear(lerp3(pt('TE17'), pt('GB20'), 0.52)),
]);

// 2-96 内迎香、颊里（剖面内部点）
extraPoints['EX-NEIYINGXIANG'] = makeEntry('内迎香', '鼻腔内', '在鼻孔内上端黏膜处（内部示意）。', [
  [0.022, pt('LI20')[1] + 0.015, pt('GV25')[2] - 0.045],
], { internal: true });
extraPoints['EX-JIALI'] = makeEntry('颊里', '口腔内', '在口腔内颊黏膜，平口角后约 1 寸（内部示意）。', [
  [0.095, pt('ST4')[1] + 0.005, pt('ST4')[2] - 0.055],
], { internal: true });

// 2-97 聚泉（舌背正中，内部示意）
extraPoints['EX-JUQUAN'] = makeEntry('聚泉', '口腔内', '在舌背正中缝之中点（内部示意）。', [
  [0, lerp3(pt('GV27'), pt('CV24'), 0.38)[1], pt('GV27')[2] - 0.05],
], { bilateral: false, internal: true });

// 2-98 金津、玉液（舌底系带两侧，左称金津、右称玉液，内部示意）
extraPoints['EX-JINJIN'] = makeEntry('金津', '口腔内', '在舌下系带左侧静脉上（内部示意）。', [
  [0.024, lerp3(pt('GV27'), pt('CV24'), 0.48)[1], pt('GV27')[2] - 0.055],
], { bilateral: false, internal: true });
extraPoints['EX-YUYE'] = makeEntry('玉液', '口腔内', '在舌下系带右侧静脉上（内部示意）。', [
  [-0.024, lerp3(pt('GV27'), pt('CV24'), 0.48)[1], pt('GV27')[2] - 0.055],
], { bilateral: false, internal: true });

// 2-99 耳尖
extraPoints['EX-ERJIAN'] = makeEntry('耳尖', '耳郭部', '折耳取耳郭上端尖处。', [
  snapNear(add3(pt('TE20'), [0.022, -0.028, -0.015])),
]);

// 2-100 上廉泉
extraPoints['EX-SHANGLIANQUAN'] = makeEntry('上廉泉', '颏下部', '在下颌下缘与舌骨体之间凹陷处。', [
  snapFront(0, lerp3(pt('CV23'), pt('CV24'), 0.45)[1]),
], { bilateral: false });

// 2-101 新设
extraPoints['EX-XINSHE'] = makeEntry('新设', '项后部', '在第三、四颈椎之间，风池直下方。', [
  snapBack(pt('BL10')[0] * 1.15, lerp3(pt('GV15'), pt('GV14'), 0.48)[1]),
]);

// 2-102 颈臂
extraPoints['EX-JINGBI'] = makeEntry('颈臂', '颈侧部', '在锁骨内 1/3 与外 2/3 交界处直上 1 寸。', [
  snapFront(lerp3(pt('ST11'), pt('ST12'), 0.52)[0], pt('ST12')[1] + 0.085),
]);

// 2-103 项背腰骶诸奇穴（15 项：崇骨、百劳、血压点、定喘、巨阙俞、胸夹脊、胃管下俞、接脊、痞根、肘椎、下极俞、腰夹脊、腰眼、十七椎、腰奇）
extraPoints['EX-CHONGGU'] = makeEntry('崇骨', '颈背部', '在第六、七颈椎棘突之间（大椎上一椎）。', [
  snapBack(0, pt('GV14')[1] + 0.068),
], { bilateral: false });
extraPoints['EX-BAILAO'] = makeEntry('百劳', '项背部', '在大椎上 2 寸，旁开 1 寸。', [
  snapBack(0.095, lerp3(pt('GV14'), pt('GV15'), 0.46)[1]),
]);
extraPoints['EX-XUEYADIAN'] = makeEntry('血压点', '颈背部', '在第六、七颈椎之间旁开 2 寸。', [
  snapBack(0.185, pt('GV14')[1] + 0.068),
]);
extraPoints['EX-DINGCHUAN'] = makeEntry('定喘', '背部', '在大椎旁开 0.5 寸。', [
  snapBack(0.055, pt('GV14')[1]),
]);
extraPoints['EX-JUQUEYU'] = makeEntry('巨阙俞', '背部', '在第四、五胸椎棘突之间。', [
  snapBack(0, lerp3(pt('GV12'), pt('GV9'), 0.25)[1]),
], { bilateral: false });
// 胸夹脊（T1~T12，每侧 12 点，脊中旁开 0.5 寸）
{
  const yTop = pt('BL11')[1];
  const yBot = pt('BL21')[1];
  const pts = [];
  for (let i = 0; i < 12; i++) {
    const y = yTop + (yBot - yTop) * (i / 11);
    pts.push(snapBack(0.056, y));
  }
  extraPoints['EX-XIONGJIAJI'] = makeEntry('胸夹脊', '背部', '自第一胸椎至第十二胸椎棘突下，各旁开 0.5 寸（每侧 12 穴）。', pts);
}
extraPoints['EX-WEIGUANXIAYU'] = makeEntry('胃管下俞', '背部', '在第八胸椎棘突下旁开 1.5 寸。', [
  snapBack(pt('BL17')[0], lerp3(pt('BL17'), pt('BL18'), 0.5)[1]),
]);
extraPoints['EX-JIEJI'] = makeEntry('接脊', '背腰部', '在第十二胸椎棘突下正中。', [
  snapBack(0, pt('BL21')[1]),
], { bilateral: false });
extraPoints['EX-PIGEN'] = makeEntry('痞根', '腰部', '在第一腰椎棘突下旁开 3.5 寸。', [
  snapBack(pt('BL52')[0] * 1.15, pt('GV5')[1]),
]);
extraPoints['EX-ZHOUZHUI'] = makeEntry('肘椎', '腰部', '在第二腰椎棘突下旁开约 0.5～1 寸（腰部示意）。', [
  snapBack(0.09, pt('GV4')[1]),
]);
extraPoints['EX-XIAJIYU'] = makeEntry('下极俞', '腰部', '在第三腰椎棘突下正中。', [
  snapBack(0, lerp3(pt('GV4'), pt('GV3'), 0.5)[1]),
], { bilateral: false });
// 腰夹脊（L1~L5，每侧 5 点，旁开 0.5 寸）
{
  const yTop = pt('GV5')[1];
  const yBot = pt('BL26')[1];
  const pts = [];
  for (let i = 0; i < 5; i++) {
    const y = yTop + (yBot - yTop) * (i / 4);
    pts.push(snapBack(0.056, y));
  }
  extraPoints['EX-YAOJIAJI'] = makeEntry('腰夹脊', '腰部', '自第一腰椎至第五腰椎棘突下，各旁开 0.5 寸（每侧 5 穴）。', pts);
}
extraPoints['EX-YAOYAN'] = makeEntry('腰眼', '腰部', '在第四腰椎棘突下旁开约 3.5～4 寸凹陷中。', [
  snapBack(pt('BL52')[0] * 1.18, pt('GV3')[1]),
]);
extraPoints['EX-SHIQIZHUI'] = makeEntry('十七椎穴', '腰骶部', '在第五腰椎棘突下正中（第十七椎）。', [
  snapBack(0, pt('BL26')[1]),
], { bilateral: false });
extraPoints['EX-YAOQI'] = makeEntry('腰奇', '骶部', '在尾骨端直上 2 寸，骶角之间凹陷中。', [
  snapBack(0, lerp3(pt('GV2'), pt('GV1'), 0.35)[1]),
], { bilateral: false });

// 2-104 ~ 2-107 腹部奇穴
extraPoints['EX-WEISHANG'] = makeEntry('胃上', '腹部', '在脐上 2 寸，旁开 4 寸处。', [
  snapFront(pt('SP15')[0], pt('CV10')[1]),
]);
// 2-105 脐中四边、利尿穴、气门、子宫穴
{
  const cv8 = pt('CV8');
  const dy = pt('CV9')[1] - cv8[1]; // ~1寸
  const dx = pt('KI16')[0] * 2.0;   // ~1寸
  extraPoints['EX-QIZHONGSIBIAN'] = makeEntry('脐中四边', '脐周', '在脐中上、下、左、右各 1 寸，共四穴。', [
    snapFront(0, cv8[1] + dy),
    snapFront(0, cv8[1] - dy),
    snapFront(dx, cv8[1]),
    snapFront(-dx, cv8[1]),
  ], { bilateral: false });
}
extraPoints['EX-LINIAO'] = makeEntry('利尿穴', '下腹部', '在神阙与耻骨联合上缘连线中点（脐下 2.5 寸）。', [
  snapFront(0, lerp3(pt('CV8'), pt('CV2'), 0.5)[1]),
], { bilateral: false });
extraPoints['EX-QIMEN'] = makeEntry('气门', '下腹部', '在关元两旁各开 3 寸。', [
  snapFront(lerp3(pt('ST28'), pt('SP14'), 0.55)[0], pt('CV4')[1]),
]);
extraPoints['EX-ZIGONG'] = makeEntry('子宫穴', '下腹部', '在中极两旁各开 3 寸。', [
  snapFront(lerp3(pt('ST29'), pt('SP13'), 0.55)[0], pt('CV3')[1]),
]);
// 2-106 三角灸（脐下两旁，等边三角底角）
{
  const cv8 = pt('CV8');
  const dy = cv8[1] - pt('CV5')[1];
  const dx = dy * 0.58;
  extraPoints['EX-SANJIAOJIU'] = makeEntry('三角灸', '下腹部', '以患者口角宽度作等边三角形，顶角置脐中，两底角在脐下两旁。', [
    snapFront(dx, cv8[1] - dy),
    snapFront(-dx, cv8[1] - dy),
  ], { bilateral: false });
}
// 2-107 提托
extraPoints['EX-TITUO'] = makeEntry('提托', '下腹部', '在关元穴旁开 4 寸。', [
  snapFront(pt('SP15')[0], pt('CV4')[1]),
]);

// 2-108 ~ 2-115 上肢与手部奇穴
// 十宣（五指端）
extraPoints['EX-SHIXUAN'] = makeEntry('十宣', '手部指端', '在手十指尖端，距指甲游离缘 0.1 寸。', [
  pt('LU11'), pt('LI1'), pt('PC9'), pt('TE1'), pt('SI1'),
]);
// 大骨空、中魁、小骨空（指背近端指间关节）
extraPoints['EX-DAGUKONG'] = makeEntry('大骨空', '拇指背侧', '在拇指背侧指间关节横纹中点。', [
  snapNear(add3(lerp3(pt('LU11'), pt('LU10'), 0.45), [0.02, 0.015, -0.01])),
]);
extraPoints['EX-ZHONGKUI'] = makeEntry('中魁', '中指背侧', '在中指背侧近端指间关节中点。', [
  snapNear(add3(lerp3(pt('PC9'), pt('TE3'), 0.52), [0.035, 0.0, 0.04])),
]);
extraPoints['EX-XIAOGUKONG'] = makeEntry('小骨空', '小指背侧', '在小指背侧近端指间关节中点。', [
  snapNear(add3(lerp3(pt('SI1'), pt('SI2'), 0.45), [0.015, 0.0, -0.008])),
]);
// 八邪（手背四指蹼）
extraPoints['EX-BAXIE'] = makeEntry('八邪', '手背指蹼', '在手背各指指缝纹头（赤白肉际），左右共八穴。', [
  snapNear(lerp3(pt('LU10'), pt('LI2'), 0.55)),
  snapNear(lerp3(pt('LI2'), pt('PC9'), 0.35)),
  snapNear(lerp3(pt('TE2'), pt('PC9'), 0.28)),
  snapNear(lerp3(pt('TE2'), pt('SI2'), 0.5)),
]);
extraPoints['EX-WAILAOGONG'] = makeEntry('外劳宫', '手背部', '在手背第二、三掌骨之间，掌指关节后 0.5 寸。', [
  snapNear(add3(lerp3(pt('LI3'), pt('TE3'), 0.38), [0.02, 0.02, 0.02])),
]);
extraPoints['EX-WEILING'] = makeEntry('威灵', '手背部', '在手背第二、三掌骨基底结合部前方凹陷中（靠桡侧）。', [
  snapNear(add3(lerp3(pt('LI4'), pt('TE4'), 0.35), [0.025, 0.015, 0.015])),
]);
extraPoints['EX-JINGLING'] = makeEntry('精灵', '手背部', '在手背第四、五掌骨基底结合部前方凹陷中（靠尺侧）。', [
  snapNear(add3(lerp3(pt('TE3'), pt('SI4'), 0.48), [0.02, 0.01, -0.01])),
]);
extraPoints['EX-ZHONGQUAN'] = makeEntry('中泉', '腕背部', '在腕背横纹中，阳溪与阳池之间凹陷中。', [
  snapNear(lerp3(pt('LI5'), pt('TE4'), 0.5)),
]);
extraPoints['EX-HUKOU'] = makeEntry('虎口', '手桡侧', '在拇、食指间虎口赤白肉际。', [
  snapNear(lerp3(pt('LU10'), pt('LI2'), 0.52)),
]);
extraPoints['EX-QUANJIAN'] = makeEntry('拳尖', '手背部', '在手中指掌指关节背侧突起尖端。', [
  snapNear(add3(lerp3(pt('LI3'), pt('TE3'), 0.48), [0.025, -0.02, 0.01])),
]);
extraPoints['EX-WUHU'] = makeEntry('五虎', '手背部', '在手背第二、四掌骨小头突起处（两穴）。', [
  snapNear(add3(pt('LI3'), [0.02, -0.015, 0.0])),
  snapNear(add3(pt('TE3'), [0.015, -0.018, 0.0])),
]);
// 四缝（食中环小四指掌面近端指间关节横纹中）
extraPoints['EX-SIFENG'] = makeEntry('四缝穴', '手掌面指节', '在食、中、环、小四指掌面近端指间关节横纹中央。', [
  snapNear(add3(lerp3(pt('LI1'), pt('PC8'), 0.46), [-0.025, 0.0, 0.03])),
  snapNear(add3(lerp3(pt('PC9'), pt('PC8'), 0.42), [-0.025, 0.0, 0.01])),
  snapNear(add3(lerp3(pt('TE1'), pt('PC8'), 0.42), [-0.025, 0.0, -0.015])),
  snapNear(add3(lerp3(pt('HT9'), pt('HT8'), 0.44), [-0.02, 0.0, -0.02])),
]);
extraPoints['EX-JIANQIAN'] = makeEntry('肩前', '肩前部', '在腋前皱襞尽端与肩髃穴连线的中点。', [
  snapNear(lerp3(pt('LI15'), pt('LU1'), 0.52)),
]);
extraPoints['EX-SHOUNIZHU'] = makeEntry('手逆注', '前臂掌侧', '在前臂掌侧正中，曲泽与大陵连线中段附近。', [
  snapNear(lerp3(pt('PC3'), pt('PC4'), 0.48)),
]);
extraPoints['EX-ERBAI'] = makeEntry('二白', '前臂掌侧', '在腕横纹上 4 寸，桡侧腕屈肌腱两侧各一穴。', [
  snapNear(add3(lerp3(pt('PC4'), pt('PC5'), 0.35), [-0.01, 0.0, 0.026])),
  snapNear(add3(lerp3(pt('PC4'), pt('PC5'), 0.35), [0.005, 0.0, -0.022])),
]);
extraPoints['EX-ZHOUJIAN'] = makeEntry('肘尖', '肘后部', '屈肘时，尺骨鹰嘴突起之尖端。', [
  snapNear(add3(lerp3(pt('TE10'), pt('SI8'), 0.45), [0.02, -0.02, -0.03])),
]);
extraPoints['EX-DUOMING'] = makeEntry('夺命', '上臂前侧', '在肩髃与尺泽连线的中点（自肩至肘正中）。', [
  snapNear(lerp3(pt('LI15'), pt('LU5'), 0.5)),
]);

// 2-116 ~ 2-120 下肢与足部奇穴
extraPoints['EX-BAFENG'] = makeEntry('八风', '足背趾缝', '在足背各趾趾缝纹端，左右共八穴。', [
  pt('LR2'), pt('ST44'), pt('GB43'), snapNear(lerp3(pt('GB43'), pt('BL66'), 0.5)),
]);
extraPoints['EX-QIDUAN'] = makeEntry('气端', '足趾端', '在足十趾尖端，距趾甲游离缘 0.1 寸。', [
  pt('SP1'), pt('ST45'), snapNear(lerp3(pt('ST45'), pt('GB44'), 0.5)), pt('GB44'), pt('BL67'),
]);
extraPoints['EX-DUYIN'] = makeEntry('独阴', '足底第二趾', '在足底第二趾跖侧远端趾间关节横纹中点。', [
  snapBottom(pt('ST45')[0], pt('ST45')[2] - 0.03),
]);
extraPoints['EX-LINEITING'] = makeEntry('里内庭', '足底前部', '在足掌面第二、三趾夹缝中，与足背内庭相对。', [
  snapBottom(pt('ST44')[0], pt('ST44')[2] - 0.02),
]);
extraPoints['EX-NVXI'] = makeEntry('女膝', '足跟后缘', '在足后跟后正中赤白肉际处。', [
  snapBack(lerp3(pt('BL61'), pt('KI4'), 0.5)[0], pt('BL61')[1] - 0.025),
]);
extraPoints['EX-BAICHONGWO'] = makeEntry('百虫窝', '大腿内侧', '在血海上 1 寸。', [
  snapNear(lerp3(pt('SP10'), pt('SP11'), 0.25)),
]);
extraPoints['EX-HEDING'] = makeEntry('鹤顶', '膝前部', '在髌骨上缘中点上方凹陷中。', [
  snapFront(lerp3(pt('ST34'), pt('SP10'), 0.52)[0], pt('ST34')[1] - 0.055),
]);
extraPoints['EX-XIYAN'] = makeEntry('膝眼', '膝前部', '在髌骨下缘，髌韧带内外两侧凹陷中（内膝眼、外膝眼）。', [
  pt('ST35'),
  snapFront(lerp3(pt('ST35'), pt('SP9'), 0.45)[0], pt('ST35')[1]),
]);
extraPoints['EX-DANNANG'] = makeEntry('胆囊穴', '小腿外侧', '在阳陵泉直下 1～2 寸压痛处。', [
  snapNear(lerp3(pt('GB34'), pt('GB36'), 0.28)),
]);
extraPoints['EX-LANWEI'] = makeEntry('阑尾穴', '小腿前外侧', '在足三里直下约 2 寸（足三里与上巨虚之间）。', [
  snapNear(lerp3(pt('ST36'), pt('ST37'), 0.52)),
]);
extraPoints['EX-LINGHOU'] = makeEntry('陵后', '小腿外侧', '在腓骨小头后缘，阳陵泉后下方凹陷中。', [
  snapNear(add3(pt('GB34'), [0.01, -0.02, -0.085])),
]);

// ---------- 2. 体内脏腑与深层结构（ORG:*） ----------
// 基于 body.glb 胸腹坐标系：肩 y≈1.75，乳 y≈1.24，膈 y≈1.05，脐 y≈0.62，耻骨 y≈0.18，z∈[-0.35, +0.30]
const organs = {
  fei: {
    name: '肺',
    position: [0.0, 1.38, 0.02],
    color: '#9db4cc',
    lobes: [
      { pos: [0.24, 1.38, 0.02], radii: [0.17, 0.28, 0.14] },
      { pos: [-0.24, 1.38, 0.02], radii: [0.18, 0.29, 0.14] },
    ],
  },
  xin: {
    name: '心',
    position: [0.07, 1.24, 0.06],
    color: '#d95b5b',
    lobes: [
      { pos: [0.07, 1.24, 0.06], radii: [0.12, 0.14, 0.11] },
    ],
  },
  xinbao: {
    name: '心包',
    position: [0.06, 1.24, 0.06],
    color: '#c95c8c',
    lobes: [
      { pos: [0.06, 1.24, 0.06], radii: [0.145, 0.165, 0.13] },
    ],
  },
  ge: {
    name: '膈（贲）',
    position: [0.0, 1.07, 0.03],
    color: '#c48f65',
    lobes: [
      { pos: [0.0, 1.07, 0.03], radii: [0.36, 0.055, 0.18] },
    ],
  },
  gan: {
    name: '肝',
    position: [-0.18, 0.96, 0.06],
    color: '#4ea67e',
    lobes: [
      { pos: [-0.18, 0.96, 0.06], radii: [0.20, 0.13, 0.13] },
    ],
  },
  dan: {
    name: '胆',
    position: [-0.16, 0.85, 0.10],
    color: '#5ec996',
    lobes: [
      { pos: [-0.16, 0.85, 0.10], radii: [0.055, 0.075, 0.055] },
    ],
  },
  wei: {
    name: '胃',
    position: [0.13, 0.90, 0.06],
    color: '#d9a441',
    lobes: [
      { pos: [0.13, 0.90, 0.06], radii: [0.14, 0.14, 0.11] },
    ],
  },
  pi: {
    name: '脾',
    position: [0.27, 0.94, -0.02],
    color: '#c48836',
    lobes: [
      { pos: [0.27, 0.94, -0.02], radii: [0.09, 0.11, 0.08] },
    ],
  },
  dachang: {
    name: '大肠',
    position: [0.0, 0.56, 0.05],
    color: '#cbb894',
    lobes: [
      { pos: [0.0, 0.72, 0.08], radii: [0.27, 0.06, 0.06] },
      { pos: [0.24, 0.54, 0.05], radii: [0.065, 0.18, 0.065] },
      { pos: [-0.24, 0.54, 0.05], radii: [0.065, 0.18, 0.065] },
    ],
  },
  xiaochang: {
    name: '小肠',
    position: [0.0, 0.52, 0.08],
    color: '#df7a5a',
    lobes: [
      { pos: [0.0, 0.52, 0.08], radii: [0.18, 0.15, 0.10] },
    ],
  },
  shen: {
    name: '肾',
    position: [0.0, 0.74, -0.14],
    color: '#6b67cc',
    lobes: [
      { pos: [0.16, 0.76, -0.14], radii: [0.075, 0.115, 0.065] },
      { pos: [-0.16, 0.72, -0.14], radii: [0.075, 0.115, 0.065] },
    ],
  },
  pangguang: {
    name: '膀胱',
    position: [0.0, 0.25, 0.11],
    color: '#4e9be0',
    lobes: [
      { pos: [0.0, 0.25, 0.11], radii: [0.10, 0.085, 0.09] },
    ],
  },
  sanjiao: {
    name: '三焦',
    position: [0.0, 0.92, 0.04],
    color: '#e69b67',
    lobes: [
      { pos: [0.0, 1.32, 0.04], radii: [0.22, 0.14, 0.11] },
      { pos: [0.0, 0.90, 0.05], radii: [0.22, 0.14, 0.11] },
      { pos: [0.0, 0.44, 0.06], radii: [0.20, 0.14, 0.10] },
    ],
  },
  shangjiao: { name: '上焦', position: [0.0, 1.32, 0.04], color: '#e69b67', lobes: [{ pos: [0.0, 1.32, 0.04], radii: [0.22, 0.15, 0.11] }] },
  zhongjiao: { name: '中焦', position: [0.0, 0.92, 0.05], color: '#d9a441', lobes: [{ pos: [0.0, 0.92, 0.05], radii: [0.22, 0.14, 0.11] }] },
  xiajiao:   { name: '下焦', position: [0.0, 0.42, 0.06], color: '#6b67cc', lobes: [{ pos: [0.0, 0.42, 0.06], radii: [0.20, 0.14, 0.10] }] },
  hou:       { name: '喉',   position: [0.0, 1.94, 0.08], color: '#a8c2d4', lobes: [{ pos: [0.0, 1.94, 0.08], radii: [0.055, 0.12, 0.055] }] },
  yan:       { name: '咽',   position: [0.0, 2.04, 0.03], color: '#a8c2d4', lobes: [{ pos: [0.0, 2.04, 0.03], radii: [0.055, 0.10, 0.055] }] },
  xiongzhong:{ name: '胸中', position: [0.0, 1.34, 0.06], color: '#e8c66a', lobes: [{ pos: [0.0, 1.34, 0.06], radii: [0.16, 0.14, 0.11] }] },
  xiongjinei:{ name: '胸脊内', position: [0.0, 1.32, -0.22], color: '#7b9acc', lobes: [{ pos: [0.0, 1.32, -0.22], radii: [0.06, 0.24, 0.06] }] },
  yaojinei:  { name: '腰脊内', position: [0.0, 0.66, -0.18], color: '#7b9acc', lobes: [{ pos: [0.0, 0.66, -0.18], radii: [0.065, 0.20, 0.065] }] },
  baogong:   { name: '胞宫', position: [0.0, 0.27, 0.02], color: '#d484b8', lobes: [{ pos: [0.0, 0.27, 0.02], radii: [0.09, 0.09, 0.08] }] },
  gang:      { name: '肛',   position: [0.0, -0.14, -0.12], color: '#b59472', lobes: [{ pos: [0.0, -0.14, -0.12], radii: [0.05, 0.06, 0.05] }] },
  nao:       { name: '脑',   position: [0.0, 2.58, -0.02], color: '#c4b8e6', lobes: [{ pos: [0.0, 2.58, -0.02], radii: [0.15, 0.14, 0.17] }] },
  muxi:      { name: '目系', position: [0.09, 2.48, 0.22], color: '#7ec4cf', lobes: [{ pos: [0.09, 2.48, 0.22], radii: [0.045, 0.04, 0.06] }] },
  erzhong:   { name: '耳中', position: [0.21, 2.40, 0.02], color: '#c9a675', lobes: [{ pos: [0.21, 2.40, 0.02], radii: [0.04, 0.04, 0.04] }] },
  sheben:    { name: '舌本', position: [0.0, 2.16, 0.14], color: '#cf7c7c', lobes: [{ pos: [0.0, 2.16, 0.14], radii: [0.055, 0.045, 0.065] }] },
};

// ---------- 3. 体表骨度与解剖标志（ANAT:*） ----------
const anatomy = {};
function addAnat(id, name, leftP, bilateral = true) {
  const lp = near(leftP).map(r4);
  const ln = normalAt(lp).map(r4);
  if (bilateral && Math.abs(lp[0]) > 0.015) {
    const rp = mirrorSurface(lp).map(r4);
    const rn = normalAt(rp).map(r4);
    anatomy[id] = { name, positions: [lp, rp], normals: [ln, rn] };
  } else {
    anatomy[id] = { name, positions: [lp], normals: [ln] };
  }
}

addAnat('qianfaji', '前发际', snapFront(0, pt('GV24')[1] - 0.045), false);
addAnat('houfaji', '后发际', snapBack(0, pt('GV15')[1] - 0.025), false);
addAnat('ejiao', '额角', pt('ST8'), true);
addAnat('rutu', '完骨（乳突）', pt('GB12'), true);
addAnat('zhenwaiculong', '枕外粗隆', snapBack(0, pt('GV17')[1]), false);
addAnat('meixin', '眉心', snapFront(0, pt('BL2')[1]), false);
addAnat('bizhun', '鼻准', pt('GV25'), false);
addAnat('koujiao', '口角', pt('ST4'), true);
addAnat('xiahejiao', '下颌角', add3(pt('ST6'), [0.01, -0.025, -0.03]), true);
addAnat('houjie', '结喉', snapFront(0, pt('CV23')[1] - 0.12), false);
addAnat('tiantu', '天突', pt('CV22'), false);
addAnat('qigu', '歧骨（胸剑联合）', pt('CV16'), false);
addAnat('qizhong', '脐中', pt('CV8'), false);
addAnat('henggu', '横骨上廉', pt('CV2'), false);
addAnat('rutou', '乳头', pt('ST17'), true);
addAnat('yeqian', '腋前皱襞', snapFront(pt('LU1')[0] + 0.05, pt('HT1')[1] + 0.06), true);
addAnat('yezhong', '腋中线', pt('GB22'), true);
addAnat('jixie', '季胁', pt('LR13'), true);
addAnat('bishu', '髀枢（股骨大转子）', snapNear(add3(pt('GB30'), [0.16, -0.03, 0.12])), true);
addAnat('xizhong', '膝中（髌骨）', snapFront(lerp3(pt('ST35'), pt('SP10'), 0.45)[0], pt('ST35')[1] + 0.04), true);
addAnat('neifushang', '内辅骨上廉', snapNear(add3(pt('SP10'), [0.02, -0.16, -0.08])), true);
addAnat('neifuxia', '内辅骨下廉', pt('SP9'), true);
addAnat('feiguxiaotou', '腓骨小头', add3(pt('GB34'), [0.01, 0.035, -0.02]), true);
addAnat('zhouhengwen', '肘横纹', pt('PC3'), true);
addAnat('wanhengwen', '腕横纹', pt('PC7'), true);
addAnat('neihuai', '内踝尖', snapNear(add3(pt('SP5'), [0.0, 0.02, -0.06])), true);
addAnat('waihuai', '外踝尖', snapNear(add3(pt('GB40'), [0.02, 0.025, -0.055])), true);
addAnat('zudi', '足底', snapBottom(pt('GB40')[0], pt('GB40')[2]), true);
addAnat('zuzhongzhi', '足中趾', snapNear(lerp3(pt('ST45'), pt('GB44'), 0.5)), true);
addAnat('zuxiaozhixia', '足小趾下', snapBottom(pt('BL67')[0], pt('BL67')[2] - 0.02), true);
addAnat('jianfeng', '肩峰', add3(pt('LI15'), [0.0, 0.05, -0.02]), true);
addAnat('jianjiaxiajiao', '肩胛骨下角', snapBack(pt('BL46')[0] * 0.92, pt('BL17')[1]), true);
addAnat('qiaji', '髂嵴高点', snapBack(pt('BL52')[0] * 1.12, pt('BL25')[1]), true);
addAnat('diguan', '骶管裂孔', pt('GV2'), false);
addAnat('tunhengwen', '臀横纹', pt('BL36'), true);
addAnat('guohengwen', '腘横纹', pt('BL40'), true);
addAnat('yexia-ping', '腋平线', snapNear(add3(pt('LI14'), [0.04, 0.24, -0.03])), true);
addAnat('xishang', '膝横纹', snapNear(add3(pt('GB33'), [0.02, -0.10, 0.02])), true);

// 同身寸手指端点（中指中节近/远端、拇指指关节两侧、食指至小指中节横度）
addAnat('zhongzhi-jin', '中指中节近端', lerp3(pt('PC9'), pt('PC8'), 0.52), true);
addAnat('zhongzhi-yuan', '中指中节远端', lerp3(pt('PC9'), pt('PC8'), 0.24), true);
addAnat('muzhi-rao', '拇指关节桡侧', add3(lerp3(pt('LU11'), pt('LU10'), 0.45), [-0.015, 0.005, 0.025]), true);
addAnat('muzhi-chi', '拇指关节尺侧', add3(lerp3(pt('LU11'), pt('LU10'), 0.45), [0.025, -0.005, -0.025]), true);
addAnat('shizhi-rao', '食指中节桡侧', lerp3(pt('LI1'), pt('LI2'), 0.48), true);
addAnat('xiaozhi-chi', '小指中节尺侧', lerp3(pt('SI1'), pt('SI2'), 0.48), true);

const payload = {
  version: 1,
  extraPoints,
  organs,
  anatomy,
};

writeFileSync(outPath, JSON.stringify(payload, null, 2) + '\n');
console.log(
  `Wrote ${outPath}: ${Object.keys(extraPoints).length} extraPoints, ${Object.keys(organs).length} organs, ${Object.keys(anatomy).length} anatomy (${(Buffer.byteLength(JSON.stringify(payload)) / 1024).toFixed(1)} KiB)`
);
