import * as THREE from 'three';
import type { AtlasData, Meridian, SceneTheme } from '../types.ts';
import { BLADDER_BRANCH_COLORS, meridianColor } from '../palette.ts';
import { inkColor } from './ink.ts';
import { Stroke, type StrokeLook } from './strokes.ts';

interface MeridianRecord {
  id: string;
  color: string;
  isCurrent: boolean;
  isVisible: boolean;
  strokes: Stroke[];
  branchMeshes: Array<{ branch: 'inner' | 'outer'; mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }>;
  branchMidpoints: Array<{ branch: 'inner' | 'outer'; position: THREE.Vector3 }>;
}

const RADIUS = 0.0058;

/**
 * 体表经脉线：
 * - 十二正经 + 奇经八脉共 20 条，光点沿循行方向流动
 * - 亮色线外包一圈深色描边，压在肤色或铜面高光上也有边界
 * - 被身体挡住的一段画成淡影
 * - 膀胱经背部内侧线 / 外侧线双色区分
 * 体内循行见 internal.ts
 */
export class MeridiansSystem {
  public readonly group = new THREE.Group();
  private records = new Map<string, MeridianRecord>();
  private data: AtlasData;
  private reducedMotion: boolean;
  private ink: SceneTheme;
  private visibleIds: readonly string[] = [];
  private currentId = '';
  private readonly viewport = { value: new THREE.Vector2(900, 600) };
  private readonly time = { value: 0 };

  constructor(data: AtlasData, reducedMotion = false, initialInk: SceneTheme = 'dark') {
    this.data = data;
    this.reducedMotion = reducedMotion;
    this.ink = initialInk;
    this.group.name = 'MeridiansSystem';

    for (const m of this.data.meridians) {
      this.records.set(m.id, this.buildMeridian(m));
    }
    this.setInk(initialInk);
  }

  public setViewportSize(width: number, height: number) {
    this.viewport.value.set(width, height);
  }

  private buildMeridian(meridian: Meridian): MeridianRecord {
    const strokes: Stroke[] = [];
    const branchMeshes: MeridianRecord['branchMeshes'] = [];
    const branchMidpoints: MeridianRecord['branchMidpoints'] = [];

    for (const path of meridian.paths) {
      if (path.points.length < 2) continue;
      const curvePoints = path.points.map((p) => new THREE.Vector3(...p));
      const curve = new THREE.CatmullRomCurve3(curvePoints, false, 'catmullrom', 0.1);
      const tubularSegments = Math.max(16, Math.min(220, curvePoints.length * 2));
      const stroke = new Stroke(new THREE.TubeGeometry(curve, tubularSegments, RADIUS, 7, false), {
        length: curve.getLength(),
        radius: RADIUS,
        viewport: this.viewport,
        time: this.time,
        order: 20,
      });
      stroke.group.visible = false;
      this.group.add(stroke.group);
      strokes.push(stroke);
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
          transparent: true,
          opacity: 0.82,
          depthWrite: false,
          depthTest: true,
          toneMapped: false,
        });
        const bMesh = new THREE.Mesh(tubeGeo, bMat);
        bMesh.renderOrder = 22;
        bMesh.visible = false;
        this.group.add(bMesh);
        branchMeshes.push({ branch: seg.branch, mesh: bMesh, mat: bMat });
        branchMidpoints.push({ branch: seg.branch, position: curve.getPoint(0.5) });
      }
    }

    return { id: meridian.id, color: meridian.color, isCurrent: false, isVisible: false, strokes, branchMeshes, branchMidpoints };
  }

  public setInk(ink: SceneTheme) {
    this.ink = ink;
    for (const rec of this.records.values()) {
      for (const bm of rec.branchMeshes) {
        bm.mat.color.copy(inkColor(BLADDER_BRANCH_COLORS[ink][bm.branch], ink));
        if (ink === 'dark') bm.mat.color.multiplyScalar(1.25);
      }
    }
    this.setVisibleMeridians(this.visibleIds, this.currentId);
  }

  public setVisibleMeridians(visibleIds: readonly string[], currentId: string) {
    this.visibleIds = visibleIds;
    this.currentId = currentId;
    const visSet = new Set(visibleIds);
    const isLight = this.ink === 'light';
    // 多条经脉并存时压低非当前经脉，使焦点经脉一目了然；仅 1~2 条对照时保持清晰
    const emphasizeContext = visSet.size <= 2;
    for (const [id, rec] of this.records) {
      const isVis = visSet.has(id);
      const isCur = id === currentId;
      rec.isVisible = isVis;
      rec.isCurrent = isCur;
      const look: StrokeLook = {
        color: inkColor(meridianColor(id, this.ink, rec.color), this.ink),
        ink: this.ink,
        speed: isCur ? 0.48 : 0.18,
        brightness: isCur ? 1.0 : emphasizeContext ? 0.72 : 0.24,
        alpha: isCur ? 0.96 : emphasizeContext ? (isLight ? 0.72 : 0.78) : isLight ? 0.09 : 0.26,
        bloom: isCur ? 1.38 : emphasizeContext ? 1.15 : 1.0,
        edge: isCur ? 0.62 : emphasizeContext ? 0.46 : 0,
        minPx: isCur ? 1.15 : emphasizeContext ? 0.95 : 0.7,
        ghost: isCur ? (isLight ? 0.22 : 0.24) : emphasizeContext ? (isLight ? 0.14 : 0.16) : isLight ? 0 : 0.04,
      };
      for (const stroke of rec.strokes) {
        stroke.setLook(look);
        stroke.group.visible = isVis;
      }
      for (const bm of rec.branchMeshes) bm.mesh.visible = isVis && isCur && id === 'bl';
    }
  }

  public getBranchMidpoints(): Array<{ branch: 'inner' | 'outer'; position: THREE.Vector3 }> {
    const bl = this.records.get('bl');
    if (!bl || !bl.isCurrent || !bl.isVisible) return [];
    return bl.branchMidpoints;
  }

  public update(timeSec: number) {
    this.time.value = this.reducedMotion ? 0 : timeSec;
  }

  public dispose() {
    for (const rec of this.records.values()) {
      for (const stroke of rec.strokes) stroke.dispose();
      for (const bm of rec.branchMeshes) {
        bm.mesh.geometry.dispose();
        bm.mat.dispose();
      }
    }
  }
}
