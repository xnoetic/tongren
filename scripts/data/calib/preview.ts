// 开发用：计算标定穴位并写出 .cache/calib/points.json（{ id: [左侧或正中位置] }），供 scripts/probe/views.ts 出图核对
import { mkdirSync, writeFileSync } from 'node:fs';
import { headPoints } from './head.ts';
import { trunkPoints } from './trunk.ts';
import { limbPoints } from './limbs.ts';

const regions: Record<string, () => Record<string, [number, number, number]>> = { head: headPoints, trunk: trunkPoints, limbs: limbPoints };
const only = process.argv.slice(2);
const out: Record<string, [number, number, number][]> = {};
for (const [name, fn] of Object.entries(regions)) {
  if (only.length && !only.includes(name)) continue;
  for (const [id, p] of Object.entries(fn())) out[id] = [p.map((v) => Math.round(v * 1e4) / 1e4) as [number, number, number]];
}
mkdirSync('.cache/calib', { recursive: true });
writeFileSync('.cache/calib/points.json', JSON.stringify(out));
console.log(Object.entries(out).map(([id, [p]]) => `${id} ${p!.join(',')}`).join('\n'));
