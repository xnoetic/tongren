// 人体网格加载（构建管线与标定脚本共用）：解量化 + 套节点矩阵 → 世界坐标 BVH
import * as THREE from 'three';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';
import { NodeIO } from '@gltf-transform/core';
import { KHRMeshQuantization, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';
import type { Vec3 } from '../../src/types.ts';

THREE.Mesh.prototype.raycast = acceleratedRaycast;

const round4 = (v: number): number => Math.round(v * 1e4) / 1e4;
const v3ToArr = (v: THREE.Vector3): Vec3 => [round4(v.x), round4(v.y), round4(v.z)];

export interface BodyMesh {
  geom: THREE.BufferGeometry;
  mesh: THREE.Mesh;
  bvh: MeshBVH;
  transformedPos: Float32Array;
  transformedNorm: Float32Array;
  indArr: ArrayLike<number>;
  modelMeta: { center: Vec3; height: number; radius: number };
}

export async function loadBodyMesh(glbPath: string): Promise<BodyMesh> {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions([KHRMeshQuantization, EXTMeshoptCompression])
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

  const doc = await io.read(glbPath);
  await doc.transform(dequantize());

  const node = doc.getRoot().listNodes()[0];
  const mat4 = new THREE.Matrix4();
  if (node) mat4.fromArray(node.getMatrix());
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(mat4);

  const prim = doc.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
  const posAttr = prim.getAttribute('POSITION')!.getArray()!;
  const rawInd = prim.getIndices()!.getArray()!;
  const normAttr = prim.getAttribute('NORMAL')!.getArray()!;

  const posArr = new Float32Array(posAttr.buffer, posAttr.byteOffset, posAttr.byteLength / 4);
  const indArr = rawInd instanceof Uint32Array || rawInd instanceof Uint16Array ? rawInd : new Uint32Array(rawInd);
  const normArr = new Float32Array(normAttr.buffer, normAttr.byteOffset, normAttr.byteLength / 4);

  const transformedPos = new Float32Array(posArr.length);
  const transformedNorm = new Float32Array(normArr.length);
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const box = new THREE.Box3();

  for (let i = 0; i < posArr.length; i += 3) {
    v.set(posArr[i]!, posArr[i + 1]!, posArr[i + 2]!).applyMatrix4(mat4);
    transformedPos[i] = v.x;
    transformedPos[i + 1] = v.y;
    transformedPos[i + 2] = v.z;
    box.expandByPoint(v);

    n.set(normArr[i]!, normArr[i + 1]!, normArr[i + 2]!).applyMatrix3(normalMatrix).normalize();
    transformedNorm[i] = n.x;
    transformedNorm[i + 1] = n.y;
    transformedNorm[i + 2] = n.z;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(transformedPos, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(transformedNorm, 3));
  geom.setIndex(new THREE.BufferAttribute(indArr, 1));

  const bvh = new MeshBVH(geom);
  (geom as unknown as { boundsTree: MeshBVH }).boundsTree = bvh;
  const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));

  const center = new THREE.Vector3();
  box.getCenter(center);
  const size = new THREE.Vector3();
  box.getSize(size);
  const sphere = new THREE.Sphere();
  box.getBoundingSphere(sphere);

  return {
    geom,
    mesh,
    bvh,
    transformedPos,
    transformedNorm,
    indArr,
    modelMeta: { center: v3ToArr(center), height: round4(size.y), radius: round4(sphere.radius) },
  };
}
