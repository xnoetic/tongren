import * as THREE from 'three';
import type { MeridianPathKind, SceneTheme } from '../types.ts';
import { inkColor } from './ink.ts';
import { planPath, retraces, type InnerRun, type PathNode, type PathRun } from './paths.ts';
import { StrandBundle, strandColor } from './strands.ts';
import { SinewBand, Stroke, surfaceRibbon, surfaceTube } from './strokes.ts';
import type { SurfaceIndex } from './surface.ts';
import { spotsAlong, type XrayLayer } from './xray.ts';

export interface PathStyle {
  kind: MeridianPathKind;
  dashed: boolean;
  /** 粗细倍数 */
  width: number;
}

export interface PathArtContext {
  surface: SurfaceIndex;
  xray: XrayLayer;
  viewport: { value: THREE.Vector2 };
  time: { value: number };
}

/** 一段实线、一段空 */
const DASH = [0.066, 0.036] as const;

const clamp = THREE.MathUtils.clamp;

/** 经筋两头收尖、中段饱满；散布成扇的一头渐宽 */
const BAND_PROFILE = {
  sinew: (t: number) => 0.025 * (0.42 + 0.58 * Math.sin(Math.PI * t ** 0.85)),
  fan: (t: number) => 0.048 * (0.36 + 1.35 * t ** 0.78),
};

/** 图例里的一条路径。贴着皮肤走的段画成线或筋束，走体内的段画成透视窗里的虚管 */
export class PathArt {
  public readonly group = new THREE.Group();

  private readonly bands: SinewBand[] = [];
  private readonly strokes: Stroke[] = [];
  private readonly inners: Array<{ run: InnerRun; bundle: StrandBundle; window: THREE.Mesh }> = [];
  /** 从四肢的穴位走到入里处的引线，与它接着的体内段同进退 */
  private readonly leads: Array<{ stroke: Stroke; to: THREE.Group[] }> = [];
  private active = false;
  private trail: readonly THREE.Vector3[] = [];

  constructor(nodes: readonly PathNode[], style: PathStyle, private readonly context: PathArtContext) {
    const { kind, width } = style;
    const { surface, xray, time } = context;
    const band = kind === 'sinew' || kind === 'fan' ? kind : null;
    // 经别离开本经另走一路，经筋沿肌肉走，都不照搬经脉的走线；络脉与本经并行，错开一点才看得见两条
    const options = {
      rounded: band !== null,
      followLines: kind === 'meridian' || kind === 'branch' || kind === 'collateral',
      beside: kind === 'collateral' ? 0.028 : 0,
    };
    const runs = planPath(nodes, surface, options);
    const groups = new Map<PathRun, THREE.Group>();
    for (const run of runs) {
      if (run.inner) {
        const stations = run.nodes.filter((n) => n.lobes).map((n) => ({ position: n.position, rank: 'pass' as const }));
        const bundle = new StrandBundle(xray.uniforms, [run], stations, !style.dashed);
        this.inners.push({ run, bundle, window: xray.add(spotsAlong(run.curve)) });
        this.group.add(bundle.group);
        groups.set(run, bundle.group);
      } else if (band) {
        const scale = clamp(width, 0.5, 3.5);
        const geometry = surfaceRibbon(run.path, surface, (t) => BAND_PROFILE[band](t) * scale);
        const sinew = new SinewBand(geometry, run.path.lengths[run.path.lengths.length - 1]!, band === 'fan' ? 6 : 4, time);
        this.bands.push(sinew);
        this.group.add(sinew.mesh);
      } else {
        this.addStroke(surfaceTube(run.path, this.radius(style)), style);
      }
    }
    if (band) return;
    runs.filter((run) => !run.inner).forEach((run, i) => {
      if (run.nodes.length > 1) return;
      const at = runs.indexOf(run);
      this.leads.push({ stroke: this.strokes[i]!, to: [runs[at - 1], runs[at + 1]].flatMap((r) => (r && groups.get(r)) ?? []) });
    });
  }

  /** 沿经脉走的一段要盖得住底下那条经脉线 */
  private radius({ kind, width }: PathStyle): number {
    return (kind === 'collateral' ? 0.0064 : 0.0078) * clamp(width, 0.6, 2);
  }

  private addStroke(geometry: THREE.BufferGeometry, style: PathStyle) {
    const { viewport, time } = this.context;
    const stroke = new Stroke(geometry, {
      length: 1,
      radius: this.radius(style),
      viewport,
      time,
      dash: style.dashed ? DASH : undefined,
      order: 28,
    });
    this.strokes.push(stroke);
    this.group.add(stroke.group);
  }

  /** active 为本步的路径，否则是同图其余步骤的，淡淡垫在底下 */
  public setLook(hex: string, ink: SceneTheme, active: boolean) {
    this.active = active;
    const color = inkColor(hex, ink);
    for (const band of this.bands) band.setLook(color, ink, active);
    for (const stroke of this.strokes) {
      stroke.setLook(active
        ? { color, ink, alpha: 0.97, brightness: 1, bloom: 1.4, speed: 0.4, minPx: 1.35, edge: 0.62, ghost: 0.24 }
        : { color, ink, alpha: 0.32, brightness: 0.7, bloom: 1, speed: 0, minPx: 0.85, edge: 0, ghost: 0.06 });
    }
    for (const { bundle } of this.inners) bundle.setLook(strandColor(hex, ink), !active);
    this.refresh();
  }

  public setVisible(visible: boolean) {
    this.group.visible = visible;
    this.refresh();
  }

  /** trail 是已经画着的体内循行，照着它再描一遍的段略去 */
  public setTrail(trail: readonly THREE.Vector3[]) {
    this.trail = trail;
    this.refresh();
  }

  private refresh() {
    for (const { run, bundle, window } of this.inners) {
      bundle.group.visible = !retraces(run.nodes, this.trail);
      window.visible = this.group.visible && this.active && bundle.group.visible;
    }
    for (const { stroke, to } of this.leads) stroke.group.visible = to.some((group) => group.visible);
  }

  public dispose() {
    for (const part of [...this.bands, ...this.strokes]) part.dispose();
    for (const { bundle, window } of this.inners) {
      bundle.dispose();
      this.context.xray.remove(window);
    }
  }
}
