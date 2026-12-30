// AtlasData 纯查询函数（迁移自 meridian-atlas/src/data/query.ts）。

import type { AtlasData, AtlasPoint, Meridian, Side, Vec3 } from './types.ts';

export const TOUR_MERIDIAN_IDS = ['lu', 'li', 'st', 'sp', 'ht', 'si', 'bl', 'ki', 'pc', 'te', 'gb', 'lr'] as const;

export function getMeridian(data: AtlasData, id: string): Meridian | undefined {
  return data.meridians.find((item) => item.id === id);
}

export function getPoint(data: AtlasData, id: string): AtlasPoint | undefined {
  return data.points[id];
}

export function getTourPointIds(meridian: Meridian): string[] {
  return meridian.tourPointIds ?? meridian.pointIds;
}

export function getMeridianPointIds(meridian: Meridian): string[] {
  return [...new Set([...meridian.pointIds, ...(meridian.tourPointIds ?? []), ...meridian.pointRefs])];
}

export function sideIndex(point: AtlasPoint, side: Side): number {
  return point.positions.length > 1 && side === 'right' ? 1 : 0;
}

export function pointPosition(point: AtlasPoint, side: Side): Vec3 {
  const pos = point.positions[sideIndex(point, side)] ?? point.positions[0];
  if (!pos) throw new Error(`${point.id} has no positions`);
  return pos;
}

export function stripTones(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}

export function searchPoints(data: AtlasData, query: string, limit = 24): AtlasPoint[] {
  const raw = query.trim();
  if (!raw) return [];
  const upper = raw.toUpperCase().replace(/\s+/g, '');
  const plain = stripTones(raw).toLowerCase().replace(/\s+/g, '');
  const scored: Array<[number, AtlasPoint]> = [];
  for (const point of Object.values(data.points)) {
    let score = -1;
    if (point.id === upper) score = 100;
    else if (point.name === raw) score = 90;
    else if (point.id.startsWith(upper)) score = 70;
    else if (point.name.includes(raw)) score = 60;
    else if (plain && stripTones(point.pinyin).toLowerCase().replace(/\s+/g, '').includes(plain)) score = 40;
    if (score >= 0) scored.push([score, point]);
  }
  scored.sort((a, b) => b[0] - a[0] || naturalCompare(a[1].id, b[1].id));
  return scored.slice(0, limit).map(([, point]) => point);
}
