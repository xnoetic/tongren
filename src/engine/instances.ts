import * as THREE from 'three';

/** 一张四角为 ±1 的方片，按实例画多份，朝向与大小由着色器定 */
export function quadGeometry(): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

/**
 * 整批换掉逐实例的数据，layout 给出每个属性的分量数与取值。
 * 先释放旧缓冲：three 记着第一次的实例数，不释放的话后来多出来的不会画。
 */
export function setInstances<T>(
  geometry: THREE.InstancedBufferGeometry,
  items: readonly T[],
  layout: Readonly<Record<string, readonly [size: number, values: (item: T) => readonly number[]]>>,
) {
  geometry.dispose();
  for (const [name, [size, values]] of Object.entries(layout)) {
    geometry.setAttribute(name, new THREE.InstancedBufferAttribute(Float32Array.from(items.flatMap(values)), size));
  }
  geometry.instanceCount = items.length;
}
