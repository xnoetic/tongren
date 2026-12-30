// 经脉五行与明暗双主题配色表。
// 暗底（铜镜玄夜）沿用 meridian-atlas 五行流光色；
// 明底（朱批素笺）压低极亮浅色的明度，确保在白纸/宣纸底面上条条清晰锐利。

import type { BladderBranch, Element, SceneTheme, YinYang } from './types.ts';

export interface MeridianPaletteEntry {
  element: Element;
  yinyang: YinYang;
  dark: string;
  light: string;
}

export const MERIDIAN_PALETTE: Record<string, MeridianPaletteEntry> = {
  lu: { element: 'metal', yinyang: 'yin', dark: '#b8c4d6', light: '#5c728a' },
  li: { element: 'metal', yinyang: 'yang', dark: '#efe6d2', light: '#9c7838' },
  st: { element: 'earth', yinyang: 'yang', dark: '#f2b94b', light: '#b57414' },
  sp: { element: 'earth', yinyang: 'yin', dark: '#c98a2e', light: '#8f5a12' },
  ht: { element: 'fire', yinyang: 'yin', dark: '#e5484d', light: '#b5282c' },
  si: { element: 'fire', yinyang: 'yang', dark: '#ff6b4a', light: '#c43e21' },
  bl: { element: 'water', yinyang: 'yang', dark: '#4aa8ff', light: '#1d6ab5' },
  ki: { element: 'water', yinyang: 'yin', dark: '#6a5cff', light: '#4538b8' },
  pc: { element: 'fire', yinyang: 'yin', dark: '#c2417a', light: '#992359' },
  te: { element: 'fire', yinyang: 'yang', dark: '#ff9e6d', light: '#b85423' },
  gb: { element: 'wood', yinyang: 'yang', dark: '#5ee6a8', light: '#1d8258' },
  lr: { element: 'wood', yinyang: 'yin', dark: '#2fae7a', light: '#156b47' },
  cv: { element: 'none', yinyang: 'yin', dark: '#e8c66a', light: '#a67414' },
  gv: { element: 'none', yinyang: 'yang', dark: '#fff0b8', light: '#b84222' },
  chong: { element: 'none', yinyang: 'yin', dark: '#c084fc', light: '#7b3fb8' },
  dai: { element: 'none', yinyang: 'yang', dark: '#f0abfc', light: '#9c3b8e' },
  yinqiao: { element: 'none', yinyang: 'yin', dark: '#818cf8', light: '#444eb0' },
  yangqiao: { element: 'none', yinyang: 'yang', dark: '#67e8f9', light: '#187d8f' },
  yinwei: { element: 'none', yinyang: 'yin', dark: '#a78bfa', light: '#6648b8' },
  yangwei: { element: 'none', yinyang: 'yang', dark: '#5eead4', light: '#157d70' },
};

export interface MeridianMeta {
  element: Element;
  yinyang: YinYang;
  color: string;
}

/** 供数据构建管线与外部调用兼容的经脉元数据（默认色取暗底流光色） */
export const MERIDIAN_META: Record<string, MeridianMeta> = Object.fromEntries(
  Object.entries(MERIDIAN_PALETTE).map(([id, entry]) => [
    id,
    { element: entry.element, yinyang: entry.yinyang, color: entry.dark },
  ]),
);

export function meridianColor(id: string, theme: SceneTheme, fallback = '#e8c66a'): string {
  const entry = MERIDIAN_PALETTE[id];
  if (!entry) return fallback;
  return theme === 'light' ? entry.light : entry.dark;
}

export const BLADDER_BRANCH_COLORS: Record<SceneTheme, Record<BladderBranch, string>> = {
  dark: { inner: '#3d8bff', outer: '#9fe8ff' },
  light: { inner: '#1d5eb8', outer: '#1d85a6' },
};

export const BLADDER_BRANCH_LABELS: Record<BladderBranch, string> = {
  inner: '背部内侧线（第一侧线，旁开 1.5 寸）',
  outer: '背部外侧线（第二侧线，旁开 3 寸）',
};

export const ELEMENT_LABELS: Record<Element, string> = {
  wood: '木',
  fire: '火',
  earth: '土',
  metal: '金',
  water: '水',
  none: '',
};
