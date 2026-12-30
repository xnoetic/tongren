// 头面、颈项、肩上穴位（左侧 / 正中线）：骨度分寸 + 本模型实测体表标志
// 实测标志（世界坐标）：内眦 (0.061, 2.468)、外眦 (0.143, 2.479)、瞳孔 x≈0.10、眉 y≈2.525~2.535、
// 鼻尖 y 2.37、鼻翼外缘 x≈0.064、口角 (0.091, 2.243)、颏唇沟 y≈2.183、下颌角 (0.207, 2.23, 0.163)、
// 耳屏前缘 z≈0.075、耳尖 (y 2.505, z 0.015)、耳垂下缘 y 2.323、胸骨上窝 (0, 1.812)、C7 棘突 (0, 1.963)、肩峰外端 (0.712, 1.779)
import { F, L, T, Scalp, Arc, hit, lerp, dist, type V } from './geo.ts';

const HC: V = [0, 2.55, 0];

/** 自头心朝目标方向射出取体表点（目标在体表附近即可，避开耳廓） */
export function radial(p: V): V {
  const h = hit(HC, [p[0] - HC[0], p[1] - HC[1], p[2] - HC[2]]);
  if (!h) throw new Error(`radial miss ${p}`);
  return h;
}

/** 绕头心转动：daz 向后（-z）为正，del 向上为正，单位度 */
function rotate(p: V, daz: number, del: number): V {
  const d = [p[0] - HC[0], p[1] - HC[1], p[2] - HC[2]];
  const r = Math.hypot(d[0]!, d[1]!, d[2]!);
  let az = Math.atan2(d[0]!, d[2]!);
  let el = Math.asin(d[1]! / r);
  az += (daz * Math.PI) / 180;
  el += (del * Math.PI) / 180;
  return radial([HC[0] + Math.cos(el) * Math.sin(az), HC[1] + Math.sin(el), HC[2] + Math.cos(el) * Math.cos(az)]);
}

/** 折线按弧长比例取点并径向投到头皮 */
function along(pts: V[], f: number): V {
  const seg = pts.slice(1).map((p, i) => dist(pts[i]!, p));
  let s = f * seg.reduce((a, b) => a + b, 0);
  for (let i = 0; i < seg.length; i++) {
    if (s <= seg[i]! || i === seg.length - 1) return radial(lerp(pts[i]!, pts[i + 1]!, Math.min(1, s / seg[i]!)));
    s -= seg[i]!;
  }
  return radial(pts[pts.length - 1]!);
}

export function headPoints(): Record<string, V> {
  const P: Record<string, V> = {};
  const sc = new Scalp(HC);

  // 纵寸：眉间→前发际 3 寸、前发际→百会 5 寸（额部 1 寸≈0.067）；百会→后发际 7 寸按本模型实测另算
  const cV = 0.067;
  const sG = sc.front(2.532);
  const sF = sG + 3 * cV;
  const sV = sF + 5 * cV;
  const sB = sc.back(2.2);
  const cB = (sB - sV) / 7;
  // 横寸：头维间 9 寸（额部 1 寸≈0.046）；枕部完骨间 9 寸（1 寸≈0.045）
  const cLat = 0.046;
  const cBack = 0.045;

  // 督脉头部
  P.GV24 = sc.at(sF + 0.5 * cV);
  P.GV23 = sc.at(sF + 1 * cV);
  P.GV22 = sc.at(sF + 2 * cV);
  P.GV21 = sc.at(sF + 3.5 * cV);
  P.GV20 = sc.at(sV);
  P.GV19 = sc.at(sV + 1.5 * cB);
  P.GV18 = sc.at(sV + 3 * cB);
  P.GV17 = sc.at(sV + 4.5 * cB);
  P.GV16 = sc.at(sB - 1 * cB);
  P.GV15 = sc.at(sB - 0.5 * cB);

  // 膀胱经头部（旁开 1.5 寸）
  P.BL3 = sc.lateral(sF + 0.5 * cV, 0.045);
  P.BL4 = sc.lateral(sF + 0.5 * cV, 1.5 * cLat);
  P.BL5 = sc.lateral(sF + 1 * cV, 1.5 * cLat);
  P.BL6 = sc.lateral(sF + 2.5 * cV, 1.5 * cLat);
  P.BL7 = sc.lateral(sF + 4 * cV, 1.5 * cLat);
  P.BL8 = sc.lateral(sF + 5.5 * cV, 1.5 * cLat);
  P.BL9 = sc.lateral(sV + 4.5 * cB, 1.3 * cBack);
  P.BL10 = sc.lateral(sB - 0.5 * cB, 1.5 * cBack);

  // 胆经头部（瞳孔直上 2.25 寸线、神庭旁开 3 寸、头维）
  P.GB15 = sc.lateral(sF + 0.5 * cV, 2.25 * cLat);
  P.GB16 = sc.lateral(sF + 1.5 * cV, 2.25 * cLat);
  P.GB17 = sc.lateral(sF + 2.5 * cV, 2.25 * cLat);
  P.GB18 = sc.lateral(sF + 4 * cV, 2.25 * cLat);
  P.GB13 = sc.lateral(sF + 0.5 * cV, 3 * cLat);
  P.ST8 = sc.lateral(sF + 0.5 * cV, 4.5 * cLat);
  P.GB19 = sc.lateral(sV + 4.5 * cB, 0.125);

  // 面部（正面射线）
  P.BL1 = F(0.052, 2.479);
  P.BL2 = F(0.047, 2.525);
  P.TE23 = F(0.158, 2.524);
  P.GB1 = F(0.175, 2.479);
  P.GB14 = F(0.1, 2.602);
  P.ST1 = F(0.102, 2.447);
  P.ST2 = F(0.102, 2.415);
  P.ST3 = F(0.102, 2.345);
  P.ST4 = F(0.122, 2.243);
  P.LI20 = F(0.069, 2.352);
  P.LI19 = F(0.044, 2.305);
  P.SI18 = F(0.143, 2.375);
  P.GV25 = F(0, 2.37);
  P.GV26 = F(0, 2.304);
  P.GV27 = F(0, 2.264);
  P.GV28 = F(0, 2.252);
  P.CV24 = F(0, 2.183);

  // 耳前、颧弓、下颌
  P.GB2 = L(2.372, 0.088);
  P.SI19 = L(2.395, 0.088);
  P.TE21 = L(2.418, 0.088);
  P.TE22 = L(2.468, 0.102);
  P.GB7 = L(2.505, 0.098);
  P.ST7 = L(2.385, 0.145);
  P.GB3 = L(2.43, 0.145);
  P.ST6 = L(2.27, 0.215);
  P.ST5 = L(2.17, 0.235);
  P.SI17 = L(2.215, 0.112);
  P.TE16 = L(2.235, -0.045);

  // 耳后、颞部
  P.TE17 = hit([0.1, 2.322, 0.01], [1, 0, 0.02])!;
  P.GB12 = radial([0.18, 2.285, -0.065]);
  P.TE20 = L(2.528, 0.015);
  const side = new Arc([0, 2.55, 0.015], [1, 0, 0], [0, 1, 0], -5, 85, 0.2);
  P.GB8 = side.at(side.sOf(P.TE20) + 1.5 * cV);
  P.GB9 = rotate(P.GB8, 8, 1.5);
  const mastoidArc: V = [0.215, 2.46, -0.095]; // 耳后乳突上方弧线中点（绕开耳廓）
  P.GB10 = along([P.GB9, mastoidArc, P.GB12], 1 / 3);
  P.GB11 = along([P.GB9, mastoidArc, P.GB12], 2 / 3);
  const retro: V = [0.212, 2.42, -0.062]; // 耳根后沟中点
  P.TE18 = along([P.TE17, retro, P.TE20], 1 / 3);
  P.TE19 = along([P.TE17, retro, P.TE20], 2 / 3);
  P.GB4 = along([P.ST8, P.GB7], 0.25);
  P.GB5 = along([P.ST8, P.GB7], 0.5);
  P.GB6 = along([P.ST8, P.GB7], 0.75);

  // 颈部
  P.CV23 = F(0, 2.066);
  P.CV22 = F(0, 1.812);
  P.ST9 = F(0.075, 2.025);
  P.LI18 = T(2.025, 62, -0.02);
  P.SI16 = T(2.025, 90, -0.02);
  P.ST11 = F(0.06, 1.835);
  P.ST10 = F(0.07, 1.935);
  P.LI17 = F(0.17, 1.935); // 扶突直下、与水突同高，胸锁乳突肌后缘旁
  P.ST12 = F(0.32, 1.845);
  P.GB20 = hit([0.115, 2.3, -5], [0, 0, 1])!;

  // 肩上（自体内向上 / 自肩关节中心向外射线）
  P.GB21 = hit([0.356, 1.6, -0.13], [0, 1, 0])!;
  const shoulder: V = [0.62, 1.68, -0.1];
  P.LI15 = hit(shoulder, [0.45, 0.25, 0.85])!;
  P.TE14 = hit(shoulder, [0.55, 0.25, -0.6])!;
  P.LI16 = hit(shoulder, [-0.15, 1, -0.3])!;
  P.TE15 = hit([0.36, 1.865, -5], [0, 0, 1])!;
  return P;
}
