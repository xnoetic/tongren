import * as THREE from 'three';
import type { SceneTheme } from '../types.ts';

const GROUND_VERTEX = `
  varying vec2 vPos;
  varying float vFar;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vPos = world.xz;
    vFar = distance(cameraPosition, world.xyz);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

/**
 * 脚印按实测足底取：足跟一块、前掌一块，外面各有一圈散开的软影，再朝背光一侧拖出一段。
 * 看足部特写时软影会铺满半个画面，镜头越近收得越淡，贴着脚底的一圈也收窄。
 */
const GROUND_FRAGMENT = `
  varying vec2 vPos;
  varying float vFar;
  uniform vec3 uColor;
  uniform float uContact;
  uniform float uSoft;
  float blob(vec2 p, vec2 c, vec2 r) {
    vec2 q = (p - c) / r;
    return exp(-dot(q, q));
  }
  void main() {
    float far = smoothstep(0.9, 3.4, vFar);
    vec2 foot = vec2(abs(vPos.x), vPos.y);
    float tight = mix(0.80, 1.0, far);
    float contact = max(blob(foot, vec2(0.600, -0.355), vec2(0.115, 0.115) * tight), blob(foot, vec2(0.755, 0.080), vec2(0.165, 0.235) * tight));
    contact = max(contact, 0.7 * blob(foot, vec2(0.700, -0.130), vec2(0.110, 0.240) * tight));
    float soft = blob(foot, vec2(0.690, -0.080), vec2(0.340, 0.520));
    float side = sign(vPos.x);
    float trail = blob(vPos, vec2(side * 0.690 + 0.130, -0.420), vec2(0.330, 0.520));
    float a = uContact * contact * mix(0.85, 1.0, far) + uSoft * mix(0.25, 1.0, far) * (0.60 * soft + 0.40 * trail);
    gl_FragColor = vec4(uColor, a);
  }
`;

/**
 * 人偶直接站在纸面上：场景底色就是页面底色，这里只画足下的接触影，不画底纹、星尘和刻度盘。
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
      uniforms: { uColor: { value: new THREE.Color() }, uContact: { value: 0 }, uSoft: { value: 0 } },
      vertexShader: GROUND_VERTEX,
      fragmentShader: GROUND_FRAGMENT,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 4.0), this.material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.set(0, -2.756, 0);
    this.mesh.renderOrder = -10;
    this.group.add(this.mesh);
    this.setTheme(initialTheme);
  }

  public setTheme(theme: SceneTheme) {
    const isLight = theme === 'light';
    const u = this.material.uniforms as Record<'uColor', { value: THREE.Color }> & Record<'uContact' | 'uSoft', { value: number }>;
    u.uColor.value.set(isLight ? '#3a2f27' : '#000000');
    u.uContact.value = isLight ? 0.42 : 0.62;
    u.uSoft.value = isLight ? 0.2 : 0.5;
  }

  public dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
