# 人体三维模型（Human Body Surface Model）

本项目使用的三维人体表面网格源自 Blender 官方开源 CC0 人体基础模型包（Human Base Meshes Bundle）。

## 模型元数据与规格

- **上游来源**：Blender CC0 Human Base Meshes Bundle (`human-base-meshes-bundle-v1.4.1.zip`)
- **源对象**：`GEO-body_male_realistic`
- **构建环境**：Blender 5.2.2 LTS (macOS arm64, commit `d13f752e3b9c`)
- **网格规格**：
  - 几何结构：流形三角网格
  - 面数：180,000 三角面（Triangles）
  - 顶点数：90,002 顶点（Vertices）
- **输出文件**：`public/models/body.glb`
- **文件体积**：1,040,164 字节（约 1.01 MB，严格符合 ≤ 2.5 MB 约束）
- **SHA-256 校验和**：`3948c9e2c63129c2d4d1e4a0c57369220e103707ff7bd844b9aaf3ff1000731f`
- **压缩扩展**：`KHR_mesh_quantization`、`EXT_meshopt_compression`
- **顶点环境光遮蔽（AO）烘焙**：
  - 属性通道：`COLOR_0`（UNSIGNED_BYTE normalized RGB，单通道灰度映射到 RGB）
  - 烘焙参数：48 条余弦加权半球采样射线/顶点，three-mesh-bvh 光线投射，有效遮挡距离 ≤ 0.6m，表面偏移 0.003m，1-ring 邻域平滑
  - 统计特征：Min = 0.000（腋下/指缝/臀沟等遮挡处），Max = 1.000（平坦开阔处），Mean = 0.851
  - 烘焙耗时：约 11.6 秒（90,002 顶点，4,320,096 条射线）
  - 最终体积：1,179,952 字节（约 1.13 MB，相比无 AO 版本的 1,040,164 字节仅增加 139,788 字节，即 +136.5 KB，完全控制在 +150 KB 预算内）
  - SHA-256 校验和：`cd5c2f0f46c6be6629221ca9f83656c11db745eb1ceef58686d1162ca531dbf7`

## 构建与重现流程

1. **准备资源**
   确保 `.cache/human-base-meshes-bundle-v1.4.1.zip` 位于缓存目录，并解压至 `.cache/human-base-meshes-bundle-v1.4.1/`。
2. **Blender 导出几何体**
   调用 Blender 命令行无头执行构建脚本：
   ```bash
   /path/to/Blender.app/Contents/MacOS/Blender --background \
     .cache/human-base-meshes-bundle-v1.4.1/human_base_meshes_bundle.blend \
     --python scripts/model/build_body.py -- \
     --object GEO-body_male_realistic \
     --output public/models/body-raw.glb \
     --max-triangles 180000
   ```
3. **管线压缩与量化**
   使用 Node.js 脚本调用 `@gltf-transform` 与 `meshoptimizer` 执行管线压缩（合并不必要顶点、移除冗余属性、网格量化与 Meshopt 编码）：
   ```bash
   npx tsx scripts/model/optimize.ts public/models/body-raw.glb public/models/body.glb
   rm public/models/body-raw.glb
   ```
4. **对齐验证**
   新模型对齐标准空间（高度 5.6m，中心位于原点附近），包围盒与基准包围盒偏差 < 0.001，361 穴位原始体表坐标到模型表面距离中位数约 0.0140m，最大 0.0146m。

## 2026-10-05 传输体积优化

`optimize.ts` 改为 `reorder` + `meshopt({ level: 'high' })`（启用 meshopt 过滤器）。当前 `public/models/body.glb` 由已烘焙 AO 的模型重新编码而来，几何与 AO 解码后与之前完全一致（180,000 三角面、90,002 顶点、包围盒相同）。

- 体积：829,884 字节（gzip 后约 528 KB，原 835 KB）
- SHA-256：`9a29623f73ffd59c4f678304402e8a37aa764cadc67e407cf7a2d864ac3616ec`
