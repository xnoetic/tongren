import * as THREE from 'three';
import type { AtlasData, Meridian, SceneTheme } from '../types.ts';
import { BLADDER_BRANCH_COLORS, meridianColor } from '../palette.ts';

interface MeridianRecord {
  id: string;
  isCurrent: boolean;
  isVisible: boolean;
  meshes: THREE.Mesh[];
  shadowMeshes: THREE.Mesh[];
  materials: THREE.ShaderMaterial[];
  shadowMaterials: THREE.ShaderMaterial[];
  branchMeshes: Array<{ branch: 'inner' | 'outer'; mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }>;
  internalLines: THREE.Line[];
  internalDots: THREE.Points[];
  internalLineMats: THREE.LineDashedMaterial[];
  internalDotMats: THREE.ShaderMaterial[];
  branchMidpoints: Array<{ branch: 'inner' | 'outer'; position: THREE.Vector3 }>;
}

/**
 * 经脉管线系统（明暗双主题自适应升级）：
 * - 十二正经 + 奇经八脉共 20 条体表流光管线
 * - 被遮挡段透视幽影（暗底加性微光 / 明底柔和半透）
 * - 膀胱经背部内侧线 / 外侧线双色区分
 * - 十二正经体内属络虚线 + 流动亮点
 */
export class MeridiansSystem {
  public readonly group = new THREE.Group();
  private records = new Map<string, MeridianRecord>();
  private data: AtlasData;
  private reducedMotion: boolean;
  private showInternal = false;
  private theme: SceneTheme;
  private visibleIds: readonly string[] = [];
  private currentId = '';

  constructor(data: AtlasData, reducedMotion = false, initialTheme: SceneTheme = 'dark') {
    this.data = data;
    this.reducedMotion = reducedMotion;
    this.theme = initialTheme;
    this.group.name = 'MeridiansSystem';

    for (const m of this.data.meridians) {
      this.records.set(m.id, this.buildMeridian(m));
    }
    this.setTheme(initialTheme);
  }

  private buildMeridian(meridian: Meridian): MeridianRecord {
    const meshes: THREE.Mesh[] = [];
    const shadowMeshes: THREE.Mesh[] = [];
    const materials: THREE.ShaderMaterial[] = [];
    const shadowMaterials: THREE.ShaderMaterial[] = [];
    const branchMeshes: Array<{ branch: 'inner' | 'outer'; mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
    const branchMidpoints: Array<{ branch: 'inner' | 'outer'; position: THREE.Vector3 }> = [];

    const baseColor = new THREE.Color(meridianColor(meridian.id, this.theme, meridian.color));
    const shadowColor = baseColor.clone().lerp(new THREE.Color('#9ff3e6'), 0.45);

    for (const path of meridian.paths) {
      if (path.points.length < 2) continue;
      const curvePoints = path.points.map((p) => new THREE.Vector3(...p));
      const curve = new THREE.CatmullRomCurve3(curvePoints, false, 'catmullrom', 0.1);
      const tubularSegments = Math.max(16, Math.min(220, curvePoints.length * 2));
      const tubeGeo = new THREE.TubeGeometry(curve, tubularSegments, 0.0058, 7, false);
      const curveLength = curve.getLength();

      const mainMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: true,
        depthFunc: THREE.LessEqualDepth,
        uniforms: {
          uTime: { value: 0 },
          uBaseColor: { value: baseColor.clone() },
          uLength: { value: curveLength },
          uSpeed: { value: 0.25 },
          uBrightness: { value: 0.5 },
          uAlpha: { value: 0.92 },
          uBloomMultiplier: { value: 1.3 },
          uIsLight: { value: this.theme === 'light' ? 1.0 : 0.0 },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec2 vUv;
          uniform float uTime;
          uniform vec3 uBaseColor;
          uniform float uLength;
          uniform float uSpeed;
          uniform float uBrightness;
          uniform float uAlpha;
          uniform float uBloomMultiplier;
          uniform float uIsLight;
          void main() {
            float pulse = pow(fract(vUv.x * uLength / 0.36 - uTime * uSpeed), 6.0);
            if (uIsLight > 0.5) {
              vec3 col = mix(uBaseColor, vec3(1.0, 0.97, 0.9), pulse * 0.48 * uBrightness);
              gl_FragColor = vec4(col, uAlpha);
            } else {
              vec3 core = uBaseColor * (uBrightness + pulse * 1.55 * uBrightness);
              gl_FragColor = vec4(min(vec3(2.2), core * uBloomMultiplier), uAlpha);
            }
          }
        `,
      });

      const shadowMat = new THREE.ShaderMaterial({
        transparent: true,
        blending: this.theme === 'light' ? THREE.NormalBlending : THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        depthFunc: THREE.GreaterDepth,
        uniforms: {
          uShadowColor: { value: shadowColor.clone() },
          uAlpha: { value: 0.22 },
          uScale: { value: 0.18 },
        },
        vertexShader: `
          void main() {
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uShadowColor;
          uniform float uAlpha;
          uniform float uScale;
          void main() {
            gl_FragColor = vec4(uShadowColor * uScale, uAlpha);
          }
        `,
      });

      const mainMesh = new THREE.Mesh(tubeGeo, mainMat);
      mainMesh.renderOrder = 20;
      const shadowMesh = new THREE.Mesh(tubeGeo, shadowMat);
      shadowMesh.renderOrder = 21;
      mainMesh.visible = false;
      shadowMesh.visible = false;

      this.group.add(mainMesh, shadowMesh);
      meshes.push(mainMesh);
      shadowMeshes.push(shadowMesh);
      materials.push(mainMat);
      shadowMaterials.push(shadowMat);
    }

    if (meridian.branchSegments?.length) {
      for (const seg of meridian.branchSegments) {
        const path = meridian.paths[seg.pathIndex];
        if (!path) continue;
        const subPoints = path.points.slice(seg.start, seg.end + 1);
        if (subPoints.length < 2) continue;
        const curvePts = subPoints.map((p) => new THREE.Vector3(...p));
        const curve = new THREE.CatmullRomCurve3(curvePts, false, 'catmullrom', 0.1);
        const tubeGeo = new THREE.TubeGeometry(curve, Math.max(12, curvePts.length * 2), 0.007, 7, false);
        const bMat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(BLADDER_BRANCH_COLORS[this.theme][seg.branch]),
          transparent: true,
          opacity: 0.82,
          depthWrite: false,
          depthTest: true,
        });
        const bMesh = new THREE.Mesh(tubeGeo, bMat);
        bMesh.renderOrder = 22;
        bMesh.visible = false;
        this.group.add(bMesh);
        branchMeshes.push({ branch: seg.branch, mesh: bMesh, mat: bMat });
        branchMidpoints.push({ branch: seg.branch, position: curve.getPoint(0.5) });
      }
    }

    const internalLines: THREE.Line[] = [];
    const internalDots: THREE.Points[] = [];
    const internalLineMats: THREE.LineDashedMaterial[] = [];
    const internalDotMats: THREE.ShaderMaterial[] = [];

    if (meridian.internal?.branches) {
      for (const branch of meridian.internal.branches) {
        if (branch.points.length < 2) continue;
        const pts = branch.points.map((p) => new THREE.Vector3(...p));
        const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.1);
        const samples = curve.getPoints(Math.max(24, pts.length * 6));
        const geo = new THREE.BufferGeometry().setFromPoints(samples);
        const lineMat = new THREE.LineDashedMaterial({
          color: baseColor.clone().multiplyScalar(0.85),
          dashSize: 0.048,
          gapSize: 0.032,
          depthTest: false,
          depthWrite: false,
          transparent: true,
          opacity: 0.82,
        });
        const line = new THREE.Line(geo, lineMat);
        line.computeLineDistances();
        line.renderOrder = 30;
        line.visible = false;
        this.group.add(line);
        internalLines.push(line);
        internalLineMats.push(lineMat);

        const dotGeo = new THREE.BufferGeometry();
        dotGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
        const dotMat = new THREE.ShaderMaterial({
          transparent: true,
          depthTest: false,
          depthWrite: false,
          uniforms: { uColor: { value: baseColor.clone().multiplyScalar(1.35) } },
          vertexShader: `
            void main() {
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
              gl_PointSize = 9.0;
            }
          `,
          fragmentShader: `
            uniform vec3 uColor;
            void main() {
              float d = length(gl_PointCoord - vec2(0.5));
              if (d > 0.5) discard;
              gl_FragColor = vec4(uColor, smoothstep(0.5, 0.0, d));
            }
          `,
        });
        const dotPoints = new THREE.Points(dotGeo, dotMat);
        dotPoints.renderOrder = 31;
        dotPoints.visible = false;
        (dotPoints as unknown as { __curve: THREE.CatmullRomCurve3 }).__curve = curve;
        this.group.add(dotPoints);
        internalDots.push(dotPoints);
        internalDotMats.push(dotMat);
      }
    }

    return {
      id: meridian.id,
      isCurrent: false,
      isVisible: false,
      meshes,
      shadowMeshes,
      materials,
      shadowMaterials,
      branchMeshes,
      internalLines,
      internalDots,
      internalLineMats,
      internalDotMats,
      branchMidpoints,
    };
  }

  public setTheme(theme: SceneTheme) {
    this.theme = theme;
    const isLight = theme === 'light';
    const desat = new THREE.Color(isLight ? '#667572' : '#9ff3e6');
    for (const [id, rec] of this.records) {
      const m = this.data.meridians.find((x) => x.id === id);
      const col = new THREE.Color(meridianColor(id, theme, m?.color));
      const shadowCol = col.clone().lerp(desat, isLight ? 0.35 : 0.45);
      for (const mat of rec.materials) {
        (mat.uniforms['uBaseColor'] as { value: THREE.Color }).value.copy(col);
        (mat.uniforms['uIsLight'] as { value: number }).value = isLight ? 1.0 : 0.0;
      }
      for (const sm of rec.shadowMaterials) {
        sm.blending = isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
        (sm.uniforms['uShadowColor'] as { value: THREE.Color }).value.copy(shadowCol);
        (sm.uniforms['uScale'] as { value: number }).value = isLight ? 0.9 : 0.18;
        (sm.uniforms['uAlpha'] as { value: number }).value = rec.isCurrent ? (isLight ? 0.22 : 0.24) : (isLight ? 0 : 0.04);
        sm.needsUpdate = true;
      }
      for (const bm of rec.branchMeshes) {
        bm.mat.color.set(BLADDER_BRANCH_COLORS[theme][bm.branch]);
        if (!isLight) bm.mat.color.multiplyScalar(1.25);
      }
      for (const lm of rec.internalLineMats) {
        lm.color.copy(col).multiplyScalar(isLight ? 0.95 : 0.8);
      }
      for (const dm of rec.internalDotMats) {
        (dm.uniforms['uColor'] as { value: THREE.Color }).value.copy(col).multiplyScalar(isLight ? 1.0 : 1.45);
      }
    }
    // 线条浓淡随明暗不同，换主题要重算
    this.setVisibleMeridians(this.visibleIds, this.currentId);
  }

  public setVisibleMeridians(visibleIds: readonly string[], currentId: string) {
    this.visibleIds = visibleIds;
    this.currentId = currentId;
    const visSet = new Set(visibleIds);
    const visCount = visSet.size;
    const isLight = this.theme === 'light';
    for (const [id, rec] of this.records) {
      const isVis = visSet.has(id);
      const isCur = id === currentId;
      rec.isVisible = isVis;
      rec.isCurrent = isCur;
      for (const m of rec.meshes) m.visible = isVis;
      for (const sm of rec.shadowMeshes) sm.visible = isVis;

      // 多条经脉并存时压低非当前经脉，使焦点经脉一目了然；仅 1~2 条对照时保持清晰
      const emphasizeContext = visCount <= 2;
      const speed = isCur ? 0.48 : 0.18;
      const brightness = isCur ? 1.0 : (emphasizeContext ? 0.72 : 0.24);
      const alpha = isCur
        ? 0.96
        : emphasizeContext
          ? (isLight ? 0.72 : 0.78)
          : (isLight ? 0.09 : 0.26);
      const bloom = isCur ? 1.38 : (emphasizeContext ? 1.15 : 1.0);
      for (const mat of rec.materials) {
        (mat.uniforms['uSpeed'] as { value: number }).value = this.reducedMotion ? 0 : speed;
        (mat.uniforms['uBrightness'] as { value: number }).value = brightness;
        (mat.uniforms['uAlpha'] as { value: number }).value = alpha;
        (mat.uniforms['uBloomMultiplier'] as { value: number }).value = bloom;
      }
      for (const sm of rec.shadowMaterials) {
        (sm.uniforms['uAlpha'] as { value: number }).value = isCur
          ? (isLight ? 0.22 : 0.24)
          : emphasizeContext
            ? (isLight ? 0.14 : 0.16)
            : (isLight ? 0 : 0.04);
      }

      const showBranches = isVis && isCur && id === 'bl';
      for (const bm of rec.branchMeshes) bm.mesh.visible = showBranches;

      // 体内属络虚线在多经模式下仅显示当前经脉，避免十二经内线在胸腹叠成一团
      const showInt = isVis && this.showInternal && (isCur || visCount <= 2);
      for (const l of rec.internalLines) l.visible = showInt;
      for (const d of rec.internalDots) d.visible = showInt;
    }
  }

  public setInternalVisible(visible: boolean) {
    this.showInternal = visible;
    let visCount = 0;
    for (const rec of this.records.values()) if (rec.isVisible) visCount++;
    for (const rec of this.records.values()) {
      const show = rec.isVisible && visible && (rec.isCurrent || visCount <= 2);
      for (const l of rec.internalLines) l.visible = show;
      for (const d of rec.internalDots) d.visible = show;
    }
  }

  public getBranchMidpoints(): Array<{ branch: 'inner' | 'outer'; position: THREE.Vector3 }> {
    const bl = this.records.get('bl');
    if (!bl || !bl.isCurrent || !bl.isVisible) return [];
    return bl.branchMidpoints;
  }

  public update(timeSec: number) {
    const t = this.reducedMotion ? 0 : timeSec;
    for (const rec of this.records.values()) {
      if (!rec.isVisible) continue;
      for (const mat of rec.materials) {
        (mat.uniforms['uTime'] as { value: number }).value = t;
      }
      if (this.showInternal) {
        for (const dot of rec.internalDots) {
          const curve = (dot as unknown as { __curve: THREE.CatmullRomCurve3 }).__curve;
          if (!curve) continue;
          const pt = curve.getPoint((t * 0.14) % 1.0);
          const attr = dot.geometry.getAttribute('position') as THREE.BufferAttribute;
          attr.setXYZ(0, pt.x, pt.y, pt.z);
          attr.needsUpdate = true;
        }
      }
    }
  }

  public dispose() {
    for (const rec of this.records.values()) {
      for (const m of rec.meshes) m.geometry.dispose();
      for (const mat of rec.materials) mat.dispose();
      for (const sm of rec.shadowMaterials) sm.dispose();
      for (const bm of rec.branchMeshes) {
        bm.mesh.geometry.dispose();
        bm.mat.dispose();
      }
      for (const l of rec.internalLines) l.geometry.dispose();
      for (const d of rec.internalDots) d.geometry.dispose();
      for (const lm of rec.internalLineMats) lm.dispose();
      for (const dm of rec.internalDotMats) dm.dispose();
    }
  }
}
