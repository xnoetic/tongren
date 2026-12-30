// 体内脏腑与深层结构（ORG:*）的示意位置与大小。
// 左右、前后取解剖学的体表投影；高度一律由标定后的穴位换算（乳头线、胸剑联合、脐、曲骨……），
// 穴位重标时脏腑与体内循行（internal.ts）跟着一起走，不另记一套坐标。
import type { V } from './geo.ts';

export interface Lobe {
  pos: V;
  radii: V;
}
export interface Organ {
  name: string;
  position: V;
  color: string;
  lobes: Lobe[];
}

/** 膈穹隆与胸剑联合大致同高，中心略低 */
export const diaphragmHeight = (at: (id: string) => V) => at('CV16')[1] - 0.04;

export function organs(at: (id: string) => V): Record<string, Organ> {
  const y = (id: string) => at(id)[1];
  const notch = y('CV22'); // 胸骨上窝
  const nipple = y('CV17'); // 平第 4 肋间
  const xiphoid = y('CV16'); // 胸剑联合
  const navel = y('CV8');
  const single = (name: string, color: string, pos: V, radii: V): Organ => ({ name, position: pos, color, lobes: [{ pos, radii }] });

  // 肺尖略高于锁骨，肺底在锁骨中线平第 6 肋
  const lungTop = notch + 0.05;
  const lungBase = xiphoid - 0.11;
  const lung = (lungTop + lungBase) / 2;
  const lungHalf = (lungTop - lungBase) / 2;
  // 心界：上平第 3 肋软骨，下至第 5 肋间
  const heart = nipple + 0.01;
  const liver = xiphoid - 0.16;
  const upper = nipple + 0.04;
  const middle = y('CV12') + 0.03;
  const lower = navel - 0.18;

  return {
    fei: {
      name: '肺',
      position: [0, lung, 0.02],
      color: '#9db4cc',
      lobes: [
        { pos: [0.215, lung, 0], radii: [0.15, lungHalf, 0.15] },
        { pos: [-0.225, lung, 0], radii: [0.16, lungHalf, 0.15] },
      ],
    },
    xin: single('心', '#d95b5b', [0.07, heart, 0.07], [0.12, 0.14, 0.11]),
    xinbao: single('心包', '#c95c8c', [0.06, heart, 0.07], [0.145, 0.165, 0.13]),
    ge: single('膈（贲）', '#c48f65', [0, diaphragmHeight(at), 0.02], [0.37, 0.055, 0.2]),
    gan: {
      name: '肝',
      position: [-0.18, liver, 0.05],
      color: '#4ea67e',
      lobes: [
        { pos: [-0.19, liver, 0.04], radii: [0.2, 0.14, 0.15] },
        { pos: [0, liver + 0.02, 0.1], radii: [0.13, 0.075, 0.08] },
      ],
    },
    dan: single('胆', '#5ec996', [-0.17, y('GB24') + 0.03, 0.12], [0.05, 0.07, 0.05]), // 右锁骨中线内侧平第 9 肋软骨，与日月相应
    wei: single('胃', '#d9a441', [0.12, y('CV12') + 0.04, 0.06], [0.135, 0.16, 0.11]), // 胃募中脘
    pi: single('脾', '#c48836', [0.3, y('BL20') + 0.05, -0.1], [0.075, 0.12, 0.09]), // 左侧第 9–11 肋深面，平脾俞上下
    dachang: {
      name: '大肠',
      position: [0, navel - 0.06, 0.05],
      color: '#cbb894',
      lobes: [
        { pos: [0, navel + 0.11, 0.09], radii: [0.27, 0.06, 0.06] },
        { pos: [0.25, navel - 0.05, 0.03], radii: [0.065, 0.2, 0.065] },
        { pos: [-0.25, navel - 0.05, 0.03], radii: [0.065, 0.2, 0.065] },
      ],
    },
    xiaochang: single('小肠', '#df7a5a', [0, navel - 0.1, 0.08], [0.18, 0.15, 0.1]),
    shen: {
      name: '肾',
      position: [0, y('BL22'), -0.14],
      color: '#6b67cc',
      lobes: [
        { pos: [0.155, y('BL22') + 0.02, -0.14], radii: [0.075, 0.13, 0.065] },
        { pos: [-0.155, y('BL22') - 0.02, -0.14], radii: [0.075, 0.13, 0.065] }, // 右肾略低
      ],
    },
    pangguang: single('膀胱', '#4e9be0', [0, y('CV3') - 0.02, 0.11], [0.1, 0.085, 0.09]),
    sanjiao: {
      name: '三焦',
      position: [0, middle, 0.04],
      color: '#e69b67',
      lobes: [
        { pos: [0, upper, 0.04], radii: [0.22, 0.14, 0.11] },
        { pos: [0, middle, 0.05], radii: [0.22, 0.14, 0.11] },
        { pos: [0, lower, 0.06], radii: [0.2, 0.14, 0.1] },
      ],
    },
    shangjiao: single('上焦', '#e69b67', [0, upper, 0.04], [0.22, 0.15, 0.11]),
    zhongjiao: single('中焦', '#d9a441', [0, middle, 0.05], [0.22, 0.14, 0.11]),
    xiajiao: single('下焦', '#6b67cc', [0, lower, 0.06], [0.2, 0.14, 0.1]),
    hou: single('喉', '#a8c2d4', [0, y('ST9') - 0.08, 0.08], [0.055, 0.12, 0.055]),
    yan: single('咽', '#a8c2d4', [0, y('ST9') + 0.02, 0.03], [0.055, 0.1, 0.055]),
    xiongzhong: single('胸中', '#e8c66a', [0, upper, 0.06], [0.16, 0.14, 0.11]),
    xiongjinei: single('胸脊内', '#7b9acc', [0, y('BL17') + 0.02, -0.22], [0.06, 0.24, 0.06]),
    yaojinei: single('腰脊内', '#7b9acc', [0, y('BL23'), -0.18], [0.065, 0.2, 0.065]),
    baogong: single('胞宫', '#d484b8', [0, y('CV3'), 0.02], [0.09, 0.09, 0.08]),
    gang: single('肛', '#b59472', [0, y('GV1') + 0.025, -0.12], [0.05, 0.06, 0.05]),
    nao: single('脑', '#c4b8e6', [0, 2.58, -0.02], [0.15, 0.14, 0.17]),
    muxi: single('目系', '#7ec4cf', [0.09, 2.48, 0.22], [0.045, 0.04, 0.06]), // 紧接眼球（中心 z 0.29）之后
    erzhong: single('耳中', '#c9a675', [0.21, 2.4, 0.02], [0.04, 0.04, 0.04]),
    sheben: single('舌本', '#cf7c7c', [0, y('CV23') + 0.095, 0.14], [0.055, 0.045, 0.065]),
  };
}
