# AGENTS.md — 铜人 / Tongren

## 每个新任务先查 fleet 主干

在所有者机器上，**每个新任务开工时**（含纯文档任务）先用 `gh api repos/xnoetic/fleet/git/ref/heads/main --jq .object.sha` 核对 fleet 的远端主干，读该版本的[变更记录](https://github.com/xnoetic/fleet/blob/main/CHANGELOG.md)和适用规则；本地缓存或上次读过不能替代。calltable 看[使用手册](https://github.com/xnoetic/fleet/blob/main/CALLTABLE.md)，选主机看[验证路由](https://github.com/xnoetic/fleet/blob/main/VERIFICATION.md)，界面看[前端验收标准](https://github.com/xnoetic/fleet/blob/main/FRONTEND-QUALITY.md)。临时无法核对时说明原因，不绕过规则。

## 定位与边界

`xnoetic/tongren`（铜人）是独立的三维人体经络、腧穴、经筋、皮部与丹道内景渲染引擎及数据底座，同时提供 TypeScript/ESM 浏览器包与 `.NET 10` 封装类库（`Xnoetic.Tongren`，命名空间 `Tongren`），供 `xnoetic/dengxia`（灯下）及其他 Web/.NET 应用复用。

- **唯一真相源**：
  - `source/atlas.yml`：WHO 西太区 2008 标准的 361 穴位坐标、定位原文与 20 条经脉路线；穴位坐标由 `scripts/data/calib/run.ts` 标定生成，不手改坐标；定位原文以 WHO 西太区 2008 标准为准，不改写。
  - `source/internal-routes.json`：体内循行传统关系示意，不虚构穴位、疗效与出处，不随意改写。
  - `source/pinyin.json`、`source/wake-routes.yml`、`scripts/data/build-tcm-data.mjs`（70 经外奇穴、27 脏腑、44 体表骨度标志）。
  - `assets/models/body.glb`：Blender CC0 Human Base Meshes Bundle 衍生网格（AO 烘焙 + meshopt 压缩）。
- **严禁放入**：任何尚在版权期内的现代教材扫描原图或古籍语料正文、Supabase 业务表连接、账户/分组/权限逻辑、站点密钥与特定业务路由。
- **合规红线**：全部三维位置、经脉路线与内景关窍均为学习示意，不作临床取穴、医疗判断或个人导引依据；界面必须保留免责声明。
- **浏览器兼容**：`dist/meridian-viewer.mjs` 面向最低 iOS 15 Safari（含微信内置浏览器）与主流现代浏览器，`npm run build` 自动跑 `scripts/check-compat.mjs` 拦截 Safari 16.4+ 才支持的语法（`static {}`、正则后行断言）。
- **颜色规范**：`src/viewer.css` 优先承接宿主 CSS 变量（明暗双主题：朱批/铜镜），仅在 `:where(:root)` 提供低优先级回退色，确保嵌入灯下与独立预览均可用。
- **本机 Docker 禁令**：本机禁止安装或运行 Docker、docker-compose 及任何容器运行时。

## 验证（不依赖 GitHub CI）

本仓库不建 GitHub Actions 工作流；所有构建、类型检查、兼容性检查与测试在提交推送前于本机跑完：

```bash
npm run typecheck
npm run build
npm test
dotnet build Tongren.slnx
dotnet test Tongren.slnx
```

改动 `source/`、`assets/models/body.glb` 或 `scripts/data/` 时，同步重跑对应数据管线并复核全部测试：

```bash
npm run data:all
```

提交说明里写实际跑过的命令与结果。

## 下游联动升级（dengxia）

`xnoetic/dengxia` 统一通过 git submodule（`vendor/tongren`）锁定并引用本仓库。

- **每次更新 `tongren` 必须同步升级 `dengxia` 引用**：凡向 `tongren` 提交并推送更新（若改动 `src/`、`source/`、`assets/` 或构建脚本，须先更新随仓 `dist/` 预编译资产并完成上方全部验证），必须同步将 `dengxia` 的 `vendor/tongren` submodule 指针升级到 `tongren` 最新版本，不得让下游引用滞后。
- **升级后必须校验**：升级 `dengxia` 的 `vendor/tongren` 后，按 `dengxia/AGENTS.md` 跑完构建与全部测试（含 `dotnet build src/Dengxia.Web`、`dotnet test tests/Dengxia.Web.Tests`、`node --test tests/Dengxia.Web.Tests/*.test.mjs` 等，重点核对 `MeridianArtifactTests` 与内嵌资产、协议解析及前端挂载），确保基于锁定的 `vendor/tongren` 可正常编译并通过测试。
- **发现适配问题立即同步更新**：校验过程中若发现协议（`MeridianSpec`）、内嵌资产（`TongrenAssets`）、前端引擎/样式、浏览器兼容或构建适配问题，必须同步更新 `tongren` 与 `dengxia`（修复并验证推送 `tongren` 后，再次升级 `dengxia` 的 `vendor/tongren` 指针并复验全绿），不得留下带适配缺陷或未校验的升级。
