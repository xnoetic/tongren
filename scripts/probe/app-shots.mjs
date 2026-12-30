// 开发用：在真实应用里按深链接聚焦穴位并截图。node scripts/probe/app-shots.mjs outDir LU1 BL1 ...
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
const [outDir, ...ids] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('pageerror', (e) => console.error('pageerror', e.message));
for (const id of ids) {
  await page.goto(`http://127.0.0.1:5173/#/${id}`);
  await page.waitForTimeout(5000);
  await page.getByRole('button', { name: '重新聚焦当前穴位' }).click();
  await page.waitForTimeout(2600);
  await page.screenshot({ path: `${outDir}/${id}.png` });
  console.log(id);
}
await browser.close();
