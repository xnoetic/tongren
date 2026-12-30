import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { RouteSystem } from '../../src/engine/routes.ts';
import { XrayLayer } from '../../src/engine/xray.ts';
import { buildStepRouteOverlay } from '../../src/landmarks.ts';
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

test('各步各讲一处的关窍只在讲到时露面；连成一路的和唤醒路线始终全部画出', () => {
  const element = () => ({ setAttribute() {}, append() {}, classList: { add() {}, remove() {} } });
  const realDocument = globalThis.document;
  globalThis.document = { createElement: element };
  try {
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
    camera.position.set(0, 0, 9);
    camera.updateMatrixWorld();
    const steps = [
      { id: 'a', label: '百会', points: ['GV20'] },
      { id: 'b', label: '下丹田', landmark: 'lower-dantian' },
      { id: 'c', label: '绛宫', landmark: 'jianggong' },
    ];
    const draw = (overlay, run) => {
      const system = new RouteSystem(element(), new XrayLayer(true), true, 'dark');
      system.setOverlay(overlay);
      run(system);
      return [...new Set(system.projectStations(camera, 600, 600).map((s) => s.station))];
    };
    const shown = (style, run) =>
      draw(buildStepRouteOverlay(atlas, steps, 'left', { color: '#7fe7d8', style, loop: false }).overlay, run);

    assert.deepEqual(shown('none', () => {}), [], '还没讲到时不该有点');
    assert.deepEqual(shown('none', (s) => s.focus(1)), [1]);
    assert.deepEqual(shown('none', (s) => (s.focus(1), s.focus(null))), [], '讲完离开后要收起来');
    assert.deepEqual(shown('none', (s) => s.setInk('light')), [], '换明暗主题会重建，不能又冒出来');
    assert.deepEqual(shown('none', (s) => (s.focus(0), s.setInk('light'))), [0]);
    assert.deepEqual(shown('flow', () => {}), [0, 1, 2]);

    for (const route of validateWakeRoutes(wakeRoutesRaw).routes) {
      const all = route.stations.map((_, i) => i);
      assert.deepEqual(draw(routeOverlay(route, '#4a7bd0', null), () => {}), all, `${route.name} 没有连线也要全部画出`);
    }
  } finally {
    globalThis.document = realDocument;
  }
});
