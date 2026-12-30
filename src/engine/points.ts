import * as THREE from 'three';
import type { AtlasData, AtlasPoint, SceneTheme, Side } from '../types.ts';
import { getMeridianPointIds } from '../query.ts';
import { meridianColor } from '../palette.ts';

export interface PointItem {
  id: string;
  point: AtlasPoint;
  meridianId: string;
  side: Side;
  position: THREE.Vector3;
  color: THREE.Color;
}

/** 同时亮着三条以上经脉时，只画（也只能点）当前这一条的穴位，其余留线，免得满身是点。 */
export function pointMeridians(visibleIds: readonly string[], currentId: string): readonly string[] {
  return visibleIds.length <= 2 ? visibleIds : visibleIds.filter((id) => id === currentId);
}

/**
 * 361 穴位精灵系统（明暗双主题 + 重点穴群同时高亮）：
 * - 常规可见经脉穴位按经脉色渲染，当前经脉 100%，其他经脉 48%
 * - 当前古籍步骤提及的「重点穴群」以放大高亮态呈现（即使其本经未单独展开也可高亮显示！）
 * - 当前聚焦穴带朱红（明主题）/ 鎏金（暗主题）呼吸核心 + 双涟漪环
 */
export class PointsSystem {
  public readonly group = new THREE.Group();
  public readonly allPoints: PointItem[] = [];

  private data: AtlasData;
  private reducedMotion: boolean;
  private theme: SceneTheme;

  private instancedMesh: THREE.InstancedMesh;
  private shadowMesh: THREE.InstancedMesh;
  private pointMaterial: THREE.ShaderMaterial;
  private shadowMaterial: THREE.ShaderMaterial;

  private activeGroup = new THREE.Group();
  private activeCore: THREE.Mesh;
  private ripple1: THREE.Mesh;
  private ripple2: THREE.Mesh;
  private activeMaterial: THREE.ShaderMaterial;
  private rippleMaterial: THREE.ShaderMaterial;

  private currentMeridianId = '';
  private visibleMeridianSet = new Set<string>();
  private highlightPointSet = new Set<string>();

  constructor(data: AtlasData, reducedMotion = false, initialTheme: SceneTheme = 'dark') {
    this.data = data;
    this.reducedMotion = reducedMotion;
    this.theme = initialTheme;
    this.group.name = 'PointsSystem';

    for (const m of this.data.meridians) {
      const color = new THREE.Color(meridianColor(m.id, initialTheme, m.color));
      for (const pid of getMeridianPointIds(m)) {
        const pt = this.data.points[pid];
        if (!pt) continue;
        if (pt.positions.length === 1) {
          this.allPoints.push({ id: pid, point: pt, meridianId: m.id, side: 'left', position: new THREE.Vector3(...pt.positions[0]!), color: color.clone() });
        } else {
          if (pt.positions[0]) this.allPoints.push({ id: pid, point: pt, meridianId: m.id, side: 'left', position: new THREE.Vector3(...pt.positions[0]), color: color.clone() });
          if (pt.positions[1]) this.allPoints.push({ id: pid, point: pt, meridianId: m.id, side: 'right', position: new THREE.Vector3(...pt.positions[1]), color: color.clone() });
        }
      }
    }

    const count = this.allPoints.length;
    const planeGeo = new THREE.PlaneGeometry(1, 1);
    const colors = new Float32Array(count * 3);
    const params = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const it = this.allPoints[i]!;
      colors[i * 3] = it.color.r;
      colors[i * 3 + 1] = it.color.g;
      colors[i * 3 + 2] = it.color.b;
      params[i * 2] = 0;
      params[i * 2 + 1] = 0.022;
    }
    planeGeo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
    planeGeo.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 2));

    const vertexShader = `
      attribute vec3 aColor;
      attribute vec2 aParams;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vBrightness;
      uniform vec2 uViewportSize;
      void main() {
        vUv = uv;
        vColor = aColor;
        vBrightness = aParams.x;
        if (vBrightness <= 0.001) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float pxPerUnit = (uViewportSize.y * projectionMatrix[1][1]) / (2.0 * max(0.1, -mv.z));
        float clampedPx = clamp(aParams.y * pxPerUnit, 5.0, 18.0);
        mv.xy += position.xy * (clampedPx / pxPerUnit);
        gl_Position = projectionMatrix * mv;
      }
    `;

    this.pointMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      uniforms: {
        uViewportSize: { value: new THREE.Vector2(900, 600) },
        uBloomScale: { value: 1.55 },
        uIsLight: { value: initialTheme === 'light' ? 1.0 : 0.0 },
      },
      vertexShader,
      fragmentShader: `
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vBrightness;
        uniform float uBloomScale;
        uniform float uIsLight;
        void main() {
          if (vBrightness <= 0.001) discard;
          float d = length(vUv - vec2(0.5));
          if (d > 0.5) discard;
          if (uIsLight > 0.5) {
            // 明底珠点：清晰实心核 + 细白外圈，保证在浅底和肤色上都利落
            float core = smoothstep(0.28, 0.16, d);
            float rim = smoothstep(0.42, 0.26, d) * (1.0 - core);
            vec3 col = mix(vec3(1.0, 0.99, 0.96), vColor, core);
            float alpha = clamp((core * 0.96 + rim * 0.72) * min(1.15, vBrightness), 0.0, 0.98);
            gl_FragColor = vec4(col, alpha);
          } else {
            float core = smoothstep(0.22, 0.0, d);
            float halo = smoothstep(0.5, 0.1, d) * 0.68;
            float intensity = (core * 1.45 + halo) * vBrightness;
            gl_FragColor = vec4(min(vec3(2.2), vColor * intensity * uBloomScale), min(1.0, (core + halo) * vBrightness * 1.2));
          }
        }
      `,
    });

    this.shadowMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.GreaterDepth,
      uniforms: {
        uViewportSize: { value: new THREE.Vector2(900, 600) },
        uScale: { value: 0.2 },
      },
      vertexShader,
      fragmentShader: `
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vBrightness;
        uniform float uScale;
        void main() {
          if (vBrightness <= 0.001) discard;
          float d = length(vUv - vec2(0.5));
          if (d > 0.5) discard;
          float a = smoothstep(0.5, 0.0, d) * uScale * min(1.0, vBrightness);
          gl_FragColor = vec4(vColor * 0.55, a);
        }
      `,
    });

    this.instancedMesh = new THREE.InstancedMesh(planeGeo, this.pointMaterial, count);
    this.instancedMesh.renderOrder = 40;
    this.shadowMesh = new THREE.InstancedMesh(planeGeo, this.shadowMaterial, count);
    this.shadowMesh.renderOrder = 41;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      dummy.position.copy(this.allPoints[i]!.position);
      dummy.updateMatrix();
      this.instancedMesh.setMatrixAt(i, dummy.matrix);
      this.shadowMesh.setMatrixAt(i, dummy.matrix);
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true;
    this.shadowMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.instancedMesh, this.shadowMesh);

    const accentHex = initialTheme === 'light' ? '#b83227' : '#e8c66a';
    this.activeMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uColor: { value: new THREE.Color(accentHex) },
        uTime: { value: 0 },
        uBoost: { value: initialTheme === 'light' ? 1.0 : 1.5 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uColor;
        uniform float uTime;
        uniform float uBoost;
        void main() {
          float d = length(vUv - vec2(0.5));
          if (d > 0.5) discard;
          float breathe = sin(uTime * 2.8) * 0.14 + 0.86;
          float core = smoothstep(0.25, 0.0, d) * 1.75;
          float halo = smoothstep(0.5, 0.12, d) * 0.72 * breathe;
          gl_FragColor = vec4(uColor * (core + halo) * uBoost, min(1.0, core + halo));
        }
      `,
    });

    this.activeCore = new THREE.Mesh(new THREE.PlaneGeometry(0.056, 0.056), this.activeMaterial);
    this.activeGroup.add(this.activeCore);

    this.rippleMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uColor: { value: new THREE.Color(accentHex) },
        uTime: { value: 0 },
        uPhaseOffset: { value: 0 },
        uBoost: { value: initialTheme === 'light' ? 1.0 : 1.85 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uColor;
        uniform float uTime;
        uniform float uPhaseOffset;
        uniform float uBoost;
        void main() {
          float d = length(vUv - vec2(0.5));
          if (d > 0.5) discard;
          float t = mod(uTime + uPhaseOffset, 2.2) / 2.2;
          float ring = smoothstep(0.04, 0.0, abs(d - t * 0.45));
          gl_FragColor = vec4(uColor * ring * uBoost, ring * (1.0 - t) * 0.85);
        }
      `,
    });

    this.ripple1 = new THREE.Mesh(new THREE.PlaneGeometry(0.125, 0.125), this.rippleMaterial);
    const rippleMat2 = this.rippleMaterial.clone();
    (rippleMat2.uniforms['uPhaseOffset'] as { value: number }).value = 1.1;
    this.ripple2 = new THREE.Mesh(new THREE.PlaneGeometry(0.125, 0.125), rippleMat2);

    this.activeGroup.add(this.ripple1, this.ripple2);
    this.activeGroup.renderOrder = 45;
    this.activeGroup.visible = false;
    this.group.add(this.activeGroup);
  }

  public setTheme(theme: SceneTheme) {
    this.theme = theme;
    const isLight = theme === 'light';
    (this.pointMaterial.uniforms['uIsLight'] as { value: number }).value = isLight ? 1.0 : 0.0;
    (this.shadowMaterial.uniforms['uScale'] as { value: number }).value = isLight ? 0.24 : 0.18;

    const accent = new THREE.Color(isLight ? '#b83227' : '#e8c66a');
    (this.activeMaterial.uniforms['uColor'] as { value: THREE.Color }).value.copy(accent);
    (this.activeMaterial.uniforms['uBoost'] as { value: number }).value = isLight ? 1.0 : 1.5;
    (this.rippleMaterial.uniforms['uColor'] as { value: THREE.Color }).value.copy(accent);
    (this.rippleMaterial.uniforms['uBoost'] as { value: number }).value = isLight ? 1.0 : 1.85;
    const mat2 = this.ripple2.material as THREE.ShaderMaterial;
    (mat2.uniforms['uColor'] as { value: THREE.Color }).value.copy(accent);
    (mat2.uniforms['uBoost'] as { value: number }).value = isLight ? 1.0 : 1.85;

    const colorAttr = this.instancedMesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    const arr = colorAttr.array as Float32Array;
    const tmp = new THREE.Color();
    for (let i = 0; i < this.allPoints.length; i++) {
      const it = this.allPoints[i]!;
      tmp.set(meridianColor(it.meridianId, theme));
      arr[i * 3] = tmp.r;
      arr[i * 3 + 1] = tmp.g;
      arr[i * 3 + 2] = tmp.b;
    }
    colorAttr.needsUpdate = true;
  }

  public setVisibleMeridians(visibleIds: readonly string[], currentId: string) {
    this.currentMeridianId = currentId;
    this.visibleMeridianSet = new Set(pointMeridians(visibleIds, currentId));
    this.refreshInstances();
  }

  public setHighlightPoints(pointIds: readonly string[]) {
    this.highlightPointSet = new Set(pointIds);
    this.refreshInstances();
  }

  public setSelectedPoint(pointId: string | null, side: Side) {
    if (!pointId) {
      this.activeGroup.visible = false;
      return;
    }
    const pt = this.data.points[pointId];
    if (!pt) {
      this.activeGroup.visible = false;
      return;
    }
    const pos = pt.positions.length === 1 ? pt.positions[0] : side === 'left' ? pt.positions[0] : pt.positions[1] ?? pt.positions[0];
    if (pos) {
      this.activeGroup.position.set(...pos);
      this.activeGroup.visible = true;
    } else {
      this.activeGroup.visible = false;
    }
  }

  public setViewportSize(width: number, height: number) {
    (this.pointMaterial.uniforms['uViewportSize'] as { value: THREE.Vector2 }).value.set(width, height);
    (this.shadowMaterial.uniforms['uViewportSize'] as { value: THREE.Vector2 }).value.set(width, height);
  }

  private refreshInstances() {
    const paramsAttr = this.instancedMesh.geometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    const arr = paramsAttr.array as Float32Array;
    for (let i = 0; i < this.allPoints.length; i++) {
      const it = this.allPoints[i]!;
      const isHi = this.highlightPointSet.has(it.id);
      const isVis = this.visibleMeridianSet.has(it.meridianId);
      const isCur = it.meridianId === this.currentMeridianId;
      let brightness = 0;
      let size = 0.022;
      if (isHi) {
        brightness = 1.25;
        size = 0.03;
      } else if (isVis) {
        brightness = isCur ? 1.0 : 0.48;
      }
      arr[i * 2] = brightness;
      arr[i * 2 + 1] = size;
    }
    paramsAttr.needsUpdate = true;
  }

  public update(timeSec: number) {
    const t = this.reducedMotion ? 0 : timeSec;
    (this.activeMaterial.uniforms['uTime'] as { value: number }).value = t;
    (this.rippleMaterial.uniforms['uTime'] as { value: number }).value = t;
    ((this.ripple2.material as THREE.ShaderMaterial).uniforms['uTime'] as { value: number }).value = t;
  }

  public dispose() {
    this.instancedMesh.geometry.dispose();
    this.pointMaterial.dispose();
    this.shadowMaterial.dispose();
    this.activeCore.geometry.dispose();
    this.activeMaterial.dispose();
    this.ripple1.geometry.dispose();
    this.ripple2.geometry.dispose();
    this.rippleMaterial.dispose();
    (this.ripple2.material as THREE.Material).dispose();
  }
}
