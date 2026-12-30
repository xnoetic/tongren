// 胸腹、背腰骶、肩胛穴位（左侧 / 正中线）
// 胸腹：两乳头间 8 寸（本模型乳头 (0.402, 1.239)，横 1 寸≈0.10）；胸骨上窝→胸剑联合 9 寸，胸剑联合→脐 8 寸，脐→耻骨联合上缘 5 寸。
//   肋间隙在乳头线上的高度按「乳头 = 第 4 肋间隙」推定，越近胸骨越高（肋骨自胸骨向外下斜）。
// 背腰：C7 棘突 (0, 1.963) 实测；胸椎棘突间距按本模型躯干比例推定，肩胛下角≈T7、脐≈L3。后正中线旁开 1.5 / 3 寸 = 0.15 / 0.30。
import { F, B, T, Arc, hit, near, type V } from './geo.ts';

const NIP = [1.65, 1.516, 1.383, 1.239, 1.125, 1.012, 0.9]; // 第 1~7 肋间隙在乳头线（x 0.40）上的高度
const STERNAL = [0.02, 0.04, 0.06, 0.09, 0.09, 0.09, 0.09]; // 胸骨旁比乳头线高出的量

/** 第 n 肋间隙在 x 处的高度（x > 0.4 时继续外下斜） */
export function ics(n: number, x: number): number {
  return NIP[n - 1]! + STERNAL[n - 1]! * (1 - x / 0.4);
}

// 棘突尖高度：C7, T1..T12, L1..L5
const SP: number[] = [1.963];
for (let i = 0; i < 12; i++) SP.push(1.893 - i * 0.0912);
SP.push(0.8, 0.71, 0.62, 0.53, 0.44);
const vIndex = (name: string) => (name === 'C7' ? 0 : name[0] === 'T' ? Number(name.slice(1)) : 12 + Number(name.slice(1)));
/** 某棘突下凹陷（与下一棘突之间）的高度 */
export const below = (name: string) => {
  const i = vIndex(name);
  return i + 1 < SP.length ? (SP[i]! + SP[i + 1]!) / 2 : (SP[i]! + SACRAL[0]!) / 2;
};
const SACRAL = [0.36, 0.29, 0.22, 0.15]; // 第 1~4 骶后孔高度
const HIATUS = 0.09;

export function trunkPoints(): Record<string, V> {
  const P: Record<string, V> = {};
  const navel = 0.614;
  const xiphi = ics(5, 0); // 胸剑联合（第 5 肋间隙胸骨端，本模型胸骨下端凹陷处）
  const cUp = (xiphi - navel) / 8;
  const pubis = 0.185; // 耻骨联合上缘（下腹与阴阜交界横纹）
  const cLow = (navel - pubis) / 5;
  const cChest = (1.812 - xiphi) / 9;
  const up = (n: number) => navel + n * cUp;
  const low = (n: number) => navel - n * cLow;

  // 任脉
  P.CV21 = F(0, 1.812 - 1.07 * cChest);
  P.CV20 = F(0, ics(1, 0));
  P.CV19 = F(0, ics(2, 0));
  P.CV18 = F(0, ics(3, 0));
  P.CV17 = F(0, ics(4, 0));
  P.CV16 = F(0, xiphi);
  P.CV15 = F(0, xiphi - cUp);
  P.CV14 = F(0, up(6));
  P.CV13 = F(0, up(5));
  P.CV12 = F(0, up(4));
  P.CV11 = F(0, up(3));
  P.CV10 = F(0, up(2));
  P.CV9 = F(0, up(1));
  P.CV8 = F(0, navel);
  P.CV7 = F(0, low(1));
  P.CV6 = F(0, low(1.5));
  P.CV5 = F(0, low(2));
  P.CV4 = F(0, low(3));
  P.CV3 = F(0, low(4));
  P.CV2 = F(0, pubis);
  P.CV1 = near([0, -0.205, -0.04]);

  // 肾经（腹 0.5 寸、胸 2 寸）
  for (let n = 2; n <= 6; n++) P[`KI${15 + n}`] = F(0.05, up(n));
  P.KI16 = F(0.05, navel);
  for (let n = 1; n <= 5; n++) P[`KI${16 - n}`] = F(0.05, low(n));
  for (let n = 1; n <= 5; n++) P[`KI${27 - n}`] = F(0.2, ics(n, 0.2));
  P.KI27 = F(0.2, 1.785);

  // 胃经（胸 4 寸、腹 2 寸）
  P.ST13 = F(0.38, 1.772);
  P.ST14 = F(0.4, ics(1, 0.4));
  P.ST15 = F(0.4, ics(2, 0.4));
  P.ST16 = F(0.4, ics(3, 0.4));
  P.ST17 = F(0.402, 1.239);
  P.ST18 = F(0.4, ics(5, 0.4));
  for (let n = 1; n <= 6; n++) P[`ST${25 - n}`] = F(0.2, up(n));
  P.ST25 = F(0.2, navel);
  for (let n = 1; n <= 4; n++) P[`ST${25 + n}`] = F(0.2, low(n));
  P.ST30 = F(0.2, pubis);

  // 脾经（腹 4 寸、胸 6 寸）
  P.SP16 = F(0.4, up(3));
  P.SP15 = F(0.4, navel);
  P.SP14 = F(0.4, low(1.3));
  P.SP13 = F(0.4, low(4.3));
  P.SP12 = F(0.33, pubis - 0.02);
  const sixCun = (y: number) => new Arc([0, y, -0.05], [0, 0, 1], [1, 0, 0], 0, 100, 0.25).at(0.615);
  P.SP17 = sixCun(ics(5, 0.55));
  P.SP18 = sixCun(ics(4, 0.55));
  P.SP19 = sixCun(ics(3, 0.55));
  P.SP20 = sixCun(ics(2, 0.55));
  P.SP21 = T(ics(6, 0.55) - 0.06, 90, -0.1);

  // 肝、胆、心包、肺（胸胁）
  P.LR14 = F(0.4, ics(6, 0.4));
  P.LR13 = T(0.8, 78);
  P.LR12 = F(0.25, pubis);
  P.GB24 = F(0.4, ics(7, 0.4));
  P.GB22 = T(ics(4, 0.55) - 0.04, 90, -0.1);
  P.GB23 = T(ics(4, 0.55) - 0.04, 80, -0.1);
  P.GB25 = T(0.73, 110);
  P.GB26 = hit([0, navel, P.LR13[2]], [1, 0, 0])!;
  P.GB27 = F(0.36, low(3));
  P.GB28 = F(0.37, 0.3);
  P.GB29 = near([0.52, 0.05, 0.04]);
  P.GB30 = B(0.4, -0.13);
  P.PC1 = new Arc([0, ics(4, 0.5), -0.05], [0, 0, 1], [1, 0, 0], 0, 100, 0.25).at(0.51);
  P.LU2 = F(0.46, 1.765);
  P.LU1 = F(0.5, 1.665);

  // 督脉、膀胱经背腰骶
  P.GV14 = B(0, below('C7'));
  P.GV13 = B(0, below('T1'));
  P.GV12 = B(0, below('T3'));
  P.GV11 = B(0, below('T5'));
  P.GV10 = B(0, below('T6'));
  P.GV9 = B(0, below('T7'));
  P.GV8 = B(0, below('T9'));
  P.GV7 = B(0, below('T10'));
  P.GV6 = B(0, below('T11'));
  P.GV5 = B(0, below('L1'));
  P.GV4 = B(0, below('L2'));
  P.GV3 = B(0, below('L4'));
  P.GV2 = B(0, HIATUS);
  P.GV1 = B(0.002, -0.16);
  const inner = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T9', 'T10', 'T11', 'T12', 'L1', 'L2', 'L3', 'L4', 'L5'];
  inner.forEach((v, i) => (P[`BL${11 + i}`] = B(0.15, below(v))));
  SACRAL.forEach((y, i) => (P[`BL${27 + i}`] = B(0.15, y)));
  [0.09, 0.08, 0.07, 0.06].forEach((x, i) => (P[`BL${31 + i}`] = B(x, SACRAL[i]!)));
  P.BL35 = B(0.05, -0.06);
  P.BL36 = B(0.16, -0.235);
  const outer = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T9', 'T10', 'T11', 'T12', 'L1', 'L2'];
  outer.forEach((v, i) => (P[`BL${41 + i}`] = B(0.3, below(v))));
  P.BL53 = B(0.3, SACRAL[1]!);
  P.BL54 = B(0.3, SACRAL[3]!);

  // 小肠经肩胛部：冈根 (0.30, T3)、冈中点 (0.48, 1.74)、肩胛下角 (0.33, T7)、腋后纹头 (0.61, 1.30)
  P.SI9 = B(0.61, 1.37);
  P.SI10 = B(0.6, 1.7);
  P.SI11 = B(0.43, 1.61);
  P.SI12 = B(0.47, 1.8);
  P.SI13 = B(0.33, 1.77);
  P.SI14 = B(0.3, below('T1'));
  P.SI15 = B(0.2, below('C7'));
  return P;
}
