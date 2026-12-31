# 铜人 · Tongren

> 铜人立形，经脉孔穴一目了然。

**铜人（Tongren）** 是独立的三维人体经络、腧穴、经筋、经别、皮部与丹道内景渲染引擎与数据底座，整合自 `meridian-atlas` 的高精度标定数据/模型/语音管线与 `dengxia`（灯下）的中医典籍三维交互升级，同时提供：

- **TypeScript / Three.js 零框架浏览器引擎与嵌入式 Viewer**（`@xnoetic/tongren`）
- **`.NET 10` 类库（`Xnoetic.Tongren`）**：内嵌预编译浏览器资产与强类型 `MeridianSpec` 解析校验器，确保无 Node 环境的发布镜像零路径依赖。

三维位置与路线均为学习示意，不作临床取穴、医疗判断或个人修炼依据。

## 核心能力

- **权威经穴与扩展空间数据底座**：
  - 十二正经 + 奇经八脉共 **20 条经脉**、**361 个 WHO 西太区 2008 标准穴位**、309 穴循经序列、体内属络示意与骨度分寸标尺（`source/atlas.yml` → `dist/atlas.json`）。坐标不手填：肩峰、鹰嘴、髂前上棘、大转子、髌骨、踝尖、指节等体表标志在人体网格上实测（`scripts/data/calib/landmarks.ts`），标定脚本从标志起按定位原文的分寸逐穴落到体表（`npm run calib`）。
  - **70 处经外奇穴**（含四神聪、胸/腰夹脊、八邪、十宣等多点组穴）、**27 处体内脏腑深层结构**与 **44 处体表骨度/解剖标志**（`scripts/data/build-tcm-data.mjs` → `dist/atlas-tcm.json`）。
  - **21 处丹道内景关窍与中医要位**（下丹田、后三关、泥丸、玄关、鹊桥、寸口等）与闭环河车流光路线。
  - **5 条唤醒穴位路线**（`source/wake-routes.yml` → `dist/wake-routes.json`）与 **361 穴 + 5 路线段真人感普通话语音**（`assets/voice/`）。
  - **CC0 写实人体表面模型**（`assets/models/body.glb`，18 万三角面，环境光遮蔽与曲率、厚度、血色、毛发烘进顶点属性，`meshopt` 压缩至 946 KB）。
- **三维交互与中医语义渲染引擎（Three.js + postprocessing）**：
  - 写实、玉质、铜人三种外观，规格里用 `style` 指定，读者也能在「显示设置」里随时换。铜人按金属画：反光取自一间摄影棚，凸处磨亮、凹处积铜绿，经线改用亮色。自适应明暗双主题（朱批明 / 铜镜暗），画布与纸面同色。
  - 体内路线从身体里透出来画，不必把人偶调淡：近处的线压在前面，沿线标出「属肺」「下络大肠」等站名，所过脏腑一并画出形状与位置（要传 `tcmUrl`；不传就只画线）。丹道的河车与关窍用同一种线和圈，正在讲的一处泛起涟漪。
  - 经筋贴体宽带与结聚双环、经别虚实双线、三维骨度直线/弧线标尺（被身体挡住的一段淡淡透出）、他经参照穴 `△`、互不重叠的引线注字。六经皮部的分区由经脉路线算出：体表每一处归离它最近的经，不另画边界。
  - 11 视角预设与局部自动框景（`frameTargets`），WebGL 2 槽活跃池快照回收与无 WebGL 文字降级，纯 Web Audio 五声音阶磬音与可选穴名语音播报。

### 规格里的 `opacity`

写实和铜人是不透光的材料，半透着画会让肌理和线条都发灰，体内路线又有自己的透视窗，所以：

| 外观 | `opacity` 写 0.6 以上，或不写 | `opacity` 写 0.6 以下 |
|---|---|---|
| 写实、铜人 | 按实心画 | 照写的透 |
| 玉质 | 写了照写的；没写按图的类别取 0.46–0.82 | 照写的透 |

读者在「显示设置」里拖动浓淡时，一律照读者拖到的值。

### 一步里点名的经脉与穴位

- `steps[].meridians` 列出的几条经都画清楚，图上其余的经压成底纹。分区图（`mode: "region"`）每步都列着整幅图的经，改按 `points` 所在的经来定。
- 有关窍或河车的图，一步的 `points` 隔得远、特写装不下时，按这一步的 `view` 把它们连同体内线一起收进画面；其余的照旧凑近第一处。
- 讲到任脉、督脉又从侧面看（`view: "left"` / `"right"`）时，陷在胸沟、背沟里被肌肉挡住的一段也画清楚。

## 目录结构

| 目录 | 说明 |
|---|---|
| `source/` | 唯一真相源：`atlas.yml`、`internal-routes.json`、`pinyin.json`、`wake-routes.yml` 与体内循行考据笔记 |
| `assets/` | CC0 人体模型 `models/body.glb` 与 361 穴语音 `voice/` |
| `src/` | TypeScript 3D 引擎（`engine/`）、音频（`audio/`）、路线模型（`routes/`）、中医扩展解析（`tcm.ts`）、丹道关窍（`landmarks.ts`）与零框架嵌入式 Viewer（`viewer.ts`、`viewer.css`） |
| `scripts/` | 离线管线：打包与 Safari 15 兼容检查、体表标志与骨度标定 `data/calib/`、数据生成 `data/`、模型构建与顶点细节烘焙 `model/`、网格探测 `probe/` 与语音合成 `voice/` |
| `dist/` | 随仓提交的预编译分发资产（`meridian-viewer.mjs`、`meridian-viewer.css`、`atlas.json`、`atlas-tcm.json`、`wake-routes.json`、`body.glb`） |
| `dotnet/` | `.NET 10` 类库 `Tongren`（内嵌 `dist/` 五大核心资产 + `MeridianSpec` 强类型模型与校验器）及单元测试 `Tongren.Tests` |
| `demo/` | 轻量独立浏览器预览页（含十二正经、丹道关窍、皮部、经筋、奇穴骨度与明暗切换） |
| `tests/js/` | Node 原生单元测试（`node --test`）：穴位与体表标志的分寸关系、经脉路线、体内循行与脏腑、贴体线条与皮部分区、数据格式 |

## 在 .NET 10 宿主中引用（如灯下 `dengxia`）

`xnoetic/dengxia` 统一通过公开仓库 `git submodule` 挂载到 `vendor/tongren` 锁定版本（与 `xnoetic/suban` 保持一致）：

```bash
git submodule add https://github.com/xnoetic/tongren.git vendor/tongren
```

宿主项目直接引用 submodule 内的 `Tongren.csproj`：

```xml
<ItemGroup>
  <ProjectReference Include="..\..\vendor\tongren\dotnet\Tongren\Tongren.csproj" />
</ItemGroup>
```

克隆宿主仓库时须一并拉取 submodule（`git clone --recurse-submodules <repo>`，或克隆、新建 worktree 后执行 `git submodule update --init --recursive`）。

通过 `TongrenAssets` 直接读取嵌入程序集的五大核心资产字节流（`ViewerJs`、`ViewerCss`、`AtlasJson`、`TcmJson`、`BodyGlb`），通过 `MeridianSpecParser.Parse(...)` 与 `MeridianSpecParser.TransformText(...)` 完成强类型协议校验与宿主简繁转换。

## 在前端 / JS 中引用

```js
import { mountAllMeridians } from './meridian-viewer.mjs';

mountAllMeridians({
  atlasUrl: '/assets/meridian-atlas.json',
  tcmUrl: '/assets/meridian-tcm.json',
  modelUrl: '/assets/meridian-body.glb',
  // 可选：mediaBaseUrl: '/media/', voiceBaseUrl: '/voice/'
});
```

## 本机开发、数据构建与验证

```bash
# 安装依赖（中国大陆可加 --registry=https://registry.npmmirror.com）
npm install

# 前端类型检查、打包（含 Safari 15 兼容门禁）与 JS 单元测试
npm run typecheck
npm run build
npm test

# 启动轻量独立浏览器预览（http://127.0.0.1:5198）
npm run demo

# 改过 scripts/data/calib/ 或换过模型：重新标定 361 穴与经脉路线，写回 source/
npm run calib

# 从 source/ 与 assets/models/body.glb 重新生成全部 JSON 数据
npm run data:all

# .NET 10 类库编译与测试
dotnet build Tongren.slnx
dotnet test Tongren.slnx
```

## 许可

代码和自己整理的数据用 [Apache-2.0](LICENSE)。人体模型、WHO 标准里的穴位定位文字、练习笔记原文、`assets/voice/` 的合成语音，以及打进 `dist/` 的 three.js 等库不在其中，出处和条款见 [NOTICE](NOTICE)。
