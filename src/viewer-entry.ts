// 浏览器按需懒加载单文件打包入口（dist/meridian-viewer.mjs）：
// 供灯下（dengxia）及其他宿主按需动态 import() 挂载 3D 经脉人偶交互图。

import { mountMeridianArtifact, type MountConfig } from './viewer.ts';
import type { MeridianArtifactSpec } from './types.ts';

export { mountMeridianArtifact };
export type { MeridianArtifactSpec, MountConfig };

export function mountAllMeridians(config: MountConfig, scope: ParentNode = document): void {
  for (const box of scope.querySelectorAll<HTMLElement>('.artifact[data-artifact="meridian"]')) {
    if (box.dataset.meridianMounted === '1') continue;
    const specEl = box.querySelector('.artifact-spec');
    const mount = box.querySelector<HTMLElement>('.artifact-mount');
    const detail = box.querySelector<HTMLElement>('.artifact-detail');
    if (!specEl || !mount || !detail) continue;
    try {
      const spec = JSON.parse(specEl.textContent || '{}') as MeridianArtifactSpec;
      box.dataset.meridianMounted = '1';
      mountMeridianArtifact(mount, detail, spec, config);
    } catch {
      const p = document.createElement('p');
      p.className = 'artifact-fallback';
      p.textContent = '此三维经脉图示加载失败，原文不受影响。';
      mount.replaceChildren(p);
    }
  }
}
