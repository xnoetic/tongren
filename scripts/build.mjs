import { build } from 'esbuild';
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = resolve(root, 'dist');
mkdirSync(distDir, { recursive: true });

await build({
  entryPoints: [resolve(root, 'src/viewer-entry.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['safari15', 'chrome100', 'firefox100'],
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  outfile: resolve(distDir, 'meridian-viewer.mjs'),
});

copyFileSync(resolve(root, 'src/viewer.css'), resolve(distDir, 'meridian-viewer.css'));
copyFileSync(resolve(root, 'assets/models/body.glb'), resolve(distDir, 'body.glb'));

const jsSize = statSync(resolve(distDir, 'meridian-viewer.mjs')).size;
const cssSize = statSync(resolve(distDir, 'meridian-viewer.css')).size;
const glbSize = statSync(resolve(distDir, 'body.glb')).size;
console.log(
  `Built dist/meridian-viewer.mjs (${(jsSize / 1024).toFixed(1)} KiB) + dist/meridian-viewer.css (${(cssSize / 1024).toFixed(1)} KiB) + dist/body.glb (${(glbSize / 1024).toFixed(1)} KiB)`,
);
