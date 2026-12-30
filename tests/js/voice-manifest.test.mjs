import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const pinyinPath = resolve(root, 'source/pinyin.json');
const manifestPath = resolve(root, 'assets/voice/manifest.json');
const audioBaseDir = resolve(root, 'assets/voice');
const atlas = JSON.parse(readFileSync(resolve(root, 'dist/atlas.json'), 'utf8'));
const wakeRoutes = JSON.parse(readFileSync(resolve(root, 'dist/wake-routes.json'), 'utf8'));

test('source/pinyin.json 完整覆盖 361 穴位与 20 条经脉', () => {
  assert.equal(existsSync(pinyinPath), true);
  const pinyin = JSON.parse(readFileSync(pinyinPath, 'utf8'));
  assert.equal(Object.keys(pinyin.points).length, 361);
  assert.equal(Object.keys(pinyin.meridians).length, 20);
  assert.equal(pinyin.points.LU1, 'Zhōngfǔ');
  assert.equal(pinyin.meridians.cv, 'Rènmài');
});

test('assets/voice/manifest.json 完整覆盖 361 穴与 5 段唤醒路线语音且文件均非空', () => {
  assert.equal(existsSync(manifestPath), true);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.voice, 'zh-CN-XiaoxiaoNeural');
  assert.equal(Object.keys(manifest.points).length, 361);

  for (const [id, item] of Object.entries(manifest.points)) {
    assert.match(item.file, /^p\/[A-Za-z0-9]+\.[0-9a-f]{8}\.mp3$/);
    assert.ok(item.ms > 0);
    const name = atlas.points[id].name;
    assert.equal(item.text.length, name.length + 1);
    const filePath = resolve(audioBaseDir, item.file);
    assert.equal(existsSync(filePath), true, `缺少语音文件 ${item.file}`);
    assert.ok(statSync(filePath).size > 1000);
  }

  assert.deepEqual(Object.keys(manifest.clips).sort(), Object.keys(wakeRoutes.clips).sort());
  for (const [id, item] of Object.entries(manifest.clips)) {
    assert.equal(item.text, wakeRoutes.clips[id].text);
    const filePath = resolve(audioBaseDir, item.file);
    assert.equal(existsSync(filePath), true, `缺少路线语音 ${item.file}`);
    assert.ok(statSync(filePath).size > 0);
  }
});
