// scripts/model/bake_ao.ts
// 人体顶点环境光遮蔽（AO）烘焙
// 读取 assets/models/body.glb，对 90,002 个顶点各发射 48 条余弦加权半球射线（three-mesh-bvh，最大距离 0.6），
// 计算 AO ∈ [0, 1]（1 = 完全不遮挡），进行一次 1-ring 邻域平滑，写入 COLOR_0 (UNSIGNED_BYTE normalized RGB)，
// 使用 @gltf-transform (quantize + meshopt) 重新压缩输出 assets/models/body.glb。
// 运行命令：node scripts/model/bake_ao.ts [input.glb] [output.glb]

import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { NodeIO } from '@gltf-transform/core';
import { KHRMeshQuantization, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dequantize, quantize, meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const NUM_SAMPLES = 48;
const MAX_RAY_DIST = 0.6;
const SURFACE_OFFSET = 0.003;

function generateCosineWeightedHemisphereSamples(count: number): THREE.Vector3[] {
  const samples: THREE.Vector3[] = [];
  for (let i = 0; i < count; i++) {
    const u1 = (i + 0.5) / count;
    const u2 = (i * 0.618033988749895) % 1.0;
    const r = Math.sqrt(u1);
    const theta = 2 * Math.PI * u2;
    const x = r * Math.cos(theta);
    const y = r * Math.sin(theta);
    const z = Math.sqrt(Math.max(0, 1 - u1));
    samples.push(new THREE.Vector3(x, y, z));
  }
  return samples;
}

export async function bakeAO(inputPath: string, outputPath: string) {
  const startTime = Date.now();
  console.log(`[AO] Loading input GLB: ${inputPath}`);
  await MeshoptDecoder.ready;
  await MeshoptEncoder.ready;

  const io = new NodeIO()
    .registerExtensions([KHRMeshQuantization, EXTMeshoptCompression])
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });

  const doc = await io.read(inputPath);
  await doc.transform(dequantize());

  const node = doc.getRoot().listNodes()[0];
  const mat4 = new THREE.Matrix4();
  if (node) {
    mat4.fromArray(node.getMatrix());
  }
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(mat4);

  const prim = doc.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
  const posAttr = prim.getAttribute('POSITION')!.getArray()!;
  const rawInd = prim.getIndices()!.getArray()!;
  const normAttr = prim.getAttribute('NORMAL')!.getArray()!;

  const posArr = new Float32Array(posAttr.buffer, posAttr.byteOffset, posAttr.byteLength / 4);
  const indArr =
    rawInd instanceof Uint32Array || rawInd instanceof Uint16Array
      ? rawInd
      : new Uint32Array(rawInd);
  const normArr = new Float32Array(normAttr.buffer, normAttr.byteOffset, normAttr.byteLength / 4);

  const numVertices = posArr.length / 3;
  console.log(`[AO] Vertices: ${numVertices}, Triangles: ${indArr.length / 3}`);

  const transformedPos = new Float32Array(posArr.length);
  const transformedNorm = new Float32Array(normArr.length);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i < posArr.length; i += 3) {
    v.set(posArr[i]!, posArr[i + 1]!, posArr[i + 2]!).applyMatrix4(mat4);
    transformedPos[i] = v.x;
    transformedPos[i + 1] = v.y;
    transformedPos[i + 2] = v.z;

    n.set(normArr[i]!, normArr[i + 1]!, normArr[i + 2]!)
      .applyMatrix3(normalMatrix)
      .normalize();
    transformedNorm[i] = n.x;
    transformedNorm[i + 1] = n.y;
    transformedNorm[i + 2] = n.z;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(transformedPos, 3));
  geom.setIndex(new THREE.BufferAttribute(indArr, 1));

  console.log('[AO] Building BVH tree...');
  const bvh = new MeshBVH(geom);

  console.log(`[AO] Shooting ${NUM_SAMPLES} rays per vertex across ${numVertices} vertices...`);
  const hemisphereSamples = generateCosineWeightedHemisphereSamples(NUM_SAMPLES);
  const rawAO = new Float32Array(numVertices);

  const ray = new THREE.Ray();
  const tangent = new THREE.Vector3();
  const bitangent = new THREE.Vector3();
  const worldDir = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const pos = new THREE.Vector3();

  for (let vi = 0; vi < numVertices; vi++) {
    pos.set(transformedPos[vi * 3]!, transformedPos[vi * 3 + 1]!, transformedPos[vi * 3 + 2]!);
    normal.set(transformedNorm[vi * 3]!, transformedNorm[vi * 3 + 1]!, transformedNorm[vi * 3 + 2]!);

    if (Math.abs(normal.y) < 0.9) {
      tangent.set(0, 1, 0).cross(normal).normalize();
    } else {
      tangent.set(1, 0, 0).cross(normal).normalize();
    }
    bitangent.crossVectors(normal, tangent);

    let unoccluded = 0;
    for (let si = 0; si < NUM_SAMPLES; si++) {
      const s = hemisphereSamples[si]!;
      worldDir.set(
        tangent.x * s.x + bitangent.x * s.y + normal.x * s.z,
        tangent.y * s.x + bitangent.y * s.y + normal.y * s.z,
        tangent.z * s.x + bitangent.z * s.y + normal.z * s.z
      );
      ray.origin.copy(pos).addScaledVector(worldDir, SURFACE_OFFSET);
      ray.direction.copy(worldDir);

      const hit = bvh.raycastFirst(ray);
      if (!hit || hit.distance >= MAX_RAY_DIST) {
        unoccluded++;
      }
    }
    rawAO[vi] = unoccluded / NUM_SAMPLES;
  }

  // 1-ring neighborhood smoothing
  console.log('[AO] Performing 1-ring neighbor smoothing...');
  const neighbors: number[][] = Array.from({ length: numVertices }, () => []);
  for (let i = 0; i < indArr.length; i += 3) {
    const a = indArr[i]!;
    const b = indArr[i + 1]!;
    const c = indArr[i + 2]!;
    neighbors[a]!.push(b, c);
    neighbors[b]!.push(a, c);
    neighbors[c]!.push(a, b);
  }

  const smoothedAO = new Float32Array(numVertices);
  let minAO = 1.0;
  let maxAO = 0.0;
  let sumAO = 0.0;

  for (let vi = 0; vi < numVertices; vi++) {
    const nbrs = neighbors[vi]!;
    let nbrSum = 0;
    for (let j = 0; j < nbrs.length; j++) {
      nbrSum += rawAO[nbrs[j]!]!;
    }
    const avg = nbrs.length > 0 ? (rawAO[vi]! + nbrSum / nbrs.length) * 0.5 : rawAO[vi]!;
    smoothedAO[vi] = avg;

    if (avg < minAO) minAO = avg;
    if (avg > maxAO) maxAO = avg;
    sumAO += avg;
  }

  console.log(
    `[AO] Stats: Min = ${minAO.toFixed(3)}, Max = ${maxAO.toFixed(3)}, Mean = ${(sumAO / numVertices).toFixed(3)}`
  );

  // Write to COLOR_0 as Uint8Array RGB (normalized)
  const colorArray = new Uint8Array(numVertices * 3);
  for (let vi = 0; vi < numVertices; vi++) {
    const byteVal = Math.max(0, Math.min(255, Math.round(smoothedAO[vi]! * 255)));
    colorArray[vi * 3] = byteVal;
    colorArray[vi * 3 + 1] = byteVal;
    colorArray[vi * 3 + 2] = byteVal;
  }

  let colorAccessor = prim.getAttribute('COLOR_0');
  if (!colorAccessor) {
    colorAccessor = doc.createAccessor('COLOR_0');
    prim.setAttribute('COLOR_0', colorAccessor);
  }
  colorAccessor.setType('VEC3');
  colorAccessor.setArray(colorArray);
  colorAccessor.setNormalized(true);

  console.log('[AO] Compressing with quantize and meshopt...');
  await doc.transform(
    quantize(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' })
  );

  const outBytes = await io.writeBinary(doc);
  fs.writeFileSync(outputPath, Buffer.from(outBytes));

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  const inSize = fs.statSync(inputPath).size;
  const outSize = outBytes.byteLength;
  const growthKB = ((outSize - inSize) / 1024).toFixed(1);
  console.log(
    `[AO] Complete in ${elapsed}s! Output size: ${outSize} bytes (${(outSize / 1024 / 1024).toFixed(2)} MB, growth: +${growthKB} KB)`
  );
}

const input = process.argv[2] || 'assets/models/body.glb';
const output = process.argv[3] || 'assets/models/body.glb';

bakeAO(input, output).catch((err) => {
  console.error('[AO] Error baking AO:', err);
  process.exit(1);
});
