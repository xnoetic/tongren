// 十二正经体内循行的站点位置。站名与次序逐条照 source/internal-routes.json 的 label（《灵枢·经脉》），这里只定每一站落在哪。
// 名为空的站是为走向补的途经点，不标名。肝、胆在右，肝经与胆经的体内段取右侧，免得横跨躯干；其余取左侧。
import { lerp, near, type V } from './geo.ts';
import { diaphragmHeight, type Organ } from './organs.ts';

export type Station = [name: string, at: V];

export function internalStations(at: (id: string, side?: 0 | 1) => V, org: Record<string, Organ>): Record<string, Station[][]> {
  const o = (id: string, lobe = 0): V => org[id]!.lobes[lobe]!.pos;
  const ge = diaphragmHeight(at);
  const through = (x: number, z: number): V => [x, ge, z];
  const lung = o('fei');
  const heart = o('xin');
  const stomach = o('wei');
  const colon = o('dachang', 1); // 降结肠
  const spleen = o('pi');
  const kidney = o('shen');
  const bladder: V = [0.03, o('pangguang')[1], o('pangguang')[2]];
  const small: V = [0.02, o('xiaochang')[1], o('xiaochang')[2]];
  const cardia: V = [0.05, ge - 0.07, 0.02]; // 胃上口（贲门）在膈下
  const pylorus: V = [-0.02, stomach[1] + 0.02, 0.1]; // 胃下口（幽门）平第 1 腰椎
  const chest = o('xiongzhong');
  const heartCords: V = [0.05, heart[1] + 0.13, 0.03]; // 心系：心底出入的大血管
  const throat: V = [0.03, o('hou')[1] + 0.02, 0.07];
  const pharynx: V = [0.05, o('yan')[1], 0.03];
  const tongue = o('sheben');
  const behindMouth: V = [0.075, 2.32, 0.06]; // 口腔之后，直上目系
  const eyes = o('muxi');
  const right = ([x, y, z]: V): V => [-x, y, z];
  const liver = o('gan');
  const gall = o('dan');
  const middle = o('zhongjiao');
  const lower = o('xiajiao');
  const pericardium: V = [0.1, heart[1] - 0.02, 0.07];

  return {
    lu: [[
      ['中焦', middle],
      ['下络大肠', colon],
      ['还循胃口', cardia],
      ['上膈', through(0.09, 0.02)],
      ['属肺', [lung[0], lung[1] - 0.06, 0.03]],
      ['肺系', [0.02, at('LU1')[1] + 0.05, 0.03]], // 气管上段，横出处与中府同高
      ['横出腋下', at('LU1')],
    ]],
    li: [[
      ['缺盆', at('ST12')],
      ['络肺', [lung[0], lung[1], 0.03]],
      ['下膈', through(0.22, 0.03)],
      ['属大肠', colon],
    ]],
    st: [
      [
        ['喉咙', throat],
        ['', [0.17, at('ST12')[1] + 0.01, 0.04]],
        ['缺盆', at('ST12')],
        ['下膈', through(0.18, 0.05)],
        ['属胃', stomach],
        ['络脾', spleen],
      ],
      [
        ['胃口', pylorus],
        ['腹里', [0.12, at('CV8')[1] - 0.12, 0.14]],
        ['气街', at('ST30')],
      ],
    ],
    sp: [
      [
        ['入腹', at('SP12')],
        ['属脾', spleen],
        ['络胃', stomach],
        ['上膈', through(0.06, 0.03)],
        ['挟咽', pharynx],
        ['舌本', tongue],
      ],
      [
        ['胃别', [stomach[0] + 0.03, stomach[1] + 0.05, 0.1]],
        ['上膈', through(0.12, 0.1)],
        ['注心中', heart],
      ],
    ],
    ht: [
      [
        ['心中', [heart[0] + 0.02, heart[1] - 0.02, heart[2]]],
        ['心系', heartCords],
        ['下膈', through(-0.01, 0.03)],
        ['络小肠', small],
      ],
      [
        ['心系', heartCords],
        ['上挟咽', pharynx],
        ['', behindMouth],
        ['系目系', eyes],
      ],
      [
        ['心系', heartCords],
        ['却上肺', [lung[0], heartCords[1] + 0.09, 0.02]],
        ['下出腋下', at('HT1')],
      ],
    ],
    si: [[
      ['缺盆', at('ST12')],
      ['络心', [heart[0] + 0.03, heart[1] + 0.03, heart[2]]],
      ['循咽', [0.02, heart[1] - 0.05, -0.05]], // 咽兼指食道，沿食道下膈
      ['下膈', through(0.03, -0.02)],
      ['抵胃', stomach],
      ['属小肠', small],
    ]],
    bl: [
      [
        ['巅', at('GV20')],
        ['入络脑', o('nao')],
        ['还出', at('GV17')],
        ['', near(lerp(at('GV17'), at('BL10'), 0.5))],
        ['别下项', at('BL10')],
      ],
      [
        ['腰中', at('BL23')],
        ['入循膂', [0.13, at('BL22')[1] + 0.05, -0.24]], // 脊旁深层肌
        ['络肾', kidney],
        ['属膀胱', bladder],
      ],
    ],
    ki: [
      [
        ['', at('GV1')],
        ['贯脊', [0, at('BL25')[1] - 0.06, -0.2]],
        ['属肾', kidney],
        ['络膀胱', bladder],
      ],
      [
        ['肾', kidney],
        ['贯肝膈', [0.03, liver[1] + 0.02, 0.09]], // 过肝左叶上贯膈
        ['', through(0.08, 0.06)],
        ['入肺', [lung[0], lung[1] - 0.02, 0.03]],
        ['循喉咙', throat],
        ['挟舌本', [0.03, tongue[1], tongue[2]]],
      ],
      [
        ['肺', [lung[0], lung[1] - 0.02, 0.03]],
        ['络心', heart],
        ['注胸中', [chest[0], chest[1] + 0.06, 0.1]],
      ],
    ],
    pc: [
      [
        ['胸中', [chest[0], chest[1] + 0.06, 0.1]],
        ['属心包络', pericardium],
        ['下膈', through(0.04, 0.05)],
        ['', middle],
        ['历络三焦', lower],
      ],
      [
        ['胸', [chest[0], chest[1] + 0.06, 0.1]],
        ['出胁', lerp([chest[0], chest[1] + 0.06, 0.1], at('PC1'), 0.72)],
        ['下腋三寸', at('PC1')],
        ['抵腋下', near([0.55, at('HT1')[1] + 0.05, 0.02])],
      ],
    ],
    te: [[
      ['缺盆', at('ST12')],
      ['布膻中', [0, at('CV17')[1] + 0.05, 0.13]],
      ['散落心包', pericardium],
      ['下膈', through(0.03, 0.05)],
      ['', middle],
      ['循属三焦', lower],
    ]],
    gb: [[
      ['缺盆', at('ST12', 1)],
      ['胸中', [-0.06, chest[1], 0.07]],
      ['贯膈', through(-0.13, 0.05)],
      ['络肝', liver],
      ['属胆', gall],
      ['循胁里', [-0.35, at('LR13')[1] - 0.06, 0.06]],
      ['气街', at('ST30', 1)],
      ['', [-0.1, at('CV2')[1] - 0.05, 0.25]], // 绕毛际：曲骨旁阴毛上缘
      ['髀厌', at('GB30', 1)],
    ]],
    lr: [
      [
        ['小腹', at('LR12', 1)],
        ['挟胃', [-0.02, stomach[1] - 0.05, 0.1]],
        ['属肝', liver],
        ['络胆', gall],
        ['贯膈', through(-0.27, 0.05)],
        ['胁肋', [-0.36, at('CV17')[1], 0.09]],
        ['喉咙后', [-0.03, throat[1], -0.02]],
        ['颃颡', [-0.04, 2.3, 0.08]], // 咽上腭后、通鼻处
        ['目系', right(eyes)],
        ['出额', near([-0.1, 2.66, 0.4])],
        ['巅', at('GV20')],
      ],
      [
        ['目系', right(eyes)],
        ['下颊里', [-0.15, 2.32, 0.2]],
        ['环唇内', near([0, at('CV24')[1] + 0.055, 0.5])],
      ],
      [
        ['肝别', [liver[0] - 0.03, liver[1] + 0.05, 0.02]],
        ['贯膈', through(-0.25, -0.01)],
        ['上注肺', [-lung[0], lung[1] - 0.04, 0.03]],
      ],
    ],
  };
}
