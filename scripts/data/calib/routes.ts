// 经络体表路线控制点：穴位编号（按所在侧取位）+ 必要航点（左侧坐标，右侧镜像）。
// 航点只用于让两穴之间的连线沿传统循行贴着体表走，避免穿过体内、绕错侧或越过耳廓。
// 'GB26:L' / 'GB26:R' 可显式指定侧别（正中路线需要跨左右两侧时使用）。
import { F, B, T, L, near, type V } from './geo.ts';
import { radial } from './head.ts';
import { SEGMENTS } from './limbs.ts';
import { AXILLARY_FOLD } from './landmarks.ts';

export type Token = string | V;
export interface RouteDef {
  side: 'bilateral' | 'midline';
  paths: Token[][];
}

const range = (code: string, a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => `${code}${a + i}`);

export function routes(): Record<string, RouteDef> {
  const { upperArm, forearm, thigh, leg } = SEGMENTS;
  const bi = (...paths: Token[][]): RouteDef => ({ side: 'bilateral', paths });
  const mid = (...paths: Token[][]): RouteDef => ({ side: 'midline', paths });
  const groin = F(0.17, 0.05); // 腹股沟（阴器外侧）
  const axFold = F(...AXILLARY_FOLD); // 腋前纹头

  return {
    lu: bi(['LU1', 'LU2', 'LU3', 'LU4', 'LU5', 'LU6', forearm.at(0.62, 50), forearm.at(0.76, 62), ...range('LU', 7, 11)]),
    li: bi([...range('LI', 1, 18), 'ST5', 'ST4', 'LI19', 'LI20']),
    // 面部支：承泣下行至地仓，绕颊车上耳前至头维；主干：自大迎下人迎循胸腹下行至足
    st: bi(range('ST', 1, 8), ['ST5', ...range('ST', 9, 45)]),
    sp: bi(range('SP', 1, 21)),
    ht: bi(['HT1', 'HT2', 'HT3', forearm.at(0.25, -60), forearm.at(0.6, -58), ...range('HT', 4, 9)]),
    si: bi([...range('SI', 1, 8), upperArm.at(0.7, -160), upperArm.at(0.35, -168), ...range('SI', 9, 19)]),
    // 膀胱经：内侧线（睛明→委中）与外侧线（附分→秩边，循股外后廉合于委中→至阴）
    bl: bi(range('BL', 1, 40), [...range('BL', 41, 54), thigh.at(0.15, 172), thigh.at(0.45, 168), thigh.at(0.75, 168), 'BL40', ...range('BL', 55, 67)]),
    ki: bi([...range('KI', 1, 10), thigh.at(0.8, -135), thigh.at(0.5, -115), thigh.at(0.2, -95), groin, ...range('KI', 11, 27)]),
    pc: bi(['PC1', axFold, ...range('PC', 2, 9)]),
    te: bi([...range('TE', 1, 20), L(2.49, 0.09), 'TE21', 'TE22', 'TE23']),
    gb: bi([
      ...range('GB', 1, 12),
      radial([0.24, 2.47, -0.07]),
      radial([0.26, 2.62, 0.0]),
      radial([0.23, 2.72, 0.14]),
      ...range('GB', 13, 21),
      F(0.36, 1.84),
      F(0.47, 1.55),
      axFold,
      T(1.27, 80),
      ...range('GB', 22, 44),
    ]),
    lr: bi([...range('LR', 1, 9), thigh.at(0.45, -88), thigh.at(0.2, -80), ...range('LR', 10, 14)]),
    cv: mid(range('CV', 1, 24)),
    gv: mid([...range('GV', 1, 24), F(0, 2.6), F(0, 2.5), F(0, 2.43), ...range('GV', 25, 28)]),

    // 奇经八脉（体表示意）：路线依次经过 atlas.yml 的 tour_points（交会穴），run.ts 会校验顺序
    chong: bi(
      ['CV1', near([0.12, -0.13, 0.02]), 'ST30', ...range('KI', 11, 15), 'CV7', ...range('KI', 16, 27)],
      // 下行支：出气街，循阴股内廉，入腘中，伏行骭骨内，下至内踝之后
      ['ST30', thigh.at(0.25, -90), thigh.at(0.6, -110), 'KI10', leg.at(0.5, -110), 'KI8', 'KI6'],
    ),
    // 带脉绕身一周：左右各半圈，自背部命门起，经带脉、五枢、维道至前正中
    dai: bi(['GV4', B(0.15, 0.665), B(0.3, 0.665), T(0.66, 112), 'GB26', 'GB27', 'GB28', F(0.18, 0.335), F(0, 0.34)]),
    // 出人迎之前、入頄：越下颌缘时要给航点，否则最近点会吸附到口腔内壁
    yinqiao: bi(['KI6', 'KI8', leg.at(0.45, -105), leg.at(0.1, -120), thigh.at(0.75, -100), thigh.at(0.35, -90), groin, F(0.12, 0.6), F(0.12, 1.3), 'ST12', 'ST9', F(0.13, 2.15), F(0.118, 2.25), 'ST3', 'BL1']),
    yangqiao: bi([
      'BL62',
      'BL61',
      'BL59',
      leg.at(0.5, 115),
      leg.at(0.1, 110),
      thigh.at(0.6, 100),
      thigh.at(0.2, 100),
      'GB29',
      T(0.5, 95),
      T(0.95, 100),
      B(0.6, 1.33),
      'SI10',
      'LI15',
      'LI16',
      'LI17',
      'LI18',
      'ST5',
      'ST4',
      'ST3',
      'ST1',
      'BL1',
      radial([0.07, 2.74, 0.27]),
      radial([0.09, 2.84, 0.0]),
      radial([0.11, 2.6, -0.24]),
      'GB20',
    ]),
    yinwei: bi(['KI9', leg.at(0.3, -110), thigh.at(0.8, -95), thigh.at(0.4, -85), thigh.at(0.08, -75), 'SP13', 'SP15', 'SP16', 'LR14', F(0.25, 1.4), F(0.1, 1.7), 'CV22', 'CV23']),
    yangwei: bi([
      'BL63',
      'GB35',
      leg.at(0.15, 95),
      thigh.at(0.7, 95),
      thigh.at(0.3, 92),
      'GB29',
      T(0.6, 100),
      T(1.0, 105),
      B(0.6, 1.33),
      'SI10',
      'TE15',
      'GB21',
      'SI16',
      'SI17',
      'GB2',
      'GB6',
      'GB4',
      'ST8',
      ...range('GB', 13, 20),
      'GV16',
      'GV15',
    ]),
  };
}
