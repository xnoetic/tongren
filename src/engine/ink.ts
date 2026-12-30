import * as THREE from 'three';
import type { BodyStyle, SceneTheme } from '../types.ts';

/**
 * 线与穴点画在人偶身上，用哪套颜色看的是它压在什么上面，不只看页面明暗：
 * 铜面是深底，明景里也要用亮色；肤色与玉色跟着页面走。
 */
export function inkFor(theme: SceneTheme, style: BodyStyle): SceneTheme {
  return style === 'bronze' ? 'dark' : theme;
}

/** 配色表里的深色是给白纸配的，压到肤色上再沉一档才立得住；色相不变，仍与图例对得上 */
export function inkColor(hex: string, ink: SceneTheme): THREE.Color {
  const color = new THREE.Color(hex);
  return ink === 'light' ? color.multiplyScalar(0.45) : color;
}

/** 自写的着色器都在末尾转到输出色彩空间：明景直接上屏要转，暗景先进后处理，这一句自动不起作用 */
export const INK_OUTPUT = '#include <colorspace_fragment>';
