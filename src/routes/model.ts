// 路线页纯函数：地址参数、画法、叠加层、站卡与提示。不访问 DOM、时钟与存储。

import type { AtlasData, CameraView, RouteOverlay, Side } from '../types.ts';
import type { RouteGroup, RouteHint, RouteLink, RouteStation, RouteVariant, WakeRoute, WakeRoutesData } from './types.ts';

/** ?r=<路线 id>；缺省或未知 id 时取第一条 */
export function routeIdFromSearch(data: WakeRoutesData, search: string): string {
  const first = data.routes[0];
  if (!first) throw new Error('wake-routes.json 没有路线');
  const id = new URLSearchParams(search).get('r');
  return id && data.routes.some((route) => route.id === id) ? id : first.id;
}

/** 把查询串里的 r 换成 routeId（没有就追加到末尾），其余参数原样保留（不重新编码，?fallback 保持没有等号）；返回以 ? 开头的串 */
export function searchWithRoute(search: string, routeId: string): string {
  const raw = search.startsWith('?') ? search.slice(1) : search;
  const parts = raw ? raw.split('&') : [];
  const value = encodeURIComponent(routeId);
  const index = parts.findIndex((part) => part === 'r' || part.startsWith('r='));
  if (index >= 0) parts[index] = `r=${value}`;
  else parts.push(`r=${value}`);
  return `?${parts.join('&')}`;
}

/** 未知 id 抛错 */
export function getRoute(data: WakeRoutesData, routeId: string): WakeRoute {
  const route = data.routes.find((item) => item.id === routeId);
  if (!route) throw new Error('unknown route: ' + routeId);
  return route;
}

/** 未知 id 抛错 */
export function getGroup(data: WakeRoutesData, groupId: string): RouteGroup {
  const group = data.groups.find((item) => item.id === groupId);
  if (!group) throw new Error('unknown route group: ' + groupId);
  return group;
}

/** 路线有画法时：chosen 是其中之一就返回它，否则返回第一项（默认画法）；路线没有画法时返回 null */
export function resolveVariantId(route: WakeRoute, chosen: string | undefined): string | null {
  const first = route.variants[0];
  if (!first) return null;
  return chosen && route.variants.some((variant) => variant.id === chosen) ? chosen : first.id;
}

/** 所选画法那一段（from→to）换成该画法的 links，其余段用 route.links；按 from 升序，同段保持原顺序。null 或默认画法时与 route.links 相同 */
export function routeLinks(route: WakeRoute, variantId: string | null): RouteLink[] {
  const variant = variantId ? route.variants.find((item) => item.id === variantId) : undefined;
  if (!variant) return route.links;
  return [
    ...route.links.filter((link) => !(link.from === variant.from && link.to === variant.to)),
    ...variant.links,
  ].sort((a, b) => a.from - b.from);
}

/** 转成引擎叠加层：标记只取 position/normal/kind，连线只取 from/to/points */
export function routeOverlay(route: WakeRoute, color: string, variantId: string | null): RouteOverlay {
  return {
    color,
    style: 'dashed',
    stations: route.stations.map((station, idx) => ({
      id: `${route.id}-${idx}`,
      label: station.name,
      kind: station.kind === 'landmark' ? 'landmark' : 'point',
      markers: station.markers.map((marker) => ({ position: marker.position, normal: marker.normal, kind: marker.kind })),
    })),
    links: routeLinks(route, variantId).map((link) => ({ from: link.from, to: link.to, points: link.points })),
  };
}

/** 站点在所选一侧的机位（station.views[side]） */
export function stationView(station: RouteStation, side: Side): CameraView {
  return station.views[side];
}

/** 第 index 站之后 count 站（不含本站，默认 2）的语音，供预取；越过末站就截止 */
export function upcomingAudio(route: WakeRoute, index: number, count = 2): { pointIds: string[]; clipIds: string[] } {
  const pointIds: string[] = [];
  const clipIds: string[] = [];
  const start = Math.max(0, index + 1);
  for (const station of route.stations.slice(start, start + Math.max(0, count))) {
    if ('pointId' in station.audio) pointIds.push(station.audio.pointId);
    else clipIds.push(station.audio.clipId);
  }
  return { pointIds, clipIds };
}

/** from→to 这一段的段落提示 */
export function hintBetween(route: WakeRoute, from: number, to: number): RouteHint | null {
  return route.hints.find((hint) => hint.from === from && hint.to === to) ?? null;
}

/** 第 index 站站卡上的提示，即 (index-1)→index 这一段的提示 */
export function hintForStation(route: WakeRoute, index: number): RouteHint | null {
  return hintBetween(route, index - 1, index);
}

/** 第 index 站是某个画法段的终点时，返回这一段的全部画法（后上的后顶站返回两项），否则空数组 */
export function variantsForStation(route: WakeRoute, index: number): RouteVariant[] {
  return route.variants.filter((variant) => variant.to === index);
}

export interface StationPointInfo {
  id: string;
  name: string;
  pinyin: string;
  meridianName: string;
  /** WHO 定位原文，原样不改写 */
  location: string;
  /** 主站这个穴的链接：`${base}#/${id}` */
  href: string;
}

/** 站卡上的穴位条目，多穴站逐个列出；体表部位站返回空数组 */
export function stationPoints(atlas: AtlasData, station: RouteStation, base: string): StationPointInfo[] {
  const result: StationPointInfo[] = [];
  for (const id of station.pointIds) {
    const point = atlas.points[id];
    if (!point) continue;
    const meridian = atlas.meridians.find((item) => item.id === point.meridianId);
    result.push({
      id: point.id,
      name: point.name,
      pinyin: point.pinyin,
      meridianName: meridian?.name ?? '',
      location: point.location,
      href: `${base}#/${point.id}`,
    });
  }
  return result;
}
