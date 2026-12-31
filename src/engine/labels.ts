import type { AtlasData, SceneTheme, Side, ViewportInsets } from '../types.ts';
import type { ProjectedCalloutItem } from './overlays.ts';
import { computeCardPlacement, freeSpot, overlapArea, spreadLabels, type LabelSlot, type ScreenBox } from './math.ts';
import { BLADDER_BRANCH_COLORS } from '../palette.ts';

export interface ScreenPointInfo {
  id: string;
  side: Side;
  screenX: number;
  screenY: number;
  isOccluded: boolean;
}

/** 人形在画面上的中轴与左右边界 */
export interface Silhouette {
  axis: number;
  left: number;
  right: number;
}

interface Placed extends LabelSlot {
  item: ProjectedCalloutItem;
}

/** 画面窄、字又长，放不到落点旁边：字横在落点上，要挪到它上方或下方 */
const covers = ({ item, x, width }: Placed) => item.screenX > x && item.screenX < x + width;

interface CalloutDomEntry {
  /** 引线底下衬的一道纸色，压在肤色或铜面上也看得清 */
  casing: SVGLineElement;
  line: SVGLineElement;
  dot: SVGCircleElement;
  label: HTMLButtonElement;
  pointRef?: string;
  lastText?: string;
  lastClass?: string;
  cachedWidth?: number;
}

/**
 * 穴位、多标注引线、量尺与方位 DOM 叠加层（无 innerHTML，全 DOM API 构造，适配灯下明暗双主题）。
 */
export class LabelsSystem {
  public readonly container: HTMLDivElement;
  private svg: SVGSVGElement;
  private calloutGroup: SVGGElement;
  private leaderLine: SVGLineElement;
  private leaderDot: SVGCircleElement;
  private card: HTMLDivElement;
  private cardName: HTMLSpanElement;

  private calloutLayer: HTMLDivElement;
  private calloutPool: CalloutDomEntry[] = [];
  private onCalloutPick?: (pointRef: string) => void;
  /** 标注上一帧排在哪边：转动人偶时尽量留在原处，不来回跳 */
  private calloutSides = new Map<string, 'left' | 'right'>();
  private calloutBoxes: ScreenBox[] = [];
  private cardBox: ScreenBox | null = null;
  private branchBoxes: ScreenBox[] = [];

  private branchLabels: HTMLDivElement[] = [];
  private hoverBadge: HTMLDivElement;
  private rulerBadge: HTMLDivElement;
  private sideHints: [HTMLDivElement, HTMLDivElement];

  private data: AtlasData;
  private theme: SceneTheme;
  private insets: ViewportInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  private currentPointId: string | null = null;
  private currentSide: Side = 'left';
  private overview = false;

  constructor(
    parent: HTMLElement,
    data: AtlasData,
    initialTheme: SceneTheme = 'dark',
    onCalloutPick?: (pointRef: string) => void,
  ) {
    this.data = data;
    this.theme = initialTheme;
    this.onCalloutPick = onCalloutPick;

    this.container = document.createElement('div');
    this.container.className = 'dx-atlas-labels';
    this.container.setAttribute('aria-hidden', 'true');
    parent.append(this.container);

    const NS = 'http://www.w3.org/2000/svg';
    this.svg = document.createElementNS(NS, 'svg');
    this.svg.setAttribute('class', 'dx-atlas-leader-svg');
    this.calloutGroup = document.createElementNS(NS, 'g');
    this.svg.append(this.calloutGroup);

    this.leaderLine = document.createElementNS(NS, 'line');
    this.leaderLine.setAttribute('stroke-width', '1');
    this.leaderLine.setAttribute('stroke-opacity', '0');
    this.leaderDot = document.createElementNS(NS, 'circle');
    this.leaderDot.setAttribute('r', '3');
    this.leaderDot.setAttribute('fill-opacity', '0');
    this.svg.append(this.leaderLine, this.leaderDot);
    this.container.append(this.svg);

    this.calloutLayer = document.createElement('div');
    this.calloutLayer.className = 'dx-atlas-callouts';
    this.container.append(this.calloutLayer);

    this.card = document.createElement('div');
    this.card.className = 'dx-atlas-point-card hidden';
    this.cardName = document.createElement('span');
    this.card.append(this.cardName);
    this.container.append(this.card);

    this.hoverBadge = document.createElement('div');
    this.hoverBadge.className = 'dx-atlas-hover-badge';
    this.hoverBadge.style.display = 'none';
    this.rulerBadge = document.createElement('div');
    this.rulerBadge.className = 'dx-atlas-ruler-badge';

    const leftHint = document.createElement('div');
    const rightHint = document.createElement('div');
    leftHint.className = rightHint.className = 'dx-atlas-side-hint';
    this.sideHints = [leftHint, rightHint];

    this.container.append(this.rulerBadge, leftHint, rightHint, this.hoverBadge);
    this.setTheme(initialTheme);
  }

  public setTheme(theme: SceneTheme) {
    this.theme = theme;
    const stroke = theme === 'light' ? '#b83227' : '#e8c66a';
    this.leaderLine.setAttribute('stroke', stroke);
    this.leaderDot.setAttribute('fill', stroke);
    if (this.currentPointId) {
      this.setSelectedPoint(this.currentPointId, this.currentSide);
    }
  }

  public setOverview(overview: boolean) {
    this.overview = overview;
  }

  public setInsets(insets: ViewportInsets) {
    this.insets = insets;
  }

  public setSelectedPoint(pointId: string | null, side: Side) {
    this.currentPointId = pointId;
    this.currentSide = side;

    if (!pointId || !this.data.points[pointId]) {
      this.card.classList.add('hidden');
      this.leaderLine.setAttribute('stroke-opacity', '0');
      this.leaderDot.setAttribute('fill-opacity', '0');
      return;
    }

    this.cardName.textContent = this.data.points[pointId]!.name;
    this.card.classList.remove('hidden');
  }

  public setHoverPoint(text: string | null, x = 0, y = 0) {
    if (!text) {
      this.hoverBadge.style.display = 'none';
      return;
    }
    this.hoverBadge.textContent = text;
    this.hoverBadge.style.left = `${x}px`;
    this.hoverBadge.style.top = `${y}px`;
    this.hoverBadge.style.display = 'block';
  }

  /**
   * 落点多在中线附近时，按左右半边分会全挤到一列。
   * 先放离中轴远的，各自留在本侧；其余的哪边空就去哪边，两边一样时放右边。
   * 对上一帧的偏向只够防止来回跳，不足以把转身途中落错的一侧留到最后。
   */
  private assignSides(items: readonly ProjectedCalloutItem[], axis: number, minGap: number) {
    const taken = { left: [] as number[], right: [] as number[] };
    const next = new Map<string, 'left' | 'right'>();
    const offset = (it: ProjectedCalloutItem) => it.screenX - axis;
    for (const it of [...items].sort((a, b) => Math.abs(offset(b)) - Math.abs(offset(a)))) {
      const cost = (side: 'left' | 'right') => {
        const across = Math.max(0, side === 'left' ? offset(it) : -offset(it));
        const crowd = taken[side].reduce((sum, y) => sum + Math.max(0, minGap - Math.abs(it.screenY - y)), 0);
        return across * 0.7 + crowd + (side === 'left' ? 1.1 : 0) - (this.calloutSides.get(it.id) === side ? 1 : 0);
      };
      const side = cost('left') < cost('right') ? 'left' : 'right';
      taken[side].push(it.screenY);
      next.set(it.id, side);
    }
    this.calloutSides = next;
  }

  /**
   * 引线标注：左右各成一列，上下不重叠（复原古籍插图引线注字，遵循 DESIGN.md 无框素排原则）。
   * silhouette 给出时优先排到人形外面，画面推近到放不下时退回落点旁边的短引线。
   */
  public updateCallouts(items: readonly ProjectedCalloutItem[], silhouette: Silhouette | null, viewportW: number, viewportH: number) {
    const safeLeft = this.insets.left + 12;
    const safeRight = Math.max(safeLeft + 120, viewportW - this.insets.right - 12);
    const safeTop = this.insets.top + 46;
    const safeBottom = Math.max(safeTop + 80, viewportH - this.insets.bottom - 18);
    const midX = (safeLeft + safeRight) * 0.5;
    const compact = safeRight - safeLeft < 340;
    const maxLabels = compact ? 9 : 16;

    // 过滤屏外与背面遮挡标注，按重要度截取上限防止挤成标签墙
    const priority = ({ kind: k, rank }: ProjectedCalloutItem) =>
      k === 'knot' ? 0 : k === 'bracket' ? 1 : k === 'organ' ? 2 : k === 'primary' ? 3 : k === 'region' ? 4 : k === 'station' ? (rank === 'pass' ? 6 : 5) : 7;

    const visible = items
      .filter((it) => {
        if (it.isOccluded) return false;
        if (it.screenX < safeLeft - 30 || it.screenX > safeRight + 30) return false;
        if (it.screenY < safeTop - 24 || it.screenY > safeBottom + 24) return false;
        return true;
      })
      .sort((a, b) => priority(a) - priority(b) || a.screenY - b.screenY)
      .slice(0, maxLabels);

    const NS = 'http://www.w3.org/2000/svg';
    while (this.calloutPool.length < visible.length) {
      const casing = document.createElementNS(NS, 'line');
      casing.setAttribute('stroke-width', '3');
      const line = document.createElementNS(NS, 'line');
      line.setAttribute('stroke-width', '1');
      const dot = document.createElementNS(NS, 'circle');
      dot.setAttribute('r', '2.4');
      this.calloutGroup.append(casing, line, dot);

      const label = document.createElement('button');
      label.type = 'button';
      label.className = 'dx-atlas-callout';
      const entry: CalloutDomEntry = { casing, line, dot, label };
      label.addEventListener('click', (e) => {
        e.stopPropagation();
        if (entry.pointRef && this.onCalloutPick) this.onCalloutPick(entry.pointRef);
      });
      this.calloutLayer.append(label);
      this.calloutPool.push(entry);
    }

    const minGap = compact ? 20 : 23;
    this.assignSides(visible.filter((it) => it.kind !== 'bracket'), silhouette?.axis ?? midX, minGap);

    // 先写字量宽，再定位置：同一列要一起决定放不放得到人形外面
    const columnWidth = { left: 0, right: 0 };
    const placed = visible.map((it, i): Placed => {
      const dom = this.calloutPool[i]!;
      const side = this.calloutSides.get(it.id) ?? (it.level || it.screenX < midX ? 'left' : 'right');
      dom.pointRef = it.pointRef;
      const nextClass = `dx-atlas-callout is-${it.kind}${it.rank ? ` is-${it.rank}` : ''}${it.pointRef ? ' is-clickable' : ''}`;
      if (dom.lastText !== it.text || dom.lastClass !== nextClass) {
        dom.label.textContent = it.text;
        dom.label.className = nextClass;
        dom.lastText = it.text;
        dom.lastClass = nextClass;
        dom.cachedWidth = 0;
      }
      dom.cachedWidth ||= dom.label.offsetWidth;
      const width = dom.cachedWidth || Math.min(120, it.text.length * 13 + 8);
      if (it.kind !== 'bracket') columnWidth[side] = Math.max(columnWidth[side], width);
      return { item: it, side, width, x: 0, y: it.screenY };
    });

    const margin = compact ? 8 : 18;
    const lead = compact ? 22 : 34;
    const roomFor = {
      left: silhouette !== null && silhouette.left - margin - columnWidth.left >= safeLeft,
      right: silhouette !== null && silhouette.right + margin + columnWidth.right <= safeRight,
    };
    const lowest = safeBottom - 16;
    for (const p of placed) {
      const { screenX, screenY, level, kind } = p.item;
      const outside = silhouette && kind !== 'bracket' && roomFor[p.side];
      if (level) p.x = Math.max(safeLeft, Math.min(safeRight - p.width, screenX - p.width / 2));
      else if (p.side === 'left') p.x = outside ? silhouette.left - margin - p.width : Math.max(safeLeft, Math.min(screenX - lead - p.width, midX - p.width - 12));
      else p.x = outside ? silhouette.right + margin : Math.min(safeRight - p.width, Math.max(screenX + lead, midX + 12));

      if (level) p.y -= 13;
      else if (covers(p)) p.y += screenY - 20 < safeTop ? 20 : -20;
      p.y = Math.max(safeTop, Math.min(lowest, p.y));
    }
    spreadLabels(placed.filter((p) => !p.item.level), minGap, safeTop, lowest);

    const accentStroke = this.theme === 'light' ? '#b83227' : '#e8c66a';
    const inkStroke = this.theme === 'light' ? '#5c6662' : '#96ada8';
    const mutedStroke = this.theme === 'light' ? '#6f7a75' : '#8ea39f';
    const paper = this.theme === 'light' ? '#fdfcf9' : '#0c1416';

    this.calloutBoxes = placed.map(({ x, y, width }) => ({ x, y: y - 10, width, height: 20 }));
    placed.forEach((p, i) => {
      const dom = this.calloutPool[i]!;
      const { item: it, x: lx, y: ly } = p;
      dom.label.style.opacity = '1';
      dom.label.style.pointerEvents = it.pointRef ? 'auto' : 'none';
      dom.label.style.transform = `translate3d(${lx}px, ${ly - 10}px, 0)`;

      const above = it.level || covers(p);
      const anchorEndX = above ? it.screenX : p.side === 'left' ? lx + p.width + 4 : lx - 4;
      const anchorEndY = above ? ly + Math.sign(it.screenY - ly) * 10 : ly;

      const stroke = it.kind === 'knot' || it.kind === 'bracket' ? accentStroke : it.kind === 'reference' ? mutedStroke : inkStroke;
      const reach = Math.hypot(anchorEndX - it.screenX, anchorEndY - it.screenY) || 1;
      const inset = it.marked ? Math.min(9 / reach, 0.8) : 0;
      const x1 = String(it.screenX + (anchorEndX - it.screenX) * inset);
      const y1 = String(it.screenY + (anchorEndY - it.screenY) * inset);
      for (const line of [dom.casing, dom.line]) {
        line.setAttribute('x1', x1);
        line.setAttribute('y1', y1);
        line.setAttribute('x2', String(anchorEndX));
        line.setAttribute('y2', String(anchorEndY));
      }
      dom.casing.setAttribute('stroke', paper);
      dom.casing.setAttribute('stroke-opacity', it.level || it.kind === 'reference' ? '0' : '0.4');
      dom.line.setAttribute('stroke', stroke);
      dom.line.setAttribute('stroke-opacity', it.level ? '0' : it.kind === 'bracket' ? '0.6' : '0.8');
      dom.line.setAttribute('stroke-dasharray', it.kind === 'reference' ? '2 2' : '');

      dom.dot.setAttribute('cx', String(it.screenX));
      dom.dot.setAttribute('cy', String(it.screenY));
      dom.dot.setAttribute('fill', stroke);
      dom.dot.setAttribute('fill-opacity', it.kind === 'bracket' || it.marked ? '0' : '0.85');
    });

    for (let i = placed.length; i < this.calloutPool.length; i++) {
      const dom = this.calloutPool[i]!;
      dom.label.style.opacity = '0';
      dom.label.style.pointerEvents = 'none';
      dom.casing.setAttribute('stroke-opacity', '0');
      dom.line.setAttribute('stroke-opacity', '0');
      dom.dot.setAttribute('fill-opacity', '0');
    }
  }

  /** 画面上已经写了字的地方 */
  public get taken(): readonly ScreenBox[] {
    return [...this.calloutBoxes, ...this.branchBoxes, ...(this.cardBox ? [this.cardBox] : [])];
  }

  public updatePositions(
    viewportW: number,
    viewportH: number,
    pointScreenMap: Map<string, ScreenPointInfo>,
  ) {
    this.cardBox = null;
    if (this.currentPointId) {
      const info = pointScreenMap.get(`${this.currentPointId}_${this.currentSide}`) || pointScreenMap.get(`${this.currentPointId}_left`);
      if (info && !info.isOccluded && !this.overview) {
        const cardW = this.card.offsetWidth || 48;
        const cardH = this.card.offsetHeight || 28;
        const layout = computeCardPlacement(info.screenX, info.screenY, cardW, cardH, viewportW, viewportH, this.insets, 40);
        this.card.style.transform = `translate3d(${layout.cardLeft}px, ${layout.cardTop}px, 0)`;
        this.cardBox = { x: layout.cardLeft, y: layout.cardTop, width: cardW, height: cardH };
        this.card.style.opacity = '1';

        let cx = layout.cardLeft;
        let cy = layout.cardTop + cardH;
        if (layout.placement === 'top-left') { cx = layout.cardLeft + cardW; cy = layout.cardTop + cardH; }
        else if (layout.placement === 'bottom-right') { cx = layout.cardLeft; cy = layout.cardTop; }
        else if (layout.placement === 'bottom-left') { cx = layout.cardLeft + cardW; cy = layout.cardTop; }

        this.leaderLine.setAttribute('x1', String(info.screenX));
        this.leaderLine.setAttribute('y1', String(info.screenY));
        this.leaderLine.setAttribute('x2', String(cx));
        this.leaderLine.setAttribute('y2', String(cy));
        this.leaderLine.setAttribute('stroke-opacity', '0.65');
        this.leaderDot.setAttribute('cx', String(info.screenX));
        this.leaderDot.setAttribute('cy', String(info.screenY));
        this.leaderDot.setAttribute('fill-opacity', '0.88');
      } else {
        this.card.style.opacity = '0';
        this.leaderLine.setAttribute('stroke-opacity', '0');
        this.leaderDot.setAttribute('fill-opacity', '0');
      }
    } else {
      this.card.style.opacity = '0';
      this.leaderLine.setAttribute('stroke-opacity', '0');
      this.leaderDot.setAttribute('fill-opacity', '0');
    }
  }

  /** 膀胱经两条侧线的名字写在线上：让开已经写了的字，能不压穴位就不压；没有空处就不写 */
  public updateBranches(
    branches: ReadonlyArray<{ branch: 'inner' | 'outer'; spots: readonly { x: number; y: number }[] }>,
    viewportW: number,
    viewportH: number,
    pointScreenMap: Map<string, ScreenPointInfo>,
  ) {
    this.branchBoxes = [];
    while (this.branchLabels.length < branches.length) {
      const el = document.createElement('div');
      el.className = 'dx-atlas-branch-badge';
      this.container.append(el);
      this.branchLabels.push(el);
    }
    const viewport = { width: viewportW, height: viewportH };
    const marks = !branches.length ? [] : [...pointScreenMap.values()]
      .filter((p) => !p.isOccluded)
      .map((p) => ({ x: p.screenX - 8, y: p.screenY - 8, width: 16, height: 16 }));
    this.branchLabels.forEach((el, i) => {
      const item = branches[i];
      let box: ScreenBox | null = null;
      if (item) {
        const text = item.branch === 'inner' ? '内侧线' : '外侧线';
        if (el.textContent !== text) el.textContent = text;
        el.style.setProperty('--branch', BLADDER_BRANCH_COLORS[this.theme][item.branch]);
        const size = { width: el.offsetWidth || 40, height: el.offsetHeight || 18 };
        const find = (taken: readonly ScreenBox[]) => freeSpot(item.spots, size, viewport, this.insets, taken);
        box = find([...this.taken, ...marks]) ?? find(this.taken);
      }
      if (box) {
        this.branchBoxes.push(box);
        el.style.transform = `translate3d(${box.x}px, ${box.y}px, 0)`;
      }
      el.style.opacity = box ? '1' : '0';
    });
  }

  public updateRuler(
    ruler: { cun: number; surface: 'front' | 'back'; mid: { x: number; y: number } | null } | null,
  ) {
    if (!ruler || !ruler.mid) {
      this.rulerBadge.style.opacity = '0';
      return;
    }
    this.rulerBadge.textContent = `距${ruler.surface === 'front' ? '前' : '后'}正中 ${ruler.cun} 寸`;
    this.rulerBadge.style.transform = `translate3d(${ruler.mid.x}px, ${ruler.mid.y - 16}px, 0) translate(-50%, -100%)`;
    this.rulerBadge.style.opacity = '1';
  }

  public updateSideHints(facing: 'front' | 'back' | null, viewportW: number, viewportH: number) {
    const [leftEl, rightEl] = this.sideHints;
    if (!facing || viewportW < 300) {
      leftEl.style.opacity = rightEl.style.opacity = '0';
      return;
    }
    const left = this.insets.left + 12;
    const right = viewportW - this.insets.right - 12;
    const mid = (this.insets.top + (viewportH - this.insets.bottom)) / 2;
    // 正中那一行被引线注字占了，就两边一起上下挪开
    const clear = (dy: number) => [left, right - 13].every((x) =>
      this.taken.every((b) => overlapArea({ x, y: mid + dy - 9, width: 13, height: 18 }, b) === 0));
    leftEl.style.top = rightEl.style.top = `${mid + ([0, 26, -26, 52, -52, 78, -78].find(clear) ?? 0)}px`;
    leftEl.textContent = facing === 'front' ? '右' : '左';
    rightEl.textContent = facing === 'front' ? '左' : '右';
    leftEl.style.transform = `translate3d(${left}px, -50%, 0)`;
    rightEl.style.transform = `translate3d(${right}px, -50%, 0) translateX(-100%)`;
    leftEl.style.opacity = rightEl.style.opacity = '0.85';
  }

  public dispose() {
    this.container.remove();
  }
}
