import * as THREE from 'three';

/**
 * 人偶的摄影棚环境：一张解析画出的全景，只有柔光箱和上下明暗，没有现成房间模型里的杂物倒影。
 * 皮肤取它的漫射，铜面取它的反射：左前主灯、两侧竖条灯在四肢上拉出长高光，后上灯勾出肩背。
 */
const STUDIO_FRAGMENT = `
  varying vec3 vDir;
  float softbox(vec3 d, vec3 c, vec2 halfSize, float edge) {
    vec3 u = normalize(cross(vec3(0.0, 1.0, 0.001), c));
    vec3 v = cross(c, u);
    float f = dot(d, c);
    if (f <= 0.0) return 0.0;
    vec2 q = abs(vec2(dot(d, u), dot(d, v)) / f) - halfSize;
    return (1.0 - smoothstep(-edge, edge, q.x)) * (1.0 - smoothstep(-edge, edge, q.y));
  }
  void main() {
    vec3 d = normalize(vDir);
    vec3 sky = mix(vec3(0.13, 0.135, 0.145), vec3(0.36, 0.37, 0.39), smoothstep(-0.1, 0.9, d.y));
    vec3 floorTone = mix(vec3(0.19, 0.17, 0.15), vec3(0.07, 0.06, 0.05), smoothstep(-0.05, -0.8, d.y));
    vec3 c = mix(floorTone, sky, smoothstep(-0.12, 0.08, d.y));
    // 左右两侧各压暗一段，反射里才有明暗交替
    c *= 1.0 - 0.55 * smoothstep(0.35, 0.0, abs(d.x + 0.35)) * step(0.0, d.z) * smoothstep(0.7, 0.1, abs(d.y));
    // 主灯中间亮四周暗，铜面上的高光才有渐层，不是一整块平光
    c += vec3(1.0, 0.95, 0.87) * 2.6 * softbox(d, normalize(vec3(-0.62, 0.55, 0.62)), vec2(0.52, 0.42), 0.26);
    c += vec3(1.0, 0.96, 0.90) * 15.0 * softbox(d, normalize(vec3(-0.62, 0.60, 0.60)), vec2(0.17, 0.13), 0.09);
    c += vec3(0.86, 0.93, 1.0) * 4.6 * softbox(d, normalize(vec3(0.94, 0.12, 0.34)), vec2(0.15, 0.95), 0.07);
    c += vec3(0.95, 0.97, 1.0) * 4.4 * softbox(d, normalize(vec3(-0.93, 0.10, -0.32)), vec2(0.12, 0.95), 0.06);
    c += vec3(1.0, 0.93, 0.84) * 4.6 * softbox(d, normalize(vec3(0.36, 0.55, -0.76)), vec2(0.42, 0.30), 0.10);
    c += vec3(1.0, 0.98, 0.95) * 2.2 * softbox(d, normalize(vec3(0.05, 1.0, 0.12)), vec2(0.7, 0.5), 0.2);
    gl_FragColor = vec4(c, 1.0);
  }
`;

export function createStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene();
  const geometry = new THREE.SphereGeometry(10, 32, 24);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: STUDIO_FRAGMENT,
  });
  scene.add(new THREE.Mesh(geometry, material));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, 0.015, 0.1, 40);
  pmrem.dispose();
  geometry.dispose();
  material.dispose();
  return target;
}
