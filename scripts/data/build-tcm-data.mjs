// 从 assets/models/body.glb 与 dist/atlas.json 离线生成 dist/atlas-tcm.json：
// 1) 《腧穴学》全部 67+ 经外奇穴（含多点组穴：四神聪、胸/腰夹脊、脐中四边、三角灸、十宣、八邪、五虎、四缝、二白、八风、气端、膝眼等）的贴面 3D 坐标、外法向与无遮挡机位；
// 2) 脏腑与体内深层结构（肺、大肠、胃、脾、心、小肠、膀胱、肾、心包、三焦、上中下焦、胆、肝、膈/贲、喉、咽、目系、耳中、舌本、胸中、胸脊内、腰脊内、肛、胞宫、脑、脊髓）的体内坐标与半透明轮廓参数；
// 3) 常用骨度分寸、同身寸与体表部位解剖标志（ANAT:*）的贴面 3D 坐标与外法向。
// 运行：npm run data:tcm（或 node scripts/data/build-tcm-data.mjs）

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { F, B, L, hit, near, normalAt, lerp, add, dist, vec } from './calib/geo.ts';
import { SEGMENTS } from './calib/limbs.ts';
import {
  ACROMION, AXILLARY_FOLD, FIBULAR_HEAD, FINGERS, FINGER_TIPS, FINGER_WEBS, LATERAL_MALLEOLUS, MEDIAL_MALLEOLUS,
  OLECRANON, PATELLA, THUMB, TOE_TIPS, TOE_WEBS, TROCHANTER,
} from './calib/landmarks.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const atlasPath = resolve(root, 'dist/atlas.json');
const outPath = resolve(root, 'dist/atlas-tcm.json');

const atlas = JSON.parse(readFileSync(atlasPath, 'utf8'));
const P = atlas.points;

const r4 = (v) => Math.round(v * 1e4) / 1e4;

function mirrorSurface(p) {
  const n = normalAt(p);
  const pm = [-p[0], p[1], p[2]];
  const nm = [-n[0], n[1], n[2]];
  const h = hit([pm[0] + nm[0] * 0.03, pm[1] + nm[1] * 0.03, pm[2] + nm[2] * 0.03], [-nm[0], -nm[1], -nm[2]]);
  if (h && dist(h, pm) < 0.04) return h;
  return near(pm);
}

/** 沿参考点线性插值后投影到体表（可选沿方向偏移再贴面） */
function pt(id, side = 0) {
  const x = P[id];
  if (!x) throw new Error(`Missing WHO point ${id}`);
  return x.positions[side] ?? x.positions[0];
}

/** a、b 两穴之间 t 处的体表点 */
const between = (a, b, t) => near(lerp(pt(a), pt(b), t));
const y = (id) => pt(id)[1];

// 手（左手掌心朝内，[z, y] 为自手背看的平面坐标）与足（[x, z] 为自上看的平面坐标）的体表点
const dorsum = ([z, y]) => hit([2, y, z], [-1, 0, 0]);
const palm = ([z, y]) => hit([0.9, y, z], [1, 0, 0]);
const instep = ([x, z]) => hit([x, -2.2, z], [0, -1, 0]);
const sole = ([x, z]) => hit([x, -3.2, z], [0, 1, 0]);
/** 指节侧面：自该处手指截面中心朝垂直于指轴的方向射出，side = 1 桡侧、-1 尺侧 */
function fingerSide(at, from, to, side) {
  const c = lerp(dorsum(at), palm(at), 0.5);
  const d = [to[0] - from[0], to[1] - from[1]];
  return hit(c, [0, d[0] * side, -d[1] * side]);
}

// 头颈寸长：后发际在风府、哑门延长线上半寸，前发际在上星、神庭延长线上半寸
const FRONT_HAIRLINE = near(lerp(pt('GV23'), pt('GV24'), 2));
const BACK_HAIRLINE = near(lerp(pt('GV16'), pt('GV15'), 2));
/** 项部高度 y 处的横向 1 寸：大椎水平按背部、后发际按天柱旁开 1.3 寸，其间渐变 */
const cunNape = (h) => {
  const t = Math.min(1, Math.max(0, (h - y('GV14')) / (BACK_HAIRLINE[1] - y('GV14'))));
  return pt('BL13')[0] / 1.5 * (1 - t) + pt('BL10')[0] / 1.3 * t;
};
// 颈椎棘突：哑门在第二颈椎棘突上际、大椎在第七颈椎棘突下，其间六等分取第三、第六颈椎棘突下的高度
const cervical = (n) => y('GV15') + ((y('GV14') - y('GV15')) * (n - 1)) / 6;
const BELOW_C3 = cervical(3);
const BELOW_C6 = cervical(6);
const cunBack = pt('BL52')[0] / 3;
const cunBelly = pt('ST25')[0] / 2;

/** 从局部参考点出发按指定方向射线或贴面 */
function makeEntry(name, region, location, leftPts, opts = {}) {
  const bilateral = opts.bilateral ?? true;
  const internal = Boolean(opts.internal);
  const pointsL = leftPts.map((p) => internal ? p.map(r4) : near(p).map(r4));
  const normalsL = leftPts.map((p, i) => {
    if (opts.normals?.[i]) return vec(opts.normals[i]).normalize().toArray().map(r4);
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
  const f = between('GV20', 'GV21', 1 / 1.5);
  const b = between('GV20', 'GV19', 1 / 1.5);
  const d = (dist(f, gv20) + dist(b, gv20)) / 2;
  const top = (x) => hit([x, 4, gv20[2]], [0, -1, 0]);
  extraPoints['EX-SISHENCONG'] = makeEntry('四神聪', '头顶部', '在百会前后左右各 1 寸，共四穴。', [f, b, top(d), top(-d)], { bilateral: false });
}

// 2-94 印堂、鱼腰、球后、上迎香、夹承浆
extraPoints['EX-YINTANG'] = makeEntry('印堂', '额部', '在两眉头连线的中点。', [F(0, y('BL2'))], { bilateral: false });
extraPoints['EX-YUYAO'] = makeEntry('鱼腰', '眉部', '在瞳孔直上，眉毛中。', [F(pt('ST1')[0], y('BL2') + 0.012)]);
extraPoints['EX-QIUHOU'] = makeEntry('球后', '眼眶部', '在眶下缘外 1/4 与内 3/4 交界处。', [F(lerp(pt('BL1'), pt('GB1'), 0.75)[0], y('ST1'))]);
extraPoints['EX-SHANGYINGXIANG'] = makeEntry('上迎香', '鼻旁', '在鼻翼软骨与鼻甲的交界处，近鼻唇沟上端尽处。', [F(pt('LI20')[0] * 0.86, lerp(pt('LI20'), pt('ST2'), 0.42)[1])]);
extraPoints['EX-JIACHENGJIANG'] = makeEntry('夹承浆', '颏部', '在下颌颏唇沟承浆旁开 1 寸。', [F(0.08, y('CV24'))]); // 颏孔处

// 2-95 太阳、牵正、翳明、安眠
extraPoints['EX-TAIYANG'] = makeEntry('太阳', '颞部', '在眉梢与目外眦之间，向后约一横指凹陷处。', [
  near(add(lerp(pt('GB1'), pt('TE23'), 0.5), [0.025, 0.0, -0.055])),
]);
extraPoints['EX-QIANZHENG'] = makeEntry('牵正', '面颊部', '在耳垂前 0.5～1 寸。', [L(2.335, 0.115)]);
extraPoints['EX-YIMING'] = makeEntry('翳明', '项侧', '在翳风后 1 寸。', [between('TE17', 'GB12', 0.5)]);
extraPoints['EX-ANMIAN'] = makeEntry('安眠', '项侧', '在翳风与风池连线的中点。', [between('TE17', 'GB20', 0.5)]);

// 2-96 内迎香、颊里（剖面内部点）
extraPoints['EX-NEIYINGXIANG'] = makeEntry('内迎香', '鼻腔内', '在鼻孔内上端黏膜处（内部示意）。', [
  [0.022, y('LI20') + 0.015, pt('GV25')[2] - 0.045],
], { internal: true });
extraPoints['EX-JIALI'] = makeEntry('颊里', '口腔内', '在口腔内颊黏膜，平口角后约 1 寸（内部示意）。', [
  [0.095, y('ST4') + 0.005, pt('ST4')[2] - 0.055],
], { internal: true });

// 2-97 聚泉（舌背正中，内部示意）
extraPoints['EX-JUQUAN'] = makeEntry('聚泉', '口腔内', '在舌背正中缝之中点（内部示意）。', [
  [0, lerp(pt('GV27'), pt('CV24'), 0.38)[1], pt('GV27')[2] - 0.05],
], { bilateral: false, internal: true });

// 2-98 金津、玉液（舌底系带两侧，左称金津、右称玉液，内部示意）
extraPoints['EX-JINJIN'] = makeEntry('金津', '口腔内', '在舌下系带左侧静脉上（内部示意）。', [
  [0.024, lerp(pt('GV27'), pt('CV24'), 0.48)[1], pt('GV27')[2] - 0.055],
], { bilateral: false, internal: true });
extraPoints['EX-YUYE'] = makeEntry('玉液', '口腔内', '在舌下系带右侧静脉上（内部示意）。', [
  [-0.024, lerp(pt('GV27'), pt('CV24'), 0.48)[1], pt('GV27')[2] - 0.055],
], { bilateral: false, internal: true });

// 2-99 耳尖（外耳轮最高处，实测）
extraPoints['EX-ERJIAN'] = makeEntry('耳尖', '耳郭部', '折耳取耳郭上端尖处。', [near([0.284, 2.51, 0.005])]);

// 2-100 上廉泉（颏下正中，下颌下缘与廉泉之间；自颈前向上射线取颏底）
extraPoints['EX-SHANGLIANQUAN'] = makeEntry('上廉泉', '颏下部', '在下颌下缘与舌骨体之间凹陷处。', [hit([0, 1.98, 0.245], [0, 1, 0])], { bilateral: false });

// 2-101 新设
extraPoints['EX-XINSHE'] = makeEntry('新设', '项后部', '在第三、四颈椎之间，风池直下方。', [B(pt('GB20')[0], BELOW_C3)]);

// 2-102 颈臂（锁骨胸骨端 x 0.05、肩峰端 x 0.65，内 1/3 处上缘 y 1.80；锁骨上窝皮面后斜，沿皮面量 1 寸到 y 1.865）
extraPoints['EX-JINGBI'] = makeEntry('颈臂', '颈侧部', '在锁骨内 1/3 与外 2/3 交界处直上 1 寸。', [F(0.25, 1.865)]);

// 2-103 项背腰骶诸奇穴（15 项：崇骨、百劳、血压点、定喘、巨阙俞、胸夹脊、胃管下俞、接脊、痞根、肘椎、下极俞、腰夹脊、腰眼、十七椎、腰奇）
extraPoints['EX-CHONGGU'] = makeEntry('崇骨', '颈背部', '在第六、七颈椎棘突之间（大椎上一椎）。', [B(0, BELOW_C6)], { bilateral: false });
{
  const h = lerp(pt('GV14'), BACK_HAIRLINE, 2 / 3)[1];
  extraPoints['EX-BAILAO'] = makeEntry('百劳', '项背部', '在大椎上 2 寸，旁开 1 寸。', [B(cunNape(h), h)]);
}
extraPoints['EX-XUEYADIAN'] = makeEntry('血压点', '颈背部', '在第六、七颈椎之间旁开 2 寸。', [B(2 * cunNape(BELOW_C6), BELOW_C6)]);
extraPoints['EX-DINGCHUAN'] = makeEntry('定喘', '背部', '在大椎旁开 0.5 寸。', [B(0.5 * cunBack, y('GV14'))]);
extraPoints['EX-JUQUEYU'] = makeEntry('巨阙俞', '背部', '在第四、五胸椎棘突之间。', [B(0, y('BL14'))], { bilateral: false });
// 胸夹脊（T1~T12，每侧 12 点，脊中旁开 0.5 寸；高度取同椎背俞，第八胸椎无背俞，取膈俞与肝俞之间）
{
  const shu = ['BL11', 'BL12', 'BL13', 'BL14', 'BL15', 'BL16', 'BL17', null, 'BL18', 'BL19', 'BL20', 'BL21'];
  const pts = shu.map((id) => B(0.5 * cunBack, id ? y(id) : (y('BL17') + y('BL18')) / 2));
  extraPoints['EX-XIONGJIAJI'] = makeEntry('胸夹脊', '背部', '自第一胸椎至第十二胸椎棘突下，各旁开 0.5 寸（每侧 12 穴）。', pts);
}
extraPoints['EX-WEIGUANXIAYU'] = makeEntry('胃管下俞', '背部', '在第八胸椎棘突下旁开 1.5 寸。', [B(1.5 * cunBack, (y('BL17') + y('BL18')) / 2)]);
extraPoints['EX-JIEJI'] = makeEntry('接脊', '背腰部', '在第十二胸椎棘突下正中。', [B(0, y('BL21'))], { bilateral: false });
extraPoints['EX-PIGEN'] = makeEntry('痞根', '腰部', '在第一腰椎棘突下旁开 3.5 寸。', [B(3.5 * cunBack, y('GV5'))]);
extraPoints['EX-ZHOUZHUI'] = makeEntry('肘椎', '腰部', '在第二腰椎棘突下旁开约 0.5～1 寸（腰部示意）。', [B(0.9 * cunBack, y('GV4'))]);
extraPoints['EX-XIAJIYU'] = makeEntry('下极俞', '腰部', '在第三腰椎棘突下正中。', [B(0, y('BL24'))], { bilateral: false });
// 腰夹脊（L1~L5，每侧 5 点，旁开 0.5 寸）
extraPoints['EX-YAOJIAJI'] = makeEntry('腰夹脊', '腰部', '自第一腰椎至第五腰椎棘突下，各旁开 0.5 寸（每侧 5 穴）。',
  ['BL22', 'BL23', 'BL24', 'BL25', 'BL26'].map((id) => B(0.5 * cunBack, y(id))));
extraPoints['EX-YAOYAN'] = makeEntry('腰眼', '腰部', '在第四腰椎棘突下旁开约 3.5～4 寸凹陷中。', [B(3.6 * cunBack, y('GV3'))]);
extraPoints['EX-SHIQIZHUI'] = makeEntry('十七椎穴', '腰骶部', '在第五腰椎棘突下正中（第十七椎）。', [B(0, y('BL26'))], { bilateral: false });
// 尾骨端（y ≈ -0.05）直上 2 寸，按大椎至尾骶 30 寸折算
extraPoints['EX-YAOQI'] = makeEntry('腰奇', '骶部', '在尾骨端直上 2 寸，骶角之间凹陷中。', [B(0, -0.05 + (2 * (1.963 + 0.05)) / 30 - 0.02)], { bilateral: false });

// 2-104 ~ 2-107 腹部奇穴
extraPoints['EX-WEISHANG'] = makeEntry('胃上', '腹部', '在脐上 2 寸，旁开 4 寸处。', [F(pt('SP15')[0], y('CV10'))]);
// 2-105 脐中四边、利尿穴、气门、子宫穴
{
  const navel = y('CV8');
  extraPoints['EX-QIZHONGSIBIAN'] = makeEntry('脐中四边', '脐周', '在脐中上、下、左、右各 1 寸，共四穴。', [
    F(0, y('CV9')), F(0, y('CV7')), F(cunBelly, navel), F(-cunBelly, navel),
  ], { bilateral: false });
}
extraPoints['EX-LINIAO'] = makeEntry('利尿穴', '下腹部', '在神阙与耻骨联合上缘连线中点（脐下 2.5 寸）。', [F(0, (y('CV8') + y('CV2')) / 2)], { bilateral: false });
extraPoints['EX-QIMEN'] = makeEntry('气门', '下腹部', '在关元两旁各开 3 寸。', [F(3 * cunBelly, y('CV4'))]);
extraPoints['EX-ZIGONG'] = makeEntry('子宫穴', '下腹部', '在中极两旁各开 3 寸。', [F(3 * cunBelly, y('CV3'))]);
// 2-106 三角灸（两口角间距 0.182 为边长的等边三角形，顶角置脐中）
{
  const side = 0.182;
  const h = y('CV8') - side * Math.sin(Math.PI / 3);
  extraPoints['EX-SANJIAOJIU'] = makeEntry('三角灸', '下腹部', '以患者口角宽度作等边三角形，顶角置脐中，两底角在脐下两旁。', [F(side / 2, h), F(-side / 2, h)], { bilateral: false });
}
// 2-107 提托
extraPoints['EX-TITUO'] = makeEntry('提托', '下腹部', '在关元穴旁开 4 寸。', [F(pt('SP15')[0], y('CV4'))]);

// 2-108 ~ 2-115 上肢与手部奇穴（指节、指蹼、指尖均取 landmarks.ts 的实测值）
const { index, middle, ring, little } = FINGERS;
extraPoints['EX-SHIXUAN'] = makeEntry('十宣', '手部指端', '在手十指尖端，距指甲游离缘 0.1 寸。', FINGER_TIPS);
// 大骨空、中魁、小骨空
extraPoints['EX-DAGUKONG'] = makeEntry('大骨空', '拇指背侧', '在拇指背侧指间关节横纹中点。', [hit(THUMB.ip, THUMB.dorsal)]);
extraPoints['EX-ZHONGKUI'] = makeEntry('中魁', '中指背侧', '在中指背侧近端指间关节中点。', [dorsum(middle.pip)]);
extraPoints['EX-XIAOGUKONG'] = makeEntry('小骨空', '小指背侧', '在小指背侧近端指间关节中点。', [dorsum(little.pip)]);
extraPoints['EX-BAXIE'] = makeEntry('八邪', '手背指蹼', '在手背各指指缝纹头（赤白肉际），左右共八穴。', FINGER_WEBS.map(dorsum));
extraPoints['EX-WAILAOGONG'] = makeEntry('外劳宫', '手背部', '在手背第二、三掌骨之间，掌指关节后 0.5 寸。', [dorsum([0.246, 0.006])]);
extraPoints['EX-WEILING'] = makeEntry('威灵', '手背部', '在手背第二、三掌骨基底结合部前方凹陷中（靠桡侧）。', [dorsum([0.215, 0.062])]);
extraPoints['EX-JINGLING'] = makeEntry('精灵', '手背部', '在手背第四、五掌骨基底结合部前方凹陷中（靠尺侧）。', [dorsum([0.112, 0.028])]);
extraPoints['EX-ZHONGQUAN'] = makeEntry('中泉', '腕背部', '在腕背横纹中，阳溪与阳池之间凹陷中。', [between('LI5', 'TE4', 0.5)]);
extraPoints['EX-HUKOU'] = makeEntry('虎口', '手桡侧', '在拇、食指间虎口赤白肉际。', [near([1.27, 0.035, 0.33])]);
extraPoints['EX-QUANJIAN'] = makeEntry('拳尖', '手背部', '在手中指掌指关节背侧突起尖端。', [dorsum(middle.mcp)]);
extraPoints['EX-WUHU'] = makeEntry('五虎', '手背部', '在手背第二、四掌骨小头突起处（两穴）。', [dorsum(index.mcp), dorsum(ring.mcp)]);
extraPoints['EX-SIFENG'] = makeEntry('四缝穴', '手掌面指节', '在食、中、环、小四指掌面近端指间关节横纹中央。', [index, middle, ring, little].map((f) => palm(f.crease)));
{
  const fold = F(...AXILLARY_FOLD);
  const mid = lerp(fold, pt('LI15'), 0.5);
  extraPoints['EX-JIANQIAN'] = makeEntry('肩前', '肩前部', '在腋前皱襞尽端与肩髃穴连线的中点。', [F(mid[0], mid[1])]);
}
extraPoints['EX-SHOUNIZHU'] = makeEntry('手逆注', '前臂掌侧', '在前臂掌侧正中，曲泽与大陵连线中段附近。', [between('PC3', 'PC4', 6 / 7)]);
{
  // 腕横纹上 4 寸：心包经线在桡侧腕屈肌腱尺侧，肺经线在其桡侧
  const ulnar = between('PC4', 'PC5', 0.5);
  const radial = between('LU6', 'LU9', 3 / 7);
  extraPoints['EX-ERBAI'] = makeEntry('二白', '前臂掌侧', '在腕横纹上 4 寸，桡侧腕屈肌腱两侧各一穴。', [near(lerp(ulnar, radial, 0.6)), ulnar]);
}
extraPoints['EX-ZHOUJIAN'] = makeEntry('肘尖', '肘后部', '屈肘时，尺骨鹰嘴突起之尖端。', [OLECRANON]);
{
  const mid = lerp(pt('LI15'), pt('LU5'), 0.5);
  extraPoints['EX-DUOMING'] = makeEntry('夺命', '上臂前侧', '在肩髃与尺泽连线的中点（自肩至肘正中）。', [F(mid[0], mid[1])]);
}

// 2-116 ~ 2-120 下肢与足部奇穴
extraPoints['EX-BAFENG'] = makeEntry('八风', '足背趾缝', '在足背各趾趾缝纹端，左右共八穴。', TOE_WEBS.map(([x, z], i) => {
  const id = ['LR2', 'ST44', null, 'GB43'][i]; // 行间、内庭、侠溪即其中三穴
  return id ? pt(id) : instep([x - 0.006, z - 0.015]);
}));
extraPoints['EX-QIDUAN'] = makeEntry('气端', '足趾端', '在足十趾尖端，距趾甲游离缘 0.1 寸。', TOE_TIPS.map(([x, z]) => near([x, -2.715, z])));
extraPoints['EX-DUYIN'] = makeEntry('独阴', '足底第二趾', '在足底第二趾跖侧远端趾间关节横纹中点。', [sole([0.8, 0.209])]);
extraPoints['EX-LINEITING'] = makeEntry('里内庭', '足底前部', '在足掌面第二、三趾夹缝中，与足背内庭相对。', [sole([0.8, 0.155])]);
extraPoints['EX-NVXI'] = makeEntry('女膝', '足跟后缘', '在足后跟后正中赤白肉际处。', [B(0.57, -2.62)]);
extraPoints['EX-BAICHONGWO'] = makeEntry('百虫窝', '大腿内侧', '在血海上 1 寸。', [
  between('SP10', 'SP11', (y('SP10') - PATELLA.base) / 2 / (y('SP11') - y('SP10'))),
]);
extraPoints['EX-HEDING'] = makeEntry('鹤顶', '膝前部', '在髌骨上缘中点上方凹陷中。', [F((PATELLA.medial + PATELLA.lateral) / 2, PATELLA.base + 0.015)]);
extraPoints['EX-XIYAN'] = makeEntry('膝眼', '膝前部', '在髌骨下缘，髌韧带内外两侧凹陷中（内膝眼、外膝眼）。', [pt('ST35'), F(0.375, -1.318)]);
{
  const cunShin = (y('ST36') - y('ST37')) / 3;
  extraPoints['EX-DANNANG'] = makeEntry('胆囊穴', '小腿外侧', '在阳陵泉直下 1～2 寸压痛处。', [between('GB34', 'GB36', (1.5 * cunShin) / (y('GB34') - y('GB36')))]);
}
extraPoints['EX-LANWEI'] = makeEntry('阑尾穴', '小腿前外侧', '在足三里直下约 2 寸（足三里与上巨虚之间）。', [between('ST36', 'ST37', 2 / 3)]);
extraPoints['EX-LINGHOU'] = makeEntry('陵后', '小腿外侧', '在腓骨小头后缘，阳陵泉后下方凹陷中。', [L(FIBULAR_HEAD[1] - 0.03, -0.285)]);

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

addAnat('qianfaji', '前发际', FRONT_HAIRLINE, false);
addAnat('houfaji', '后发际', BACK_HAIRLINE, false);
addAnat('ejiao', '额角', pt('ST8'), true);
addAnat('rutu', '完骨（乳突）', pt('GB12'), true);
addAnat('zhenwaiculong', '枕外粗隆', B(0, y('GV17') - 0.025), false); // 脑户在其上缘
addAnat('meixin', '眉心', F(0, y('BL2')), false);
addAnat('bizhun', '鼻准', pt('GV25'), false);
addAnat('koujiao', '口角', F(0.097, 2.243), true); // 口角外缘，避开唇缝
addAnat('xiahejiao', '下颌角', [0.207, 2.23, 0.163], true);
addAnat('houjie', '结喉', F(0, y('ST9')), false); // 人迎横平喉结
addAnat('tiantu', '天突', pt('CV22'), false);
addAnat('qigu', '歧骨（胸剑联合）', pt('CV16'), false);
addAnat('qizhong', '脐中', pt('CV8'), false);
addAnat('henggu', '横骨上廉', pt('CV2'), false);
addAnat('rutou', '乳头', pt('ST17'), true);
addAnat('yeqian', '腋前皱襞', F(...AXILLARY_FOLD), true);
addAnat('yezhong', '腋中（腋窝顶点）', pt('HT1'), true);
addAnat('jixie', '季胁', pt('LR13'), true);
addAnat('bishu', '髀枢（股骨大转子）', TROCHANTER, true);
addAnat('xizhong', '膝中（髌骨）', F((PATELLA.medial + PATELLA.lateral) / 2, (PATELLA.base + PATELLA.apex) / 2), true);
addAnat('neifushang', '内辅骨上廉', SEGMENTS.thigh.atY(PATELLA.base, -90), true);
addAnat('neifuxia', '内辅骨下廉', pt('SP9'), true);
addAnat('feiguxiaotou', '腓骨小头', FIBULAR_HEAD, true);
addAnat('zhouhengwen', '肘横纹', pt('PC3'), true);
addAnat('wanhengwen', '腕横纹', pt('PC7'), true);
addAnat('neihuai', '内踝尖', MEDIAL_MALLEOLUS, true);
addAnat('waihuai', '外踝尖', LATERAL_MALLEOLUS, true);
addAnat('zudi', '足底', sole([LATERAL_MALLEOLUS[0], LATERAL_MALLEOLUS[2]]), true);
addAnat('zuzhongzhi', '足中趾', near([TOE_TIPS[2][0], -2.715, TOE_TIPS[2][1]]), true);
addAnat('zuxiaozhixia', '足小趾下', sole([pt('BL67')[0], pt('BL67')[2] - 0.02]), true);
addAnat('jianfeng', '肩峰', ACROMION, true);
addAnat('jianjiaxiajiao', '肩胛骨下角', B(0.31, y('BL17')), true); // 平第七胸椎
addAnat('qiaji', '髂嵴高点', B(3.4 * cunBack, y('BL25')), true);
addAnat('diguan', '骶管裂孔', pt('GV2'), false);
addAnat('tunhengwen', '臀横纹', pt('BL36'), true);
addAnat('guohengwen', '腘横纹', pt('BL40'), true);
addAnat('yexia-ping', '腋平线', SEGMENTS.upperArm.at(0, 74), true);
addAnat('xishang', '膝横纹', SEGMENTS.thigh.atY(PATELLA.apex, 95), true);

// 同身寸手指端点（中指中节近/远端、拇指指关节两侧、食指至小指中节横度）
{
  const { index, middle, little } = FINGERS;
  const radial = vec(THUMB.along).cross(vec(THUMB.dorsal)).toArray(); // 左手：指轴 × 背向 = 桡侧（少商一侧）
  addAnat('zhongzhi-jin', '中指中节近端', fingerSide(middle.pip, middle.pip, middle.dip, 1), true);
  addAnat('zhongzhi-yuan', '中指中节远端', fingerSide(middle.dip, middle.pip, middle.dip, 1), true);
  addAnat('muzhi-rao', '拇指关节桡侧', hit(THUMB.ip, radial), true);
  addAnat('muzhi-chi', '拇指关节尺侧', hit(THUMB.ip, radial.map((v) => -v)), true);
  addAnat('shizhi-rao', '食指中节桡侧', fingerSide(index.pip, index.pip, index.dip, 1), true);
  addAnat('xiaozhi-chi', '小指中节尺侧', fingerSide(little.pip, little.pip, little.dip, -1), true);
}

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
