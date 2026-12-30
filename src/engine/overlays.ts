import * as THREE from 'three';
import type {
  AtlasData,
  MeridianBracketSpec,
  MeridianCalloutKind,
  MeridianCalloutSpec,
  MeridianMode,
  MeridianPathKind,
  MeridianPathSpec,
  SceneTheme,
  Side,
  SidePreference,
  TcmAtlasData,
} from '../types.ts';
import { nodeCentroid, resolveTcmNode, type ResolvedNode } from '../tcm.ts';
import { meridianColor } from '../palette.ts';
import { GlyphBatch, type Glyph, type GlyphShape } from './glyphs.ts';
import { PathArt } from './path-art.ts';
import type { PathNode } from './paths.ts';
import { RulerLines, arcRuler, straightRuler, type RulerSegment } from './rulers.ts';
import type { SurfaceIndex } from './surface.ts';
import type { XrayLayer } from './xray.ts';

export interface ProjectedCalloutItem {
  id: string;
  text: string;
  kind: MeridianCalloutKind | 'bracket' | 'station';
  position: THREE.Vector3;
  screenX: number;
  screenY: number;
  isOccluded: boolean;
  internal: boolean;
  /** 落点上已经画了标记，引线从标记外面起笔，不再叠圆点 */
  marked?: boolean;
  /** 若绑定可点击穴位（WHO 或 EX-*）则允许点选聚焦 */
  pointRef?: string;
  /** 体内站点：所属脏腑、所络脏腑、路过部位 */
  rank?: 'own' | 'linked' | 'pass';
  /** 标尺在画面上接近水平：寸数写在尺的正上方 */
  level?: boolean;
}

export interface OverlayPickCandidate {
  id: string;
  name: string;
  kind: 'who' | 'extra';
  screenX: number;
  screenY: number;
  isOccluded: boolean;
}

export interface OverlayRenderInput {
  mode: MeridianMode;
  side: Side;
  sidePref: SidePreference | null;
  primaryMeridianId: string;
  activePaths: readonly MeridianPathSpec[];
  contextPaths: readonly MeridianPathSpec[];
  callouts: readonly MeridianCalloutSpec[];
  brackets: readonly MeridianBracketSpec[];
  organs: readonly string[];
  /** 当前步骤的经外奇穴 ID（EX-*） */
  extraPoints: readonly string[];
  /** 参照穴位（WHO 或 EX-*，渲染为 △ 标记） */
  referencePoints: readonly string[];
  /** 自动为当前步骤的 WHO 穴位生成引线标签 */
  autoPointLabels: readonly string[];
}

/** 引擎已经画着的体内循行，图例里重复的线与名称据此略去 */
export interface DrawnInternal {
  trail: readonly THREE.Vector3[];
  names: readonly string[];
}

type CalloutAnchor = Omit<ProjectedCalloutItem, 'screenX' | 'screenY' | 'isOccluded' | 'level'> & {
  normal: THREE.Vector3;
  /** 标尺的走向 */
  along?: THREE.Vector3;
};

interface PickAnchor {
  id: string;
  name: string;
  kind: 'who' | 'extra';
  position: THREE.Vector3;
  normal: THREE.Vector3;
  internal: boolean;
}

const PATH_COLORS: Partial<Record<MeridianPathKind, Record<SceneTheme, string>>> = {
  sinew: { light: '#a93a24', dark: '#ef8d60' },
  fan: { light: '#a93a24', dark: '#ef8d60' },
  'divergent-yin': { light: '#236e6c', dark: '#6be3d4' },
  'divergent-yang': { light: '#b84222', dark: '#f2c15a' },
  collateral: { light: '#7a4d8f', dark: '#d2a2f5' },
};

/** 图例指定的颜色可能是给深底配的，画在浅底上先压暗 */
function customColor(hex: string, ink: SceneTheme): string {
  if (ink === 'dark') return hex;
  const color = new THREE.Color(hex);
  const { h, s, l } = color.getHSL({ h: 0, s: 0, l: 0 });
  return `#${color.setHSL(h, THREE.MathUtils.clamp(s, 0.42, 0.85), Math.min(0.44, l)).getHexString()}`;
}

/** 背对镜头多少算看不见 */
function facesAway(position: THREE.Vector3, normal: THREE.Vector3, camera: THREE.Camera, limit: number): boolean {
  const toCamera = camera.position.clone().sub(position).normalize();
  return normal.dot(toCamera) < limit;
}

/**
 * 图例在人偶上加的东西：
 * - 路径（经筋、经别、支脉、络脉），画法见 path-art.ts；
 * - 参照穴 △、经外奇穴 ◇、经筋结聚双环与部位圆点；
 * - 骨度与分寸标尺；
 * - 引线标注、点选与局部取景用的锚点。
 * 脏腑由 organs.ts 画，这里只报出用到了哪些。
 */
export class OverlaysSystem {
  public readonly group = new THREE.Group();

  private tcm: TcmAtlasData | null = null;
  private surface: SurfaceIndex | null = null;
  private input: OverlayRenderInput | null = null;
  private drawn: DrawnInternal = { trail: [], names: [] };

  /** 画过的路径留着，来回换步不重算 */
  private readonly arts = new Map<string, PathArt>();
  /** 其余步骤的淡线排着队，每帧补一条，开图时不卡 */
  private pending: Array<() => void> = [];
  private readonly lines = new Map<string, THREE.Vector3[]>();

  private readonly glyphs: GlyphBatch;
  private readonly rulers: RulerLines;
  private calloutAnchors: CalloutAnchor[] = [];
  private pickAnchors: PickAnchor[] = [];
  private framePoints: THREE.Vector3[] = [];
  private organs: string[] = [];

  private readonly viewport = { value: new THREE.Vector2(900, 600) };
  private readonly time = { value: 0 };
  private readonly scratch = new THREE.Vector3();

  constructor(
    private readonly data: AtlasData,
    private readonly xray: XrayLayer,
    private readonly reducedMotion: boolean,
    /** 页面明暗：标尺画在人偶外面，跟着页面走 */
    private theme: SceneTheme,
    /** 压在人偶身上的线与标记用哪套颜色 */
    private ink: SceneTheme,
  ) {
    this.group.name = 'OverlaysSystem';
    this.glyphs = new GlyphBatch(this.viewport, this.time);
    this.rulers = new RulerLines(this.viewport);
    this.group.add(this.glyphs.mesh, this.rulers.group);
  }

  /** 人体载入后才量得出皮肤在哪，之前收到的图例等它到了再画 */
  public setSurface(surface: SurfaceIndex) {
    this.surface = surface;
    this.redraw();
  }

  public setTcmData(tcm: TcmAtlasData | null) {
    this.tcm = tcm;
    this.dropArts();
    this.redraw();
  }

  public setInk(ink: SceneTheme, theme: SceneTheme) {
    if (ink === this.ink && theme === this.theme) return;
    this.theme = theme;
    this.ink = ink;
    this.redraw();
  }

  public setDrawn(drawn: DrawnInternal) {
    this.drawn = drawn;
    for (const art of this.arts.values()) art.setTrail(drawn.trail);
  }

  public setViewportSize(width: number, height: number) {
    this.viewport.value.set(width, height);
  }

  public clear() {
    this.input = null;
    this.pending = [];
    for (const art of this.arts.values()) art.setVisible(false);
    this.glyphs.set([], this.ink);
    this.rulers.set([], this.theme);
    this.calloutAnchors = [];
    this.pickAnchors = [];
    this.framePoints = [];
    this.organs = [];
  }

  private redraw() {
    if (this.input) this.apply(this.input);
  }

  public apply(input: OverlayRenderInput) {
    this.clear();
    this.input = input;

    const stations = new Set(input.activePaths.flatMap((p) => p.nodes).filter((ref) => ref.startsWith('ORG:')));
    this.organs = [...new Set([...input.organs, ...[...stations].map((ref) => ref.slice(4))])].filter((key) => this.tcm?.organs[key]);
    for (const key of this.organs) this.framePoints.push(new THREE.Vector3(...this.tcm!.organs[key]!.position));

    this.applyPaths(input);
    const glyphs: Glyph[] = [];
    this.applyMarkers(input, glyphs);
    this.applyRulers(input);
    this.applyCallouts(input, glyphs, stations);
    this.glyphs.set(glyphs, this.ink);
  }

  private resolve(ref: string, input: OverlayRenderInput): ResolvedNode | null {
    return resolveTcmNode(this.data, this.tcm, ref, input.side, input.sidePref);
  }

  // ---- 路径 ----

  private applyPaths(input: OverlayRenderInput) {
    const wanted = new Map<string, { spec: MeridianPathSpec; active: boolean }>();
    const collect = (specs: readonly MeridianPathSpec[], active: boolean) => {
      for (const spec of specs) {
        const key = JSON.stringify([spec.nodes, spec.kind, spec.dashed, spec.width, input.mode, input.side, input.sidePref]);
        if (!wanted.has(key)) wanted.set(key, { spec, active });
      }
    };
    collect(input.activePaths, true);
    collect(input.contextPaths, false);

    for (const [key, { spec, active }] of wanted) {
      const nodes = this.pathNodes(spec, input);
      // 只有一个节点的路径用来取景，不拉线
      if (active || nodes.length === 1) this.framePoints.push(...nodes.map((n) => n.position));
      if (nodes.length < 2) continue;
      const show = () => this.showPath(key, spec, nodes, input, active);
      if (active || this.arts.has(key)) show();
      else this.pending.push(show);
    }
  }

  private showPath(key: string, spec: MeridianPathSpec, nodes: readonly PathNode[], input: OverlayRenderInput, active: boolean) {
    if (!this.surface) return;
    const kind = spec.kind ?? (input.mode === 'sinew' ? 'sinew' : 'branch');
    let art = this.arts.get(key);
    if (!art) {
      const dashed = spec.dashed ?? (kind === 'divergent-yin' || kind === 'collateral');
      art = new PathArt(nodes, { kind, dashed, width: spec.width ?? 1 }, {
        surface: this.surface,
        xray: this.xray,
        viewport: this.viewport,
        time: this.time,
      });
      art.setTrail(this.drawn.trail);
      this.arts.set(key, art);
      this.group.add(art.group);
    }
    const hex = spec.color ? customColor(spec.color, this.ink) : PATH_COLORS[kind]?.[this.ink] ?? meridianColor(this.meridianOf(nodes, input), this.ink);
    art.setLook(hex, this.ink, active);
    art.setVisible(true);
  }

  /** 支脉取本经的颜色；各节点同属一经时就是那一经 */
  private meridianOf(nodes: readonly PathNode[], input: OverlayRenderInput): string {
    const ids = new Set(nodes.map((n) => this.data.points[n.id]?.meridianId));
    const [only] = ids;
    return ids.size === 1 && only ? only : input.primaryMeridianId;
  }

  private pathNodes(spec: MeridianPathSpec, input: OverlayRenderInput): PathNode[] {
    const out: PathNode[] = [];
    for (const ref of spec.nodes) {
      const node = this.resolve(ref, input);
      if (!node) continue;
      const centre = nodeCentroid(node);
      const position = new THREE.Vector3(...centre.position);
      if (out.length && out[out.length - 1]!.position.distanceToSquared(position) < 1e-6) continue;
      out.push({
        id: node.id,
        position,
        normal: new THREE.Vector3(...centre.normal).normalize(),
        internal: node.internal,
        lobes: node.kind === 'organ' ? this.tcm?.organs[node.id.slice(4)]?.lobes : undefined,
        line: node.kind === 'who' ? this.lineThrough(node) : undefined,
      });
    }
    return out;
  }

  /** 经穴所在的那条经脉线。同一条线总是返回同一个数组，据此认出两穴同线 */
  private lineThrough(node: ResolvedNode): PathNode['line'] {
    const point = this.data.points[node.id];
    const anchor = point?.anchors[point.positions.indexOf(node.positions[0]!)];
    const path = anchor && this.data.meridians.find((m) => m.id === point.meridianId)?.paths[anchor.pathIndex];
    if (!path) return undefined;
    const key = `${point.meridianId}:${anchor.pathIndex}`;
    let points = this.lines.get(key);
    if (!points) this.lines.set(key, (points = path.points.map((p) => new THREE.Vector3(...p))));
    return { points, vertex: anchor.vertex };
  }

  private dropArts() {
    this.pending = [];
    for (const art of this.arts.values()) {
      this.group.remove(art.group);
      art.dispose();
    }
    this.arts.clear();
  }

  // ---- 标记、标尺与标注 ----

  private addGlyphs(glyphs: Glyph[], node: ResolvedNode, shape: GlyphShape) {
    node.positions.forEach((p, i) => {
      const position = new THREE.Vector3(...p);
      const normal = new THREE.Vector3(...(node.normals[i] ?? [0, 0, 1])).normalize();
      glyphs.push({ shape, position, normal, internal: node.internal });
      this.framePoints.push(position);
      if (node.kind === 'who' || node.kind === 'extra') {
        this.pickAnchors.push({ id: node.id, name: node.name, kind: node.kind, position, normal, internal: node.internal });
      }
    });
  }

  private addCallout(node: ResolvedNode, callout: Pick<CalloutAnchor, 'id' | 'text' | 'kind' | 'marked'>) {
    const centre = nodeCentroid(node);
    this.calloutAnchors.push({
      ...callout,
      position: new THREE.Vector3(...centre.position),
      normal: new THREE.Vector3(...centre.normal).normalize(),
      internal: node.internal || callout.kind === 'organ',
      pointRef: node.kind === 'who' || node.kind === 'extra' ? node.id : undefined,
    });
  }

  /** 经外奇穴（多点组穴逐点画）与他经参照穴 */
  private applyMarkers(input: OverlayRenderInput, glyphs: Glyph[]) {
    for (const id of input.extraPoints) {
      const node = this.resolve(id, input);
      if (node) this.addGlyphs(glyphs, node, 'diamond');
    }
    for (const id of input.referencePoints) {
      const node = this.resolve(id, input);
      if (!node) continue;
      this.addGlyphs(glyphs, node, 'triangle');
      if (input.callouts.some((c) => c.at === id)) continue;
      this.addCallout(node, { id: `ref:${id}`, text: `△ ${node.name}`, kind: 'reference', marked: true });
    }
  }

  private applyRulers(input: OverlayRenderInput) {
    const { surface } = this;
    if (!surface) return;
    const segments: RulerSegment[] = [];
    input.brackets.forEach((spec, i) => {
      const from = this.resolve(spec.from, input);
      const to = this.resolve(spec.to, input);
      if (!from || !to) return;
      const [a, b] = [nodeCentroid(from), nodeCentroid(to)];
      const ends = {
        a: new THREE.Vector3(...a.position),
        b: new THREE.Vector3(...b.position),
        normalA: new THREE.Vector3(...a.normal).normalize(),
        normalB: new THREE.Vector3(...b.normal).normalize(),
      };
      if (ends.a.distanceTo(ends.b) < 1e-4) return;
      const ruler = spec.style === 'arc' ? arcRuler(ends, surface, spec.offset) : straightRuler(ends, spec.offset);
      segments.push(...ruler.segments);
      this.framePoints.push(...ruler.extent);
      this.calloutAnchors.push({
        id: `br:${i}:${spec.label}`,
        text: spec.label,
        kind: 'bracket',
        position: ruler.middle,
        normal: new THREE.Vector3(0, 0, 1),
        internal: true,
        along: ends.b.clone().sub(ends.a),
      });
    });
    this.rulers.set(segments, this.theme);
  }

  /** 图例写明的标注，以及局部分图里自动给本步各穴标的名字 */
  private applyCallouts(input: OverlayRenderInput, glyphs: Glyph[], stations: ReadonlySet<string>) {
    input.callouts.forEach((callout, i) => {
      const node = this.resolve(callout.at, input);
      if (!node) return;
      const kind = callout.kind ?? (node.kind === 'organ' ? 'organ' : 'primary');
      const centre = nodeCentroid(node);
      const position = new THREE.Vector3(...centre.position);
      if (kind === 'knot' || kind === 'region') {
        glyphs.push({ shape: kind === 'knot' ? 'knot' : 'dot', position, normal: new THREE.Vector3(...centre.normal).normalize(), internal: node.internal });
      }
      this.framePoints.push(position);
      // 路径经过的脏腑、穴位、结聚与部位都各有标记，只有单独列出的脏腑与骨度标志没有
      const marked = stations.has(callout.at) || kind === 'knot' || kind === 'region' || node.kind === 'who' || node.kind === 'extra';
      this.addCallout(node, { id: `c:${i}:${callout.at}`, text: callout.text, kind, marked });
    });

    const named = new Set(input.callouts.map((c) => c.at));
    for (const id of input.autoPointLabels) {
      const node = named.has(id) ? null : this.resolve(id, input);
      if (!node) continue;
      this.framePoints.push(new THREE.Vector3(...nodeCentroid(node).position));
      this.addCallout(node, { id: `pt:${id}`, text: node.name, kind: 'primary', marked: true });
    }
  }

  // ---- 供引擎取用 ----

  public getFramePoints(): THREE.Vector3[] {
    return this.framePoints;
  }

  /** 本步要露出来的脏腑 */
  public get organKeys(): readonly string[] {
    return this.organs;
  }

  private toScreen(position: THREE.Vector3, camera: THREE.Camera, width: number, height: number) {
    const v = this.scratch.copy(position).project(camera);
    return v.z > 1 ? null : { screenX: (v.x * 0.5 + 0.5) * width, screenY: (-v.y * 0.5 + 0.5) * height };
  }

  public projectCallouts(camera: THREE.Camera, width: number, height: number): ProjectedCalloutItem[] {
    const out: ProjectedCalloutItem[] = [];
    const across = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    for (const { normal, along, ...anchor } of this.calloutAnchors) {
      // 体内循行已经标了「属肺」，旁边不再写一遍「肺」
      if (anchor.kind === 'organ' && this.drawn.names.some((name) => name.includes(anchor.text))) continue;
      const screen = this.toScreen(anchor.position, camera, width, height);
      if (!screen) continue;
      out.push({
        ...anchor,
        ...screen,
        isOccluded: !anchor.internal && facesAway(anchor.position, normal, camera, -0.22),
        level: along && Math.abs(along.dot(across)) > Math.abs(along.dot(up)),
      });
    }
    return out;
  }

  public projectPickCandidates(camera: THREE.Camera, width: number, height: number): OverlayPickCandidate[] {
    const out: OverlayPickCandidate[] = [];
    for (const { id, name, kind, position, normal, internal } of this.pickAnchors) {
      const screen = this.toScreen(position, camera, width, height);
      if (screen) out.push({ id, name, kind, ...screen, isOccluded: !internal && facesAway(position, normal, camera, -0.02) });
    }
    return out;
  }

  public update(timeSec: number) {
    this.time.value = this.reducedMotion ? 0 : timeSec;
    this.pending.shift()?.();
  }

  public dispose() {
    this.dropArts();
    this.glyphs.dispose();
    this.rulers.dispose();
  }
}
