// 四肢穴位（左侧）：肢体节段 + 骨度分寸；手足穴按实测指趾、关节位置取体表点
// 骨度：上臂 腋前纹头→肘横纹 9 寸；前臂 肘横纹→腕横纹 12 寸；小腿 腘横纹→外踝尖 16 寸、胫骨内侧髁下缘→内踝尖 13 寸；
//       大腿 耻骨联合上缘→髌底 18 寸（前、内侧），股骨大转子→腘横纹 19 寸（外侧），臀横纹→腘横纹 14 寸（后侧）。
//       节段 thigh 只提供大腿轴线和射线方向，其上端在大腿根部而不是大转子，所以大腿穴一律先按上面三把尺算出高度，再取该高度的体表点。
//       前臂掌面自肘窝（朝前）至腕（朝内，掌心对大腿）约旋 90°。
// 角度约定：0 = 屈侧/前面中线，+90 = 桡侧/外侧，180 = 伸侧/后面中线，-90 = 尺侧/内侧
import { Segment, Arc, F, B, L, hit, near, lerp, type V } from './geo.ts';
import { ACROMIAL_ANGLE, ASIS, HIATUS, MEDIAL_MALLEOLUS, OLECRANON, PATELLA, PUBIS, PUBIS_LOW, TROCHANTER } from './landmarks.ts';

const upperArm = new Segment([0.6936, 1.3954, -0.16], [0.96, 0.8666, -0.1234], [0, 0, 1], [0, 0, 1], [1, 0.5, 0]);
// 前臂远端取腕横纹平面的截面中心：尺骨头 (1.315, 0.195, 0.055) 与豌豆骨 (1.20, 0.062, 0.055) 之间；掌面法向取该截面短轴
const forearm = new Segment([0.98, 0.863, -0.128], [1.2465, 0.137, 0.1122], [-0.104, 0.274, 0.956], [-0.913, -0.387, -0.127], [1, 0.4, 0]);
const thigh = new Segment([0.336, -0.227, -0.012], [0.478, -1.3, -0.209], [0.05, 0, 1], [0.05, 0, 1], [1, 0, 0]);
const leg = new Segment([0.478, -1.3, -0.209], [0.578, -2.458, -0.29], [0.15, 0, 1], [0.15, 0, 1], [1, 0, 0]);

const GLUTEAL_FOLD = -0.24; // 臀横纹
const cunTibia = (-1.475 - MEDIAL_MALLEOLUS[1]) / 13; // 胫骨内侧髁下缘→内踝尖 13 寸

/** 上臂：腋前纹头水平下 n 寸。肘横纹在内、前、外三侧高低不同，9 寸的下端取本侧的肘部穴 */
const tUA = (cunBelowFold: number, elbow: V) => (cunBelowFold / 9) * upperArm.tOf(elbow);
const tFA = (cunAboveWrist: number) => 1 - cunAboveWrist / 12;
const tLG = (cunBelowCrease: number) => cunBelowCrease / 16;
const tAM = (cunAboveMalleolus: number) => 1 - cunAboveMalleolus / 16;
/** 内踝尖略高于外踝尖，内侧穴自内踝尖起量 */
const tMM = (cunAboveMedialMalleolus: number) => 1 - (MEDIAL_MALLEOLUS[1] - leg.b[1]) / (leg.a[1] - leg.b[1]) - cunAboveMedialMalleolus / 16;

// 大腿三把尺：各侧的寸长与起量高度
const cunFront = (PUBIS - PATELLA.base) / 18;
const cunLateral = (TROCHANTER[1] - PATELLA.apex) / 19;
const cunBack = (GLUTEAL_FOLD - PATELLA.apex) / 14;
/** 髌底上 n 寸 / 腘横纹上 n 寸的高度 */
const abovePatella = (n: number) => PATELLA.base + n * cunFront;
const aboveCrease = (n: number) => PATELLA.apex + n * cunLateral;

/** 髂前上棘与髌底外侧端连线（正面看）在高度 y 处的体表点：髀关、伏兔、阴市、梁丘同在此线 */
function rectusLine(y: number): V {
  const t = (ASIS[1] - y) / (ASIS[1] - PATELLA.base);
  return F(ASIS[0] + (PATELLA.lateral - ASIS[0]) * t, y);
}

// 上臂 1 寸（腋前纹头→肘横纹 9 寸）
const cunArm = upperArm.length / 9;
/** 肩峰角→鹰嘴尖连线（背面看）在高度 y 处的体表点 */
function triceps(y: number): V {
  const t = (ACROMIAL_ANGLE[1] - y) / (ACROMIAL_ANGLE[1] - OLECRANON[1]);
  return B(ACROMIAL_ANGLE[0] + (OLECRANON[0] - ACROMIAL_ANGLE[0]) * t, y);
}
/** 大腿后面两点连线（背面看）在高度 y 处的体表点 */
function backLine(a: V, b: V, y: number): V {
  return B(a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y);
}

// 前臂 1 寸（肘横纹→腕横纹 12 寸）与它在竖直方向上的分量
const cunForearm = forearm.length / 12;
const dyForearm = cunForearm * ((forearm.a[1] - forearm.b[1]) / forearm.length);
/** 尺桡骨间隙中线：近端取鹰嘴与桡骨头之间，远端为阳池；腕背横纹上 n 寸处的背面体表点 */
function interosseous(wrist: V, n: number): V {
  const top: V = [1.06, 0.86, -0.2];
  const y = wrist[1] + n * dyForearm;
  return L(y, top[2] + ((wrist[2] - top[2]) * (top[1] - y)) / (top[1] - wrist[1]), 2);
}
/** 尺骨内侧缘：鹰嘴内侧→阳谷连线，腕背横纹上 n 寸处的后面体表点 */
function ulnaMedial(wrist: V, n: number): V {
  const y = wrist[1] + n * dyForearm;
  return B(0.93 + ((wrist[0] - 0.93) * (0.88 - y)) / (0.88 - wrist[1]), y);
}

/** 臀部弧线：自大转子最高点沿体表到骶管裂孔，外 1/3 与内 2/3 交点为环跳 */
function gluteal(fromTrochanter: number): V {
  const c: V = [0.18, (TROCHANTER[1] + HIATUS) / 2, -0.12];
  const arc = new Arc(c, [1, 0, 0], [0, 0, -1], -10, 170, 0.25);
  const s0 = arc.sOf(TROCHANTER);
  const s1 = arc.sOf(B(0, HIATUS));
  return arc.at(s0 + (s1 - s0) * fromTrochanter);
}

/** 踝周：自踝中心沿水平方位射线（0 = 前，90 = 外，-90 = 内） */
function ankle(y: number, az: number): V {
  const r = (az * Math.PI) / 180;
  return hit([0.575, y, -0.29], [Math.sin(r), 0, Math.cos(r)])!;
}
const top = (x: number, z: number) => hit([x, -2.2, z], [0, -1, 0])!; // 足背
const tibia = (y: number, z: number) => hit([0.12, y, z], [1, 0, 0])!; // 小腿内侧面
// 左手：掌面朝内 (-x)、手背朝外 (+x)、桡侧朝前 (+z)
const dorsum = (z: number, y: number) => hit([2, y, z], [-1, 0, 0])!;
const palm = (z: number, y: number) => hit([0.9, y, z], [1, 0, 0])!;
const radialEdge = (x: number, y: number) => hit([x, y, 1], [0, 0, -1])!;
const ulnarEdge = (x: number, y: number) => hit([x, y, -1], [0, 0, 1])!;
const sole = (x: number, z: number) => hit([x, -3, z], [0, 1, 0])!; // 足底
const medialEdge = (y: number, z: number) => hit([0.75, y, z], [-1, 0, 0])!;
const lateralEdge = (y: number, z: number) => hit([0.65, y, z], [1, 0, 0])!;

export function limbPoints(): Record<string, V> {
  const P: Record<string, V> = {};

  // 肘：肱二头肌腱内侧凹陷 (0.925, 0.88)、肱骨外上髁 (1.075, 0.905, -0.13)、内上髁 (0.835, 0.87, -0.17)
  P.PC3 = F(0.93, 0.885);
  P.LU5 = F(0.99, 0.91);
  P.LI11 = L(0.912, -0.06); // 尺泽与外上髁连线中点
  P.HT3 = near([0.84, 0.86, -0.1]);
  P.SI8 = near([0.866, 0.888, -0.256]); // 尺神经沟

  // 上臂
  P.LU3 = upperArm.at(tUA(3, P.LU5), 35);
  P.LU4 = upperArm.at(tUA(4, P.LU5), 35);
  P.PC2 = upperArm.at(tUA(2, P.PC3), 0);
  P.HT2 = upperArm.at(tUA(6, P.HT3), -55);
  P.LI14 = upperArm.at(tUA(2, P.LI11), 60);
  P.LI13 = upperArm.at(tUA(6, P.LI11), 74);
  P.LI12 = L(0.985, -0.128); // 外上髁上方，髁上嵴前
  // 肩峰角→鹰嘴尖连线：臑会在肩峰角下 3 寸，消泺、清泠渊、天井在鹰嘴尖上 5、2、1 寸
  P.TE13 = triceps(ACROMIAL_ANGLE[1] - 3 * cunArm);
  P.TE12 = triceps(OLECRANON[1] + 5 * cunArm);
  P.TE11 = triceps(OLECRANON[1] + 2 * cunArm);
  P.TE10 = triceps(OLECRANON[1] + 1 * cunArm);
  P.HT1 = hit([0.585, 1.0, -0.12], [0, 1, 0])!;

  // 腕：桡动脉沟、解剖鼻烟窝、豌豆骨近侧、尺骨头远侧的实测凹陷。
  // 横纹桡侧有两处凹陷：屈侧 45–55° 是桡动脉沟（太渊），背侧 85–105° 是鼻烟窝（阳溪），中间隔着拇长展肌腱的隆起
  P.LU9 = forearm.at(1, 52);
  P.LI5 = near([1.275, 0.115, 0.238]);
  P.PC7 = forearm.at(1, 0);
  P.HT7 = forearm.at(1, -45);
  P.TE4 = forearm.at(1, -170);
  P.SI5 = forearm.at(1, -112);

  // 前臂：各经沿肘、腕两穴的皮面连线取寸
  P.LU6 = forearm.onLine(P.LU5, P.LU9, tFA(7));
  P.LU7 = forearm.at(tFA(1.5), 82); // 桡骨茎突上方，拇长展肌腱沟
  P.LU8 = forearm.at(tFA(1), 58);
  P.PC4 = forearm.onLine(P.PC3, P.PC7, tFA(5));
  P.PC5 = forearm.onLine(P.PC3, P.PC7, tFA(3));
  P.PC6 = forearm.onLine(P.PC3, P.PC7, tFA(2));
  P.HT4 = forearm.at(tFA(1.5), -45);
  P.HT5 = forearm.at(tFA(1), -45);
  P.HT6 = forearm.at(tFA(0.5), -45);
  P.LI6 = forearm.onLine(P.LI11, P.LI5, tFA(3));
  P.LI7 = forearm.onLine(P.LI11, P.LI5, tFA(5));
  P.LI8 = forearm.onLine(P.LI11, P.LI5, 4 / 12);
  P.LI9 = forearm.onLine(P.LI11, P.LI5, 3 / 12);
  P.LI10 = forearm.onLine(P.LI11, P.LI5, 2 / 12);
  P.TE5 = interosseous(P.TE4, 2);
  P.TE6 = interosseous(P.TE4, 3);
  P.TE7 = L(P.TE6[1] - 0.012, P.TE6[2] - 0.035, 2); // 支沟尺侧，尺骨桡侧缘
  P.TE8 = interosseous(P.TE4, 4);
  P.TE9 = interosseous(P.TE4, (OLECRANON[1] - P.TE4[1]) / dyForearm - 5); // 自鹰嘴尖向下量
  P.SI6 = dorsum(0.1, 0.212); // 尺骨头桡侧凹陷
  P.SI7 = ulnaMedial(P.SI5, 5);

  // 手：掌指关节 2~5 指依次在 (z 0.30, y -0.01)、(0.235, -0.045)、(0.165, -0.063)、(0.10, -0.075)，
  //     食指上 (0.385, -0.13) 的大隆起是近端指间关节；拇指掌指关节 (z 0.34, y 0.095)，第 1 掌骨自 (0.21, 0.135) 至此。
  P.LU10 = hit([1.21, 0.075, 0.278], [-0.8, 0.6, 0])!; // 第 1 掌骨中点桡侧
  P.LU11 = near([1.191, -0.024, 0.446]); // 拇指甲根桡侧角
  P.LI1 = dorsum(0.4555, -0.2365); // 食指甲根桡侧角
  P.LI2 = radialEdge(1.372, -0.04);
  P.LI3 = radialEdge(1.353, 0.016);
  P.LI4 = dorsum(0.282, 0.048); // 第 2 掌骨中点桡侧
  P.PC8 = palm(0.252, -0.005); // 第 2、3 掌骨之间，掌指关节近侧
  P.PC9 = near([1.433, -0.36, 0.354]);
  P.HT8 = palm(0.13, -0.045);
  P.HT9 = dorsum(0.1105, -0.305); // 小指甲根桡侧角
  P.SI1 = dorsum(0.0815, -0.3035); // 小指甲根尺侧角
  P.SI2 = ulnarEdge(1.375, -0.108);
  P.SI3 = ulnarEdge(1.345, -0.05);
  P.SI4 = near([1.29, 0.07, 0.022]);
  P.TE1 = dorsum(0.2385, -0.3265); // 无名指甲根尺侧角
  P.TE2 = dorsum(0.152, -0.136);
  P.TE3 = dorsum(0.137, -0.035);

  // 大腿
  P.ST31 = rectusLine(PUBIS_LOW); // 平耻骨联合下缘
  P.ST32 = rectusLine(abovePatella(6));
  P.ST33 = rectusLine(abovePatella(3));
  P.ST34 = rectusLine(abovePatella(2));
  P.SP10 = F(PATELLA.medial - 0.035, abovePatella(2)); // 髌底内侧端上 2 寸，股内侧肌隆起处
  P.LR9 = thigh.atY(abovePatella(4), -95);
  P.SP11 = F(0.25, PUBIS - 0.02 - (PUBIS - 0.02 - PATELLA.base) / 3); // 冲门→髌底内侧端上 1/3，股动脉处
  P.LR11 = F(0.215, PUBIS - 2 * cunFront); // 气冲下 2、3 寸
  P.LR10 = F(0.23, PUBIS - 3 * cunFront);
  P.GB29 = near(lerp(ASIS, TROCHANTER, 0.5)); // 髂前上棘与大转子连线中点
  P.GB30 = gluteal(1 / 3);
  P.GB31 = thigh.atY(aboveCrease(9), 96); // 髂胫束后缘
  P.GB32 = thigh.atY(aboveCrease(7), 96);
  P.GB33 = L(-1.17, -0.245); // 股骨外上髁 (z -0.18, y -1.17) 后上方，股二头肌腱与髂胫束之间的凹陷
  P.BL36 = B(0.235, GLUTEAL_FOLD); // 臀横纹中点
  P.BL40 = thigh.at(1, 180);
  P.BL37 = backLine(P.BL36, P.BL40, GLUTEAL_FOLD - 6 * cunBack);
  P.BL38 = thigh.atY(P.BL40[1] + cunBack, 160);
  P.BL39 = thigh.at(1, 155);
  P.KI10 = thigh.at(1, -150);
  P.LR8 = thigh.at(1, -120);

  // 小腿
  P.ST35 = F(0.53, -1.318); // 髌韧带外侧凹陷，平髌尖下方
  P.ST36 = leg.at(tLG(3.3), 25);
  P.ST37 = leg.at(tLG(6.3), 25);
  P.ST38 = leg.at(tLG(8.3), 25);
  P.ST39 = leg.at(tLG(9.3), 25);
  P.ST40 = leg.at(tAM(8), 55);
  P.GB34 = leg.at(0.15, 75);
  P.GB35 = leg.at(tAM(7), 105);
  P.GB36 = leg.at(tAM(7), 80);
  P.GB37 = leg.at(tAM(5), 80);
  P.GB38 = leg.at(tAM(4), 78);
  P.GB39 = leg.at(tAM(3), 80);
  // 胫骨内侧缘在 y -1.5~-1.7 处 z≈-0.18，向下移至 y -2.0 处 -0.21、y -2.3 处 -0.25；脾经在其后缘，肝经在内侧面中央
  const aboveMalleolus = (n: number) => MEDIAL_MALLEOLUS[1] + n * cunTibia;
  P.SP9 = tibia(-1.475, -0.19);
  P.SP8 = tibia(-1.475 - 3 * cunTibia, -0.2);
  P.SP7 = tibia(aboveMalleolus(6), -0.232);
  P.SP6 = tibia(aboveMalleolus(3), -0.262);
  P.LR7 = tibia(-1.475, -0.19 - cunTibia);
  P.LR6 = tibia(aboveMalleolus(7), -0.18);
  P.LR5 = tibia(aboveMalleolus(5), -0.208);
  P.KI9 = leg.at(tMM(5), -145);
  P.KI7 = leg.at(tMM(2), -140);
  P.KI8 = leg.at(tMM(2), -118); // 复溜前 0.5 寸，胫骨内侧缘后
  P.BL55 = leg.at(tLG(2), 180);
  P.BL56 = leg.at(tLG(5), 180);
  P.BL57 = leg.at(tLG(8), 180);
  P.BL58 = leg.at(tAM(7), 150);
  P.BL59 = leg.at(tAM(3), 140);

  // 踝周（自踝中心水平射线；内踝尖≈方位 -72°、外踝尖≈124°，跟腱≈180°）
  P.ST41 = ankle(-2.48, 5);
  P.LR4 = ankle(-2.465, -30);
  P.SP5 = ankle(-2.51, -50);
  P.KI3 = ankle(-2.446, -125);
  P.KI4 = ankle(-2.53, -150);
  P.KI5 = ankle(-2.52, -125);
  P.KI6 = ankle(-2.52, -72);
  P.GB40 = ankle(-2.52, 70);
  P.BL60 = ankle(-2.458, 150);
  P.BL62 = ankle(-2.52, 124);
  P.BL61 = ankle(-2.6, 150);

  // 足：足尖朝 +z 略外旋。趾蹼缘 1-2 (x 0.741, z 0.187)、2-3 (0.802, 0.173)、4-5 (0.871, 0.086)；
  //     甲角按各趾甲根实测；跖骨间隙沿足轴向近端收拢。
  P.SP1 = top(0.699, 0.277); // 趾甲根内侧角
  P.LR1 = top(0.769, 0.271); // 趾甲根外侧角
  P.LR2 = top(0.738, 0.174);
  P.LR3 = top(0.7, 0.022);
  P.ST42 = top(0.704, -0.088);
  P.ST43 = top(0.768, 0.062);
  P.ST44 = top(0.797, 0.16);
  P.ST45 = top(0.8285, 0.257); // 第 2 趾甲根外侧角
  P.GB41 = top(0.828, -0.045);
  P.GB42 = top(0.848, 0.012);
  P.GB43 = top(0.871, 0.076);
  P.GB44 = top(0.889, 0.169); // 第 4 趾甲根外侧角
  P.BL67 = top(0.904, 0.12); // 小趾甲根外侧角
  P.SP2 = medialEdge(-2.705, 0.15);
  P.SP3 = medialEdge(-2.705, 0.045);
  P.SP4 = medialEdge(-2.7, -0.08);
  P.KI2 = medialEdge(-2.67, -0.155);
  P.KI1 = sole(0.717, -0.03); // 足跟后缘→第 2、3 趾蹼连线前 1/3
  P.BL63 = lateralEdge(-2.65, -0.16);
  P.BL64 = lateralEdge(-2.69, -0.085);
  P.BL65 = lateralEdge(-2.7, 0.0);
  P.BL66 = lateralEdge(-2.705, 0.07);
  return P;
}

export const SEGMENTS = { upperArm, forearm, thigh, leg };
