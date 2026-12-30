import type { BodyStyle, MeridianMode } from './types.ts';

/** 玉质透光：各类图没写浓淡时，按要露出多少里面的东西取值 */
const JADE_BY_MODE: Partial<Record<MeridianMode, number>> = { divergent: 0.46, sinew: 0.64, cutaneous: 0.82 };
const JADE = 0.62;

/** 写实与铜质写到这个浓淡以下，才当作有意要透 */
const SOLID_FROM = 0.6;

/**
 * 读者没拖浓淡时人偶该有多实。
 * 写实与铜质本是不透光的材料：半透着画，肌理和线都发灰；体内的东西另有透视窗露出来，用不着整身变淡。
 */
export function restingOpacity(style: BodyStyle, mode: MeridianMode, asked?: number | null): number {
  const wanted = typeof asked === 'number' ? Math.max(0.15, Math.min(1, asked)) : null;
  if (style === 'jade') return wanted ?? JADE_BY_MODE[mode] ?? JADE;
  return wanted !== null && wanted < SOLID_FROM ? wanted : 1;
}
