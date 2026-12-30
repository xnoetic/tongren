// 路线页数据加载：读取并校验 public/data/wake-routes.json。形状不对时抛错，不做静默修补。

import type { WakeRoutesData } from './types.ts';

/** 读取并校验 wake-routes.json；HTTP 失败或形状不对时抛错 */
export async function loadWakeRoutes(url: string): Promise<WakeRoutesData> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`wake-routes.json 加载失败：HTTP ${response.status}（${url}）`);
  return validateWakeRoutes(await response.json());
}

function invalid(detail: string): never {
  throw new Error(`wake-routes.json 无效：${detail}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string';
}

function isVec3(value: unknown): boolean {
  return Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function isView(value: unknown): boolean {
  return isRecord(value) && isVec3(value['position']) && isVec3(value['target']);
}

/** 形状校验；错误信息以「wake-routes.json 无效：」开头并指出哪一项 */
export function validateWakeRoutes(value: unknown): WakeRoutesData {
  if (!isRecord(value)) invalid('顶层必须是对象');
  if (value['version'] !== 1) invalid('version 必须为 1');
  for (const key of ['title', 'source', 'disclaimer', 'noteText']) {
    if (!isText(value[key])) invalid(`${key} 必须是字符串`);
  }
  if (!Array.isArray(value['groups']) || value['groups'].length === 0) invalid('groups 必须是非空数组');
  if (!Array.isArray(value['routes']) || value['routes'].length === 0) invalid('routes 必须是非空数组');

  const groupIds = new Set<string>();
  for (const group of value['groups'] as unknown[]) {
    if (!isRecord(group) || !isText(group['id'])) invalid('groups 里的分组缺少 id');
    groupIds.add(group['id'] as string);
  }

  const routeIds = new Set<string>();
  (value['routes'] as unknown[]).forEach((route, index) => {
    const where = `第 ${index + 1} 条路线`;
    if (!isRecord(route) || !isText(route['id'])) invalid(`${where}缺少 id`);
    const id = route['id'] as string;
    if (routeIds.has(id)) invalid(`路线 id 重复：${id}`);
    routeIds.add(id);
    if (!isText(route['groupId']) || !groupIds.has(route['groupId'])) invalid(`路线 ${id} 的 groupId 不在 groups 里`);
    if (route['facing'] !== 'front' && route['facing'] !== 'back') invalid(`路线 ${id} 的 facing 必须是 front 或 back`);
    if (!Array.isArray(route['stations']) || route['stations'].length === 0) invalid(`路线 ${id} 的 stations 必须是非空数组`);

    (route['stations'] as unknown[]).forEach((station, stationIndex) => {
      const at = `路线 ${id} 第 ${stationIndex + 1} 站`;
      if (!isRecord(station) || !isText(station['name'])) invalid(`${at}缺少 name`);
      if (!Array.isArray(station['markers']) || station['markers'].length === 0) invalid(`${at}的 markers 必须是非空数组`);
      const views = station['views'];
      if (!isRecord(views) || !isView(views['left']) || !isView(views['right'])) invalid(`${at}缺少 views.left 或 views.right`);
      const audio = station['audio'];
      if (!isRecord(audio) || (!isText(audio['pointId']) && !isText(audio['clipId']))) invalid(`${at}的 audio 缺少 pointId 或 clipId`);
    });

    for (const key of ['links', 'hints', 'variants']) {
      if (!Array.isArray(route[key])) invalid(`路线 ${id} 的 ${key} 必须是数组`);
    }
  });

  return value as unknown as WakeRoutesData;
}
