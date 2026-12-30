import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateWakeRoutes } from '../../src/routes/data.ts';
import { getGroup, getRoute, routeIdFromSearch, routeOverlay, stationPoints } from '../../src/routes/model.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const atlas = JSON.parse(readFileSync(resolve(root, 'dist/atlas.json'), 'utf8'));
const wakeRoutesRaw = JSON.parse(readFileSync(resolve(root, 'dist/wake-routes.json'), 'utf8'));

test('dist/wake-routes.json 通过结构校验并可转为统一 RouteOverlay', () => {
  const routes = validateWakeRoutes(wakeRoutesRaw);
  assert.equal(routes.version, 1);
  assert.ok(routes.routes.length >= 5);

  const firstId = routeIdFromSearch(routes, '');
  const route = getRoute(routes, firstId);
  const group = getGroup(routes, route.groupId);
  const overlay = routeOverlay(route, group.color, null);

  assert.equal(overlay.style, 'dashed');
  assert.equal(overlay.color, group.color);
  assert.equal(overlay.stations.length, route.stations.length);
  for (const st of route.stations) {
    const pts = stationPoints(atlas, st, '/');
    assert.equal(pts.length, st.pointIds.length);
  }
});
