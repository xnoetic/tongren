// 四肢穴位（左侧）：肢体节段 + 骨度分寸；手足穴按实测指趾、关节位置取体表点
// 骨度：上臂 腋前纹头→肘横纹 9 寸；前臂 肘横纹→腕横纹 12 寸；大腿 股骨大转子→腘横纹 19 寸（髌底≈t 0.85）；
//       小腿 腘横纹→外踝尖 16 寸。前臂掌面自肘窝（朝前）至腕（朝内，掌心对大腿）约旋 90°。
// 角度约定：0 = 屈侧/前面中线，+90 = 桡侧/外侧，180 = 伸侧/后面中线，-90 = 尺侧/内侧
import { Segment, hit, near, type V } from './geo.ts';

const upperArm = new Segment([0.6936, 1.3954, -0.16], [0.96, 0.8666, -0.1234], [0, 0, 1], [0, 0, 1], [1, 0.5, 0]);
const forearm = new Segment([0.984, 0.8653, -0.1264], [1.2693, 0.11, 0.1209], [-0.104, 0.274, 0.956], [-0.931, -0.317, 0.104], [1, 0.4, 0]);
const thigh = new Segment([0.336, -0.227, -0.012], [0.478, -1.3, -0.209], [0.05, 0, 1], [0.05, 0, 1], [1, 0, 0]);
const leg = new Segment([0.478, -1.3, -0.209], [0.578, -2.458, -0.29], [0.15, 0, 1], [0.15, 0, 1], [1, 0, 0]);

const tUA = (cunBelowFold: number) => cunBelowFold / 9;
const tFA = (cunAboveWrist: number) => 1 - cunAboveWrist / 12;
const tTH = (cunAboveCrease: number) => 1 - cunAboveCrease / 19;
const tPB = (cunAbovePatellaBase: number) => 0.85 - cunAbovePatellaBase / 19;
const tLG = (cunBelowCrease: number) => cunBelowCrease / 16;
const tAM = (cunAboveMalleolus: number) => 1 - cunAboveMalleolus / 16;

/** 踝周：自踝中心沿水平方位射线（0 = 前，90 = 外，-90 = 内） */
function ankle(y: number, az: number): V {
  const r = (az * Math.PI) / 180;
  return hit([0.575, y, -0.29], [Math.sin(r), 0, Math.cos(r)])!;
}
const top = (x: number, z: number) => hit([x, -2.2, z], [0, -1, 0])!; // 足背
const sole = (x: number, z: number) => hit([x, -3, z], [0, 1, 0])!; // 足底
const medialEdge = (y: number, z: number) => hit([0.75, y, z], [-1, 0, 0])!;
const lateralEdge = (y: number, z: number) => hit([0.65, y, z], [1, 0, 0])!;

export function limbPoints(): Record<string, V> {
  const P: Record<string, V> = {};

  // 上臂
  P.LU3 = upperArm.at(tUA(3), 35);
  P.LU4 = upperArm.at(tUA(4), 35);
  P.PC2 = upperArm.at(tUA(2), 0);
  P.HT2 = upperArm.at(tUA(6), -55);
  P.LI14 = upperArm.at(tUA(2), 60);
  P.LI13 = upperArm.at(tUA(6), 85);
  P.LI12 = upperArm.at(tUA(8), 110);
  P.TE13 = upperArm.at(0.22, 160);
  P.TE12 = upperArm.at(0.44, 180);
  P.TE11 = upperArm.at(0.78, 180);
  P.TE10 = upperArm.at(0.92, 180);
  P.HT1 = hit([0.585, 1.0, -0.12], [0, 1, 0])!;

  // 肘
  P.LU5 = forearm.at(0, 30);
  P.PC3 = forearm.at(0, -10);
  P.HT3 = forearm.at(0, -80);
  P.LI11 = forearm.at(0, 95);
  P.SI8 = forearm.at(-0.02, -150);

  // 前臂
  P.LU6 = forearm.at(tFA(7), 40);
  P.LU7 = forearm.at(tFA(1.5), 80);
  P.LU8 = forearm.at(tFA(1), 55);
  P.LU9 = forearm.at(1, 50);
  P.PC4 = forearm.at(tFA(5), 0);
  P.PC5 = forearm.at(tFA(3), 0);
  P.PC6 = forearm.at(tFA(2), 0);
  P.PC7 = forearm.at(1, 0);
  P.HT4 = forearm.at(tFA(1.5), -58);
  P.HT5 = forearm.at(tFA(1), -58);
  P.HT6 = forearm.at(tFA(0.5), -58);
  P.HT7 = forearm.at(1, -60);
  const liLine = (t: number) => forearm.at(t, 110 + (95 - 110) * (1 - t));
  P.LI5 = liLine(1);
  P.LI6 = liLine(tFA(3));
  P.LI7 = liLine(tFA(5));
  P.LI8 = liLine(tFA(8));
  P.LI9 = liLine(tFA(9));
  P.LI10 = liLine(tFA(10));
  P.TE4 = forearm.at(1, 180);
  P.TE5 = forearm.at(tFA(2), 180);
  P.TE6 = forearm.at(tFA(3), 180);
  P.TE7 = forearm.at(tFA(3), -160);
  P.TE8 = forearm.at(tFA(4), 180);
  P.TE9 = forearm.at(tFA(7), 180);
  P.SI6 = forearm.at(tFA(1), -150);
  P.SI7 = forearm.at(tFA(5), -110);

  // 手：桡侧 +z、掌面 -x、背面 +x（掌心对大腿）
  P.LU10 = near([1.23, 0.03, 0.425]);
  P.LU11 = near([1.225, -0.055, 0.488]);
  P.LI1 = near([1.395, -0.255, 0.455]);
  P.LI2 = near([1.385, -0.155, 0.438]);
  P.LI3 = near([1.37, -0.095, 0.428]);
  P.LI4 = near([1.37, -0.02, 0.322]);
  P.PC8 = near([1.285, -0.075, 0.29]);
  P.PC9 = near([1.433, -0.36, 0.354]);
  P.HT8 = near([1.3, -0.1, 0.13]);
  P.HT9 = near([1.405, -0.325, 0.116]);
  P.SI1 = near([1.405, -0.325, 0.076]);
  P.SI2 = near([1.385, -0.145, 0.068]);
  P.SI3 = near([1.37, -0.09, 0.052]);
  P.SI4 = near([1.29, 0.07, 0.022]);
  P.SI5 = near([1.27, 0.12, 0.018]);
  P.TE1 = near([1.42, -0.345, 0.222]);
  P.TE2 = near([1.415, -0.135, 0.15]);
  P.TE3 = near([1.4, -0.07, 0.15]);

  // 大腿
  P.ST31 = thigh.at(0.05, 15);
  P.ST32 = thigh.at(tPB(6), 15);
  P.ST33 = thigh.at(tPB(3), 20);
  P.ST34 = thigh.at(tPB(2), 25);
  P.SP10 = thigh.at(tPB(2), -60);
  P.LR9 = thigh.at(tPB(4), -95);
  P.SP11 = thigh.at(0.05, -70); // 髌底内侧端→冲门连线上 1/3（股三角，股动脉处）
  P.LR11 = hit([0.215, -0.04, 5], [0, 0, -1])!; // 腹股沟横纹下、大腿内侧上端
  P.LR10 = hit([0.225, -0.1, 5], [0, 0, -1])!;
  P.GB31 = thigh.at(tTH(9), 90);
  P.GB32 = thigh.at(tTH(7), 90);
  P.GB33 = thigh.at(tTH(0.6), 110);
  P.BL37 = thigh.at(0.007 + 6 / 19, 180);
  P.BL38 = thigh.at(tTH(1), 160);
  P.BL39 = thigh.at(1, 155);
  P.BL40 = thigh.at(1, 180);
  P.KI10 = thigh.at(1, -150);
  P.LR8 = thigh.at(1, -120);

  // 小腿
  P.ST35 = leg.at(0.02, 32);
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
  P.SP9 = leg.at(0.14, -95);
  P.SP8 = leg.at(0.14 + 3 / 16, -95);
  P.SP7 = leg.at(tAM(6), -95);
  P.SP6 = leg.at(tAM(3), -95);
  P.LR7 = leg.at(0.14, -125);
  P.LR6 = leg.at(tAM(7), -50);
  P.LR5 = leg.at(tAM(5), -50);
  P.KI9 = leg.at(tAM(5), -145);
  P.KI8 = leg.at(tAM(2), -100);
  P.KI7 = leg.at(tAM(2), -140);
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

  // 足：足尖朝 +z 略外旋；趾甲角取足背侧缘
  P.SP1 = top(0.675, 0.28);
  P.LR1 = top(0.77, 0.28);
  P.LR2 = top(0.765, 0.185);
  P.LR3 = top(0.695, 0.0);
  P.ST42 = top(0.735, -0.075);
  P.ST43 = top(0.79, 0.07);
  P.ST44 = top(0.825, 0.17);
  P.ST45 = top(0.818, 0.255);
  P.GB41 = top(0.835, -0.04);
  P.GB42 = top(0.87, 0.065);
  P.GB43 = top(0.885, 0.13);
  P.GB44 = top(0.883, 0.165);
  P.BL67 = top(0.905, 0.105);
  P.SP2 = medialEdge(-2.715, 0.13);
  P.SP3 = medialEdge(-2.715, 0.04);
  P.SP4 = medialEdge(-2.7, -0.08);
  P.KI2 = medialEdge(-2.68, -0.15);
  P.KI1 = sole(0.715, 0.02);
  P.BL63 = lateralEdge(-2.65, -0.16);
  P.BL64 = lateralEdge(-2.69, -0.085);
  P.BL65 = lateralEdge(-2.7, 0.01);
  P.BL66 = lateralEdge(-2.705, 0.07);
  return P;
}

export const SEGMENTS = { upperArm, forearm, thigh, leg };
