import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { BodyStyle, SceneTheme } from '../types.ts';

/**
 * 三材质半透明人体系统（由 meridian-atlas 升级）：
 * - realistic（写实肤质）：暖肤色、包裹次表面散射、顶点 AO、视角相关透明度
 * - jade（玄玉透影）：暗底深青玉全息 + 扫描光带；明底清透青白素玉
 * - bronze（古铜人）：宋代针灸铜人与灯下青铜镜质感——暖暗青铜微金属光泽 + 半透明透视经脉
 */

const JADE_VERTEX_SHADER = `
  varying vec3 vNormal;
  varying vec3 vViewPosition;
  varying vec3 vWorldPosition;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPos.xyz;
    vNormal = normalize(normalMatrix * normal);
    vec4 mvPosition = viewMatrix * worldPos;
    vViewPosition = -mvPosition.xyz;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

// 全局共享已加载的 GLTF 几何，避免多张图重复解码 body.glb
const sharedGeometryCache = new Map<string, Promise<{ geometry: THREE.BufferGeometry; matrixWorld: THREE.Matrix4 }>>();

export function loadSharedBodyGeometry(modelUrl: string) {
  let promise = sharedGeometryCache.get(modelUrl);
  if (!promise) {
    promise = (async () => {
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      const gltf = await loader.loadAsync(modelUrl);
      gltf.scene.updateMatrixWorld(true);
      let source: THREE.Mesh | null = null;
      gltf.scene.traverse((obj) => {
        if (!source && (obj as THREE.Mesh).isMesh) source = obj as THREE.Mesh;
      });
      if (!source) throw new Error('No mesh found in body.glb');
      const mesh: THREE.Mesh = source;
      return { geometry: mesh.geometry, matrixWorld: mesh.matrixWorld.clone() };
    })().catch((err) => {
      sharedGeometryCache.delete(modelUrl);
      throw err;
    });
    sharedGeometryCache.set(modelUrl, promise);
  }
  return promise;
}

export class BodySystem {
  public readonly group = new THREE.Group();
  public modelReady: Promise<void>;
  public mesh: THREE.Mesh | null = null;

  private depthMesh: THREE.Mesh | null = null;
  private skinMesh: THREE.Mesh | null = null;
  private jadeMesh: THREE.Mesh | null = null;
  private bronzeMesh: THREE.Mesh | null = null;

  private depthMaterial: THREE.MeshBasicMaterial;
  private skinMaterial: THREE.MeshPhysicalMaterial;
  private bronzeMaterial: THREE.MeshPhysicalMaterial;
  private jadeMaterial: THREE.ShaderMaterial;
  private envTarget: THREE.WebGLRenderTarget | null = null;

  private keyLight!: THREE.DirectionalLight;
  private fillLight!: THREE.DirectionalLight;
  private backLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private rimRightLight!: THREE.DirectionalLight;

  private readonly skinUniforms = { uOpacity: { value: 0.72 } };
  private readonly bronzeUniforms = { uOpacity: { value: 0.72 } };

  private opacity = 0.72;
  private style: BodyStyle = 'realistic';
  private theme: SceneTheme = 'dark';
  private reducedMotion = false;
  private bounds = new THREE.Box3();

  constructor(
    modelUrl: string,
    initialOpacity = 0.72,
    reducedMotion = false,
    initialStyle: BodyStyle = 'realistic',
    initialTheme: SceneTheme = 'dark',
  ) {
    this.reducedMotion = reducedMotion;
    this.style = initialStyle;
    this.theme = initialTheme;
    this.group.name = 'BodySystem';

    this.depthMaterial = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });

    this.skinMaterial = this.createSkinMaterial();
    this.bronzeMaterial = this.createBronzeMaterial();
    this.jadeMaterial = this.createJadeMaterial(initialOpacity);

    this.addLights();
    this.setOpacity(initialOpacity);
    this.setTheme(initialTheme);
    this.modelReady = this.loadModel(modelUrl);
  }

  public initEnvironment(renderer: THREE.WebGLRenderer) {
    if (this.envTarget) return;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    this.envTarget = pmrem.fromScene(room, 0.04);
    room.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    });
    pmrem.dispose();
    this.skinMaterial.envMap = this.envTarget.texture;
    this.skinMaterial.envMapIntensity = this.theme === 'light' ? 0.58 : 0.42;
    this.skinMaterial.needsUpdate = true;
    this.bronzeMaterial.envMap = this.envTarget.texture;
    this.bronzeMaterial.envMapIntensity = this.theme === 'light' ? 0.95 : 0.85;
    this.bronzeMaterial.needsUpdate = true;
  }

  private addLights() {
    this.keyLight = new THREE.DirectionalLight('#fff1e4', 2.1);
    this.keyLight.position.set(-3.2, 5.5, 6.5);
    this.fillLight = new THREE.DirectionalLight('#cfe3ff', 0.58);
    this.fillLight.position.set(5.5, 1.2, 3.0);
    this.backLight = new THREE.DirectionalLight('#ffe6d2', 1.2);
    this.backLight.position.set(2.5, 5.0, -6.0);
    this.rimLight = new THREE.DirectionalLight('#7fe7d8', 0.85);
    this.rimLight.position.set(-6.0, 2.5, -4.0);
    this.rimRightLight = new THREE.DirectionalLight('#e8c66a', 0.55);
    this.rimRightLight.position.set(6.5, 1.0, -3.5);
    this.group.add(this.keyLight, this.fillLight, this.backLight, this.rimLight, this.rimRightLight);
  }

  private createSkinMaterial(): THREE.MeshPhysicalMaterial {
    const material = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#c9b2a0'),
      roughness: 0.52,
      metalness: 0,
      sheen: 0.35,
      sheenColor: new THREE.Color('#f3e2d3'),
      sheenRoughness: 0.6,
      clearcoat: 0.06,
      clearcoatRoughness: 0.55,
      specularIntensity: 0.55,
      transparent: true,
      depthWrite: false,
      depthFunc: THREE.LessEqualDepth,
    });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.skinUniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vWorldPos;
uniform float uOpacity;
float skinHash( vec3 p ) { p = fract( p * 0.1031 ); p += dot( p, p.zyx + 31.32 ); return fract( ( p.x + p.y ) * p.z ); }
float skinNoise( vec3 p ) {
  vec3 i = floor( p ); vec3 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( mix( skinHash( i ), skinHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( skinHash( i + vec3( 0, 1, 0 ) ), skinHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
    mix( mix( skinHash( i + vec3( 0, 0, 1 ) ), skinHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( skinHash( i + vec3( 0, 1, 1 ) ), skinHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ),
    f.z );
}`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
  float skinMottle = skinNoise( vWorldPos * 5.0 ) * 0.6 + skinNoise( vWorldPos * 13.0 ) * 0.4;
  diffuseColor.rgb *= mix( vec3( 0.95, 0.94, 0.95 ), vec3( 1.03, 1.0, 0.98 ), skinMottle );
  float extremity = smoothstep( 0.9, 1.6, abs( vWorldPos.x ) ) + smoothstep( -2.2, -2.75, vWorldPos.y ) + smoothstep( 2.35, 2.7, vWorldPos.y ) * 0.5;
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 1.01, 0.95, 0.92 ), clamp( extremity, 0.0, 1.0 ) * 0.5 );`,
        )
        .replace(
          'vec3 irradiance = dotNL * directLight.color;',
          `float rawNL = dot( geometryNormal, directLight.direction );
  float wrapNL = saturate( ( rawNL + 0.38 ) / 1.38 );
  float terminator = saturate( 1.0 - abs( rawNL ) * 3.0 ) * step( -0.38, rawNL );
  vec3 irradiance = wrapNL * directLight.color + terminator * vec3( 0.62, 0.42, 0.34 ) * 0.1 * directLight.color;`,
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
  #ifdef USE_COLOR
    float vertexAO = clamp( vColor.r, 0.0, 1.0 );
    reflectedLight.indirectDiffuse *= mix( 0.38, 1.0, vertexAO );
    reflectedLight.indirectSpecular *= mix( 0.52, 1.0, vertexAO );
  #endif`,
        )
        .replace(
          '#include <opaque_fragment>',
          `float skinFresnel = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 1.6 );
  float skinAlpha = uOpacity >= 0.95 ? 1.0 : mix( uOpacity, min( 1.0, uOpacity + 0.42 ), skinFresnel );
  gl_FragColor = vec4( outgoingLight, skinAlpha );`,
        );
    };
    return material;
  }

  /** 古铜人材质：暖青铜微金属光泽 + 顶点 AO 绿锈阴影 + 视角相关半透明 */
  private createBronzeMaterial(): THREE.MeshPhysicalMaterial {
    const material = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#826a4a'),
      roughness: 0.42,
      metalness: 0.52,
      clearcoat: 0.14,
      clearcoatRoughness: 0.45,
      transparent: true,
      depthWrite: false,
      depthFunc: THREE.LessEqualDepth,
    });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.bronzeUniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uOpacity;')
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
  #ifdef USE_COLOR
    float bronzeAO = clamp( vColor.r, 0.0, 1.0 );
    reflectedLight.indirectDiffuse *= mix( 0.3, 1.0, bronzeAO );
    reflectedLight.directDiffuse = mix( reflectedLight.directDiffuse * vec3( 0.72, 0.88, 0.82 ), reflectedLight.directDiffuse, bronzeAO );
  #endif`,
        )
        .replace(
          '#include <opaque_fragment>',
          `float bronzeFresnel = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 1.7 );
  float bronzeAlpha = uOpacity >= 0.95 ? 1.0 : mix( uOpacity, min( 1.0, uOpacity + 0.4 ), bronzeFresnel );
  gl_FragColor = vec4( outgoingLight, bronzeAlpha );`,
        );
    };
    return material;
  }

  private createJadeMaterial(initialOpacity: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      vertexShader: JADE_VERTEX_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: initialOpacity },
        uInnerColor: { value: new THREE.Color('#0c2d31') },
        uRimColor: { value: new THREE.Color('#9ff3e6') },
        uScanSpeed: { value: this.reducedMotion ? 0.0 : 1.0 / 9.5 },
        uScanWidth: { value: 0.08 },
        uScanIntensity: { value: this.reducedMotion ? 0.0 : 0.22 },
        uIsLight: { value: 0.0 },
      },
      fragmentShader: `
        varying vec3 vNormal;
        varying vec3 vViewPosition;
        varying vec3 vWorldPosition;

        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uInnerColor;
        uniform vec3 uRimColor;
        uniform float uScanSpeed;
        uniform float uScanWidth;
        uniform float uScanIntensity;
        uniform float uIsLight;

        void main() {
          vec3 normal = normalize(vNormal);
          vec3 viewDir = normalize(vViewPosition);
          float NdotV = max(0.0, dot(normal, viewDir));
          float fresnel = pow(1.0 - NdotV, 2.1);

          float normY = (vWorldPosition.y + 2.8) / 5.6;
          float scanPos = fract(uTime * uScanSpeed);
          float scanBand = smoothstep(uScanWidth, 0.0, abs(normY - scanPos)) * uScanIntensity;

          if (uIsLight > 0.5) {
            // 明底青白素玉：中心清透玉白，轮廓呈现青黛墨韵，层次清晰
            float shade = 0.68 + 0.32 * max(0.0, dot(normal, normalize(vec3(-0.35, 0.6, 0.7))));
            vec3 inner = uInnerColor * shade;
            vec3 col = mix(inner, uRimColor, fresnel * 0.85) + vec3(0.06, 0.09, 0.09) * scanBand;
            float baseAlpha = uOpacity * 0.68;
            float alpha = mix(baseAlpha * 0.55, min(0.96, baseAlpha * 1.35 + 0.16), fresnel);
            gl_FragColor = vec4(col, alpha);
          } else {
            vec3 rim = uRimColor * (1.0 + scanBand * 1.8);
            vec3 col = mix(uInnerColor, rim, fresnel) + uInnerColor * 0.18;
            float jadeOpacity = uOpacity * 0.62;
            float alpha = mix(jadeOpacity * 0.52, min(1.0, jadeOpacity * 1.55), fresnel);
            gl_FragColor = vec4(col, alpha);
          }
        }
      `,
    });
  }

  private async loadModel(modelUrl: string): Promise<void> {
    const { geometry, matrixWorld } = await loadSharedBodyGeometry(modelUrl);
    if (geometry.hasAttribute('color')) {
      this.skinMaterial.vertexColors = true;
      this.skinMaterial.needsUpdate = true;
      this.bronzeMaterial.vertexColors = true;
      this.bronzeMaterial.needsUpdate = true;
    }

    const place = (mat: THREE.Material, order: number) => {
      const m = new THREE.Mesh(geometry, mat);
      m.matrixAutoUpdate = false;
      m.matrix.copy(matrixWorld);
      m.renderOrder = order;
      this.group.add(m);
      return m;
    };

    this.depthMesh = place(this.depthMaterial, 10);
    this.skinMesh = place(this.skinMaterial, 11);
    this.jadeMesh = place(this.jadeMaterial, 12);
    this.bronzeMesh = place(this.bronzeMaterial, 13);
    this.mesh = this.skinMesh;
    this.applyStyleVisibility();

    this.group.updateMatrixWorld(true);
    this.bounds.setFromObject(this.skinMesh);
  }

  public setTheme(theme: SceneTheme) {
    this.theme = theme;
    const isLight = theme === 'light';
    (this.jadeMaterial.uniforms['uIsLight'] as { value: number }).value = isLight ? 1.0 : 0.0;
    if (isLight) {
      (this.jadeMaterial.uniforms['uInnerColor'] as { value: THREE.Color }).value.set('#b8ccc8');
      (this.jadeMaterial.uniforms['uRimColor'] as { value: THREE.Color }).value.set('#3d6266');
      this.skinMaterial.color.set('#cbb09b');
      this.bronzeMaterial.color.set('#7a6244');
      this.keyLight.intensity = 2.35;
      this.fillLight.color.set('#e8eef6');
      this.fillLight.intensity = 0.85;
      this.backLight.intensity = 1.45;
      this.rimLight.color.set('#d2e4e0');
      this.rimLight.intensity = 0.45;
      this.rimRightLight.color.set('#f5e5cc');
      this.rimRightLight.intensity = 0.4;
    } else {
      (this.jadeMaterial.uniforms['uInnerColor'] as { value: THREE.Color }).value.set('#0c2d31');
      (this.jadeMaterial.uniforms['uRimColor'] as { value: THREE.Color }).value.set('#9ff3e6');
      this.skinMaterial.color.set('#c9b2a0');
      this.bronzeMaterial.color.set('#876e4d');
      this.keyLight.intensity = 2.1;
      this.fillLight.color.set('#cfe3ff');
      this.fillLight.intensity = 0.55;
      this.backLight.intensity = 1.15;
      this.rimLight.color.set('#7fe7d8');
      this.rimLight.intensity = 0.88;
      this.rimRightLight.color.set('#e8c66a');
      this.rimRightLight.intensity = 0.55;
    }
    if (this.envTarget) {
      this.skinMaterial.envMapIntensity = isLight ? 0.58 : 0.42;
      this.bronzeMaterial.envMapIntensity = isLight ? 0.95 : 0.85;
    }
  }

  public setOpacity(opacity: number) {
    this.opacity = Math.max(0.15, Math.min(1.0, opacity));
    this.skinUniforms.uOpacity.value = this.opacity;
    this.bronzeUniforms.uOpacity.value = this.opacity;
    (this.jadeMaterial.uniforms['uOpacity'] as { value: number }).value = this.opacity;
  }

  public setStyle(style: BodyStyle) {
    this.style = style;
    this.applyStyleVisibility();
  }

  private applyStyleVisibility() {
    if (this.skinMesh) this.skinMesh.visible = this.style === 'realistic';
    if (this.jadeMesh) this.jadeMesh.visible = this.style === 'jade';
    if (this.bronzeMesh) this.bronzeMesh.visible = this.style === 'bronze';
  }

  public update(timeSec: number) {
    if (!this.reducedMotion) {
      (this.jadeMaterial.uniforms['uTime'] as { value: number }).value = timeSec;
    }
  }

  public dispose() {
    this.skinMaterial.dispose();
    this.bronzeMaterial.dispose();
    this.jadeMaterial.dispose();
    this.depthMaterial.dispose();
    this.envTarget?.dispose();
    // 几何体在 sharedGeometryCache 中跨实例复用，不在此销毁
  }
}
