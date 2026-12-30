// 构建后检查：产物里不得出现目标浏览器（iOS 15 Safari）解析不了的语法。
// 这类语法会让整个模块解析失败（3D 引擎直接退回文字模式），而桌面浏览器上完全看不出来。
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../dist/', import.meta.url).pathname;
const RULES = [
  { name: '类静态块 static {}（Safari 16.4+）', pattern: /\bstatic\s*\{/ },
  { name: '正则后行断言 (?<= / (?<!（Safari 16.4+）', pattern: /\(\?<[=!]/ },
];
const problems = [];
for (const name of readdirSync(dir).filter((file) => file.endsWith('.mjs') || file.endsWith('.js'))) {
  const code = readFileSync(join(dir, name), 'utf8');
  for (const rule of RULES) {
    const match = rule.pattern.exec(code);
    if (match) {
      problems.push(`${name}: ${rule.name} …${code.slice(Math.max(0, match.index - 40), match.index + 40)}…`);
    }
  }
}
if (problems.length) {
  console.error(`兼容性检查失败（构建目标须覆盖 safari15）：\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('compat ok: no Safari 16.4+ only syntax in dist/*.mjs');
