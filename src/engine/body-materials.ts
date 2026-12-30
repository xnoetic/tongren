import * as THREE from 'three';

/**
 * 人偶三种材质的着色代码。写实与铜质建在 MeshPhysicalMaterial 上，用 onBeforeCompile 换掉其中几段。
 *
 * onBeforeCompile 拿到的源码里 #include 还没有展开，要改 chunk 内部的语句必须连 chunk 一起换，
 * 所以替换一律走 swap()：找不到目标就报错，不留「改了但没生效」的补丁。
 */
export interface BodyUniforms {
  uOpacity: { value: number };
  uIsLight: { value: number };
  /** 体内路线周围的透视窗：r 通道为该像素的透视程度 */
  uXrayMap: { value: THREE.Texture | null };
  uXrayAmount: { value: number };
  uXrayTexel: { value: THREE.Vector2 };
  /** 窗里露出的底色 */
  uXrayColor: { value: THREE.Color };
  /** 底色按体表明暗缩放：x 为最暗处的倍数，y 为随亮度增加的量 */
  uXrayRelief: { value: THREE.Vector2 };
}

export function createBodyUniforms(opacity: number): BodyUniforms {
  return {
    uOpacity: { value: opacity },
    uIsLight: { value: 0 },
    uXrayMap: { value: null },
    uXrayAmount: { value: 0 },
    uXrayTexel: { value: new THREE.Vector2(1, 1) },
    uXrayColor: { value: new THREE.Color() },
    uXrayRelief: { value: new THREE.Vector2(1, 0) },
  };
}

function swap(source: string, target: string, replacement: string): string {
  if (!source.includes(target)) throw new Error(`body shader: 找不到要替换的片段 ${target.slice(0, 60)}`);
  return source.replace(target, () => replacement);
}

const VERTEX_PARS = `#include <common>
attribute vec4 _detail;
attribute vec3 color;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec4 vDetail;
varying float vAO;`;

const VERTEX_MAIN = `#include <project_vertex>
vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
vDetail = _detail;
vAO = color.r;`;

const XRAY_PARS = `
uniform float uOpacity;
uniform float uIsLight;
uniform sampler2D uXrayMap;
uniform float uXrayAmount;
uniform vec2 uXrayTexel;
uniform vec3 uXrayColor;
uniform vec2 uXrayRelief;
/** 中心按「浓淡」透出底色，轮廓保留 */
float bodyAlpha(float ndv, float lift, float power) {
  return uOpacity >= 0.95 ? 1.0 : mix(uOpacity, min(1.0, uOpacity + lift), pow(1.0 - ndv, power));
}
/** 体内路线附近开的透视窗：正对的面让开，轮廓处少让，体形还在 */
float bodyWindow(float ndv) {
  if (uXrayAmount <= 0.0) return 0.0;
  return uXrayAmount * texture2D(uXrayMap, gl_FragCoord.xy * uXrayTexel).r * mix(0.92, 0.30, pow(1.0 - ndv, 2.0));
}
/** 窗里换成底色，但留着原来的明暗起伏，看得出是半透的身体而不是贴上去的纸 */
vec3 bodyPane(vec3 lit) {
  float relief = sqrt(max(0.0, dot(lit, vec3(0.30, 0.59, 0.11))));
  return uXrayColor * (uXrayRelief.x + uXrayRelief.y * relief);
}`;

const FRAGMENT_PARS = `#include <common>
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec4 vDetail;
varying float vAO;
${XRAY_PARS}
float bodyHash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float bodyNoise(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(bodyHash(i), bodyHash(i + vec3(1, 0, 0)), f.x), mix(bodyHash(i + vec3(0, 1, 0)), bodyHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(bodyHash(i + vec3(0, 0, 1)), bodyHash(i + vec3(1, 0, 1)), f.x), mix(bodyHash(i + vec3(0, 1, 1)), bodyHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float bodyFbm(vec3 p) { return bodyNoise(p) * 0.55 + bodyNoise(p * 2.03 + 7.1) * 0.28 + bodyNoise(p * 4.07 + 3.7) * 0.17; }
/** 遮蔽处的光在同色表面间多次反弹，暗部偏暖而不发灰（Jimenez 2016） */
vec3 bodyBounce(float ao, vec3 albedo) {
  vec3 a = 2.0404 * albedo - 0.3324;
  vec3 b = -4.7951 * albedo + 0.6417;
  vec3 c = 2.7552 * albedo + 0.6903;
  return max(vec3(ao), ((ao * a + b) * ao + c) * ao);
}
/** 只压高光、不动中间调的色调曲线。写进材质里，明景直出与暗景后处理两条路径颜色才一致 */
vec3 bodyTone(vec3 c) {
  float peak = max(c.r, max(c.g, c.b));
  if (peak <= 0.6) return c;
  float shoulder = 1.0 - 0.16 / (peak - 0.2);
  c *= shoulder / peak;
  return mix(c, vec3(shoulder), 1.0 - 1.0 / (0.12 * (peak - shoulder) + 1.0));
}
/** 近看才出现的细微起伏：远处一像素盖过纹理周期，留着只会闪 */
vec3 bodyRelief(vec3 n, vec3 p, float freq, float amount) {
  float px = length(fwidth(p));
  float near = 1.0 - smoothstep(0.35, 1.1, px * freq);
  if (near <= 0.0) return n;
  float e = 0.35 / freq;
  float h = bodyNoise(p * freq);
  vec3 g = vec3(bodyNoise((p + vec3(e, 0, 0)) * freq), bodyNoise((p + vec3(0, e, 0)) * freq), bodyNoise((p + vec3(0, 0, e)) * freq)) - h;
  g -= n * dot(g, n);
  return normalize(n - g * amount * near);
}`;

const SHADOW_PARS = `#include <shadowmap_pars_fragment>
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
float bodyShadow(sampler2DShadow map, vec2 size, float bias, float radius, vec4 coord) {
  vec3 c = coord.xyz / coord.w;
  c.z += bias;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  float phi = interleavedGradientNoise(gl_FragCoord.xy) * PI2;
  float s = 0.0;
  for (int k = 0; k < SHADOW_TAPS; k++) s += texture(map, vec3(c.xy + vogelDiskSample(k, SHADOW_TAPS, phi) * radius / size, c.z));
  return s / float(SHADOW_TAPS);
}
#endif`;

const SHADOW_CALL =
  'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;';
const SHADOW_VALUE =
  '( directLight.visible && receiveShadow ) ? bodyShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0';

/** 两种实体材质共用的骨架：顶点数据、阴影采样、色调曲线与透明度 */
function installBody(
  material: THREE.MeshPhysicalMaterial,
  uniforms: BodyUniforms,
  pieces: { name: string; pars?: string; albedo: string; roughness: string; metalness?: string; normal: string; occlusion: string; penumbra: string; lighting?: (chunk: string) => string; finish: string; alpha: string },
) {
  material.toneMapped = false;
  // 三种材质的 onBeforeCompile 源码相同，默认缓存键会让它们误用同一个程序
  material.customProgramCacheKey = () => `tongren-${pieces.name}`;
  material.defines = { ...material.defines, SHADOW_TAPS: 12 };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    let v = shader.vertexShader;
    v = swap(v, '#include <common>', VERTEX_PARS);
    v = swap(v, '#include <project_vertex>', VERTEX_MAIN);
    shader.vertexShader = v;

    let f = shader.fragmentShader;
    f = swap(f, '#include <common>', `${FRAGMENT_PARS}\n${pieces.pars ?? ''}`);
    f = swap(f, '#include <shadowmap_pars_fragment>', SHADOW_PARS);
    f = swap(f, '#include <color_fragment>', pieces.albedo);
    f = swap(f, '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${pieces.roughness}`);
    if (pieces.metalness) f = swap(f, '#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${pieces.metalness}`);
    f = swap(f, '#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${pieces.normal}`);
    if (pieces.lighting) f = swap(f, '#include <lights_physical_pars_fragment>', pieces.lighting(THREE.ShaderChunk.lights_physical_pars_fragment));
    f = swap(f, '#include <lights_fragment_begin>', swap(THREE.ShaderChunk.lights_fragment_begin, SHADOW_CALL, `directLight.color *= ${pieces.penumbra.replace('SHADOW', () => SHADOW_VALUE)};`));
    f = swap(f, '#include <aomap_fragment>', pieces.occlusion);
    f = swap(f, '#include <opaque_fragment>', `${pieces.finish}\n  gl_FragColor = vec4(outgoingLight, ${pieces.alpha});\n  gl_FragColor.rgb = bodyTone(gl_FragColor.rgb);\n  gl_FragColor.rgb = mix(gl_FragColor.rgb, bodyPane(gl_FragColor.rgb), bodyWindow(facing));`);
    shader.fragmentShader = f;
  };
}

/**
 * 写实肤质：肤色按血色、曲率与遮蔽分区，漫射按红绿蓝三色各自的散射距离绕过明暗交界，
 * 耳廓指端透光，发际与眉画出头面骨度的参照。
 */
export function createSkinMaterial(uniforms: BodyUniforms): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#d6b29c'),
    roughness: 0.47,
    metalness: 0,
    clearcoat: 0.22,
    clearcoatRoughness: 0.34,
    specularIntensity: 0.8,
    transparent: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
  });
  installBody(material, uniforms, {
    name: 'skin',
    pars: `
float skinThin = 0.0;
vec3 skinWrap(float ndl) {
  // 红光在皮下走得远，绿蓝近：交界处由黄转红再入暗
  vec3 w = vec3(0.34, 0.16, 0.10) + skinThin * vec3(0.30, 0.12, 0.06);
  return pow(clamp((ndl + w) / (1.0 + w), 0.0, 1.0), 1.0 + w * 0.9);
}`,
    albedo: `
  float flush = vDetail.z;
  float hair = vDetail.w;
  float cavity = 1.0 - smoothstep(0.10, 0.50, vDetail.x);
  float relief = vDetail.x - 0.54;
  float mottle = bodyFbm(vWorldPos * 4.2) - 0.5;
  float grain = bodyNoise(vWorldPos * 38.0) - 0.5;
  skinThin = (1.0 - smoothstep(0.18, 0.62, vDetail.y));
  vec3 skin = diffuseColor.rgb;
  skin *= 1.0 + mottle * vec3(0.10, 0.17, 0.20) + grain * vec3(0.03, 0.045, 0.05);
  skin = mix(skin, skin * vec3(1.02, 0.76, 0.70), smoothstep(0.0, 0.65, flush) * 0.62);
  // 肌间沟与骨缘按曲率压暗提亮，相当于把散射遮住的小起伏补回来
  skin *= 1.0 + clamp(relief, -0.36, 0.22) * vec3(0.62, 0.86, 0.94);
  skin = mix(skin, skin * vec3(0.84, 0.64, 0.56), cavity * 0.60);
  float lip = smoothstep(0.66, 0.94, flush);
  skin = mix(skin, vec3(0.41, 0.155, 0.142), lip * 0.55);
  // 短发茬与眉：沿生长方向拉长的噪声，边缘自然疏落
  float brow = step(vWorldPos.y, 2.57) * step(0.2, vWorldPos.z);
  float strands = bodyNoise(vWorldPos * mix(vec3(170.0, 170.0, 80.0), vec3(70.0, 260.0, 120.0), brow));
  float density = smoothstep(0.12, 0.95, hair) * mix(1.0, 0.55 + 0.9 * strands, 1.0 - hair * 0.55);
  skin = mix(skin, mix(vec3(0.120, 0.105, 0.100), vec3(0.040, 0.030, 0.026), brow), saturate(density) * mix(0.62, 0.84, brow) * (0.80 + 0.20 * strands));
  // 睑缘：眼球表面外缘的一圈皮肤，上睑更深，是睫毛的位置
  vec3 toEye = vWorldPos - vec3(sign(vWorldPos.x) * 0.1087, 2.4845, 0.2901);
  float lash = (1.0 - smoothstep(0.0408, 0.0450, length(toEye))) * step(0.010, toEye.z);
  skin = mix(skin, vec3(0.055, 0.032, 0.026), lash * mix(0.30, 0.78, smoothstep(-0.004, 0.010, toEye.y)));
  diffuseColor.rgb = skin;`,
    roughness: `
  roughnessFactor += grain * 0.06 + cavity * 0.10 - lip * 0.14 + density * 0.16;
  roughnessFactor -= 0.07 * smoothstep(0.12, 0.02, abs(vWorldPos.x)) * smoothstep(2.26, 2.36, vWorldPos.y) * step(0.2, vWorldPos.z);`,
    normal: `
  {
    vec3 wn = normalize(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    wn = bodyRelief(wn, vWorldPos, 190.0, 0.34 + density * 0.40);
    normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
  }`,
    lighting: (chunk) =>
      swap(
        chunk,
        'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseContribution ) * ( 1.0 - F );',
        `float skinNL = dot( geometryNormal, directLight.direction );
	reflectedLight.directDiffuse += skinWrap( skinNL ) * directLight.color * BRDF_Lambert( material.diffuseContribution ) * ( 1.0 - F );
	float through = pow( saturate( dot( geometryViewDir, - normalize( directLight.direction + geometryNormal * 0.3 ) ) ), 3.0 );
	reflectedLight.directDiffuse += through * skinThin * vAO * vAO * directLight.color * vec3( 0.30, 0.060, 0.022 );`,
      ),
    penumbra: 'pow( vec3( SHADOW ), vec3( 0.72, 1.0, 1.12 ) )',
    occlusion: `
  vec3 occlusion = bodyBounce(vAO, material.diffuseColor);
  // 背光面看到的多是皮下透过来的光，偏红
  reflectedLight.indirectDiffuse *= occlusion * vec3(1.10, 0.95, 0.88);
  reflectedLight.directDiffuse *= mix(vec3(1.0), occlusion, 0.45);
  float openness = saturate(dot(geometryNormal, geometryViewDir));
  float gloss = computeSpecularOcclusion(openness, vAO, material.roughness);
  reflectedLight.indirectSpecular *= gloss;
  reflectedLight.directSpecular *= mix(1.0, vAO, 0.6);
  clearcoatSpecularIndirect *= gloss;`,
    finish: `
  float facing = saturate(dot(normalize(vWorldNormal), normalize(cameraPosition - vWorldPos)));
  float edge = pow(1.0 - facing, 3.2);
  // 明底上收一圈暖影，把轮廓从纸面上托出来；暗底留给轮廓光
  outgoingLight *= mix(vec3(1.0), vec3(0.80, 0.66, 0.58), edge * uIsLight);
  outgoingLight += edge * (1.0 - uIsLight) * vec3(0.020, 0.030, 0.034);`,
    alpha: 'bodyAlpha(facing, 0.42, 1.6)',
  });
  return material;
}

/**
 * 铜质：铸铜人像。凸起处因常年摩挲露出亮铜，平处是深褐包浆，凹处积铜绿；
 * 明暗几乎全部来自环境反射，所以粗糙度与遮蔽比固有色更要紧。
 */
export function createBronzeMaterial(uniforms: BodyUniforms): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#ffffff'),
    roughness: 0.4,
    metalness: 1,
    transparent: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
  });
  installBody(material, uniforms, {
    name: 'bronze',
    albedo: `
  float cloud = bodyFbm(vWorldPos * 2.7 + 11.0);
  float mottle = bodyFbm(vWorldPos * 9.5 + 3.0);
  float drip = bodyNoise(vec3(vWorldPos.x * 24.0, vWorldPos.y * 1.7, vWorldPos.z * 24.0));
  float speck = bodyNoise(vWorldPos * 62.0);
  float cavity = 1.0 - smoothstep(0.22, 0.54, vDetail.x);
  // 由外到里三层：磨亮的铜、发乌的包浆、凹处的铜绿。同一个场取两道阈值，铜绿外面总有一圈乌边
  float field = (1.0 - vAO) * 1.05 + cavity * 0.55 + (cloud - 0.5) * 0.60 + (mottle - 0.5) * 0.80 + (drip - 0.5) * 0.34 + (speck - 0.5) * 0.42;
  float crust = smoothstep(0.10, 0.78, field);
  float patina = smoothstep(0.52, 1.12, field);
  float worn = smoothstep(0.52, 0.90, vDetail.x + (mottle - 0.5) * 0.26) * (1.0 - crust);
  vec3 oxide = mix(vec3(0.150, 0.070, 0.031), vec3(0.320, 0.165, 0.073), smoothstep(0.25, 0.75, cloud));
  vec3 metal = mix(oxide, vec3(0.800, 0.490, 0.215), 0.12 + 0.66 * worn);
  metal = mix(metal, vec3(0.082, 0.047, 0.027), crust * 0.72);
  vec3 verdigris = mix(vec3(0.030, 0.066, 0.052), vec3(0.105, 0.195, 0.150), mottle * 0.55 + speck * 0.45);
  diffuseColor.rgb = mix(metal, verdigris, patina * 0.85);`,
    roughness: `
  roughnessFactor = mix(0.38, 0.25, worn) + (mottle - 0.5) * 0.16 + (speck - 0.5) * 0.06;
  roughnessFactor = mix(mix(roughnessFactor, 0.56, crust), 0.82, patina);`,
    metalness: `
  metalnessFactor = 1.0 - 0.18 * crust - 0.74 * patina;`,
    normal: `
  {
    vec3 wn = normalize(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    wn = bodyRelief(wn, vWorldPos, 34.0, 0.030 + patina * 0.07);
    wn = bodyRelief(wn, vWorldPos, 150.0, 0.05 + patina * 0.22);
    normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
  }`,
    penumbra: 'mix( 0.12, 1.0, SHADOW )',
    occlusion: `
  reflectedLight.indirectDiffuse *= bodyBounce(vAO, material.diffuseColor);
  float openness = saturate(dot(geometryNormal, geometryViewDir));
  float gloss = computeSpecularOcclusion(openness, vAO, material.roughness);
  // 遮蔽处反射到的是旁边的铜，不是黑
  reflectedLight.indirectSpecular *= mix(material.diffuseColor * 0.55, vec3(1.0), gloss);
  // 高光以环境里的灯箱为主，平行光只补一点方向感，叠满会糊成一片
  reflectedLight.directSpecular *= 0.34 * mix(0.35, 1.0, vAO);`,
    finish: `
  float facing = saturate(dot(normalize(vWorldNormal), normalize(cameraPosition - vWorldPos)));
  outgoingLight *= mix(1.0, 0.72, pow(1.0 - facing, 4.0) * uIsLight);`,
    alpha: 'bodyAlpha(facing, 0.40, 1.7)',
  });
  return material;
}

/** 眼球：虹膜居中平视；巩膜在上睑下方压暗，角膜单独一层高光 */
export function createEyeMaterial(uniforms: BodyUniforms): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#ffffff'),
    roughness: 0.32,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    transparent: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
  });
  installBody(material, uniforms, {
    name: 'eye',
    albedo: `
  // 眼球几何在 _detail 里存的是球面方向（0..1），z 为视线
  vec3 gaze = normalize(vDetail.xyz * 2.0 - 1.0);
  float a = acos(clamp(gaze.z, -1.0, 1.0));
  float spoke = bodyNoise(vec3(atan(gaze.y, gaze.x) * 9.0, a * 14.0, 1.0));
  vec3 sclera = mix(vec3(0.70, 0.62, 0.56), vec3(0.60, 0.36, 0.29), smoothstep(0.75, 1.25, a));
  vec3 iris = mix(vec3(0.130, 0.060, 0.028), vec3(0.055, 0.026, 0.014), smoothstep(0.20, 0.44, a)) * (0.7 + 0.6 * spoke);
  vec3 eye = mix(iris, sclera, smoothstep(0.445, 0.505, a));
  eye = mix(vec3(0.006), eye, smoothstep(0.145, 0.180, a));
  diffuseColor.rgb = eye * mix(1.0, 0.42, smoothstep(0.10, 0.36, gaze.y));`,
    roughness: '',
    normal: '',
    penumbra: 'mix( 0.25, 1.0, SHADOW )',
    occlusion: `
  float lid = mix(1.0, 0.35, smoothstep(0.12, 0.42, vDetail.y * 2.0 - 1.0));
  reflectedLight.indirectDiffuse *= 0.80 * lid;
  clearcoatSpecularIndirect *= 0.45 * lid;
  reflectedLight.indirectSpecular *= 0.4 * lid;`,
    finish: '\n  float facing = 1.0;',
    alpha: 'bodyAlpha(facing, 0.42, 1.6)',
  });
  return material;
}

const JADE_VERTEX = `
  varying vec3 vNormal;
  varying vec3 vViewPosition;
  varying vec3 vWorldPosition;
  varying float vAO;
  attribute vec3 color;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPos.xyz;
    vNormal = normalize(normalMatrix * normal);
    vec4 mvPosition = viewMatrix * worldPos;
    vViewPosition = -mvPosition.xyz;
    vAO = color.r;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const JADE_FRAGMENT = `
  varying vec3 vNormal;
  varying vec3 vViewPosition;
  varying vec3 vWorldPosition;
  varying float vAO;
  ${XRAY_PARS}
  uniform float uTime;
  uniform vec3 uInnerColor;
  uniform vec3 uRimColor;
  uniform float uScanSpeed;
  uniform float uScanWidth;
  uniform float uScanIntensity;

  void main() {
    vec3 normal = normalize(vNormal);
    float NdotV = max(0.0, dot(normal, normalize(vViewPosition)));
    float fresnel = pow(1.0 - NdotV, 2.1);

    float normY = (vWorldPosition.y + 2.8) / 5.6;
    float scanBand = smoothstep(uScanWidth, 0.0, abs(normY - fract(uTime * uScanSpeed))) * uScanIntensity;
    float opened = 1.0 - bodyWindow(NdotV);

    if (uIsLight > 0.5) {
      // 明底青白素玉：中心清透玉白，轮廓呈现青黛墨韵，层次清晰
      float shade = 0.68 + 0.32 * max(0.0, dot(normal, normalize(vec3(-0.35, 0.6, 0.7))));
      vec3 inner = uInnerColor * shade * mix(0.82, 1.0, vAO);
      vec3 col = mix(inner, uRimColor, fresnel * 0.85) + vec3(0.06, 0.09, 0.09) * scanBand;
      float baseAlpha = uOpacity * 0.68;
      float alpha = mix(baseAlpha * 0.55, min(0.96, baseAlpha * 1.35 + 0.16), fresnel);
      gl_FragColor = vec4(col, alpha * opened);
    } else {
      vec3 rim = uRimColor * (1.0 + scanBand * 1.8);
      vec3 col = mix(uInnerColor, rim, fresnel) + uInnerColor * 0.18;
      float jadeOpacity = uOpacity * 0.62;
      float alpha = mix(jadeOpacity * 0.52, min(1.0, jadeOpacity * 1.55), fresnel);
      gl_FragColor = vec4(col, alpha * opened);
    }
  }
`;

/** 玉质：暗底深青玉透影加扫描光带，明底清透青白素玉 */
export function createJadeMaterial(uniforms: BodyUniforms, reducedMotion: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
    vertexShader: JADE_VERTEX,
    fragmentShader: JADE_FRAGMENT,
    uniforms: {
      ...uniforms,
      uTime: { value: 0 },
      uInnerColor: { value: new THREE.Color('#0c2d31') },
      uRimColor: { value: new THREE.Color('#9ff3e6') },
      uScanSpeed: { value: reducedMotion ? 0.0 : 1.0 / 9.5 },
      uScanWidth: { value: 0.08 },
      uScanIntensity: { value: reducedMotion ? 0.0 : 0.22 },
    },
  });
}
