import * as THREE from 'three';
import type { SceneTheme } from '../types.ts';

/**
 * 人偶直接站在纸面上：场景底色就是页面底色，这里只画足下一片淡影，不画底纹、星尘和刻度盘。
 */
export class GroundSystem {
  public readonly group = new THREE.Group();
  private material: THREE.ShaderMaterial;
  private mesh: THREE.Mesh;

  constructor(initialTheme: SceneTheme) {
    this.group.name = 'GroundSystem';
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uColor: { value: new THREE.Color() }, uAlpha: { value: 0 } },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uColor;
        uniform float uAlpha;
        void main() {
          float d = length(vUv - vec2(0.5)) * 2.0;
          float fall = 1.0 - smoothstep(0.0, 1.0, d);
          gl_FragColor = vec4(uColor, fall * fall * uAlpha);
        }
      `,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 1.7), this.material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.set(0, -2.76, 0);
    this.mesh.renderOrder = -10;
    this.group.add(this.mesh);
    this.setTheme(initialTheme);
  }

  public setTheme(theme: SceneTheme) {
    const isLight = theme === 'light';
    (this.material.uniforms['uColor'] as { value: THREE.Color }).value.set(isLight ? '#2a2622' : '#000000');
    (this.material.uniforms['uAlpha'] as { value: number }).value = isLight ? 0.13 : 0.5;
  }

  public dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
