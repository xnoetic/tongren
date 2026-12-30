// 用法：node scripts/probe/shoot.mjs views.json   （[{ "out": "a.png", ...view }]）
//   或：node scripts/probe/shoot.mjs out.png '<view json>'
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
const args = process.argv.slice(2);
const views = args.length === 2 ? [{ out: args[0], ...JSON.parse(args[1]) }] : JSON.parse(readFileSync(args[0], 'utf8'));
const browser = await chromium.launch({ args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
page.on('pageerror', (e) => console.error('pageerror', e.message));
await page.goto('http://127.0.0.1:5173/probe.html');
await page.waitForFunction(() => window.probe);
await page.evaluate(async () => { await window.probe.ready; });
for (const view of views) {
  await page.setViewportSize({ width: view.px, height: Math.round(view.px / (view.aspect ?? 1)) });
  await page.evaluate((v) => window.probe.render(v), view);
  await page.waitForTimeout(80);
  await page.screenshot({ path: view.out });
}
await browser.close();
