import type { AtlasData, SceneTheme, Side, ViewportInsets } from '../types.ts';
import type { ProjectedCalloutItem } from './overlays.ts';
import { computeCardPlacement } from './math.ts';
import { BLADDER_BRANCH_COLORS } from '../palette.ts';

export interface ScreenPointInfo {
  id: string;
  side: Side;
  screenX: number;
  screenY: number;
  isOccluded: boolean;
}

interface CalloutDomEntry {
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

  private branchLabels: HTMLDivElement[] = [];
  private hoverBadge: HTMLDivElement;
  private rulerBadge: HTMLDivElement;
  private sideHints: [HTMLDivElement, HTMLDivElement];

  private data: AtlasData;
  private theme: SceneTheme;
  private insets: ViewportInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  private currentPointId: string | null = null;
  private currentSide: Side = 'left';
  private currentMeridianId = '';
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
      this.setSelectedPoint(this.currentPointId, this.currentSide, this.currentMeridianId);
    }
  }

  public setOverview(overview: boolean) {
    this.overview = overview;
  }

  public setInsets(insets: ViewportInsets) {
    this.insets = insets;
  }

  public setSelectedPoint(pointId: string | null, side: Side, meridianId: string) {
    this.currentPointId = pointId;
    this.currentSide = side;
    this.currentMeridianId = meridianId;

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

  /** 无重叠左右分列多标注引线排布（复原古籍插图引线注字，遵循 DESIGN.md 无框素排原则） */
  public updateCallouts(items: readonly ProjectedCalloutItem[], viewportW: number, viewportH: number) {
    const safeLeft = this.insets.left + 12;
    const safeRight = Math.max(safeLeft + 120, viewportW - this.insets.right - 12);
    const safeTop = this.insets.top + 46;
    const safeBottom = Math.max(safeTop + 80, viewportH - this.insets.bottom - 18);
    const midX = (safeLeft + safeRight) * 0.5;
    const compact = safeRight - safeLeft < 340;
    const maxLabels = compact ? 9 : 16;

    // 过滤屏外与背面遮挡标注，按重要度截取上限防止挤成标签墙
    const priority = (k: ProjectedCalloutItem['kind']) =>
      k === 'knot' ? 0 : k === 'bracket' ? 1 : k === 'organ' ? 2 : k === 'primary' ? 3 : k === 'region' ? 4 : 5;

    const visible = items
      .filter((it) => {
        if (it.isOccluded) return false;
        if (it.screenX < safeLeft - 30 || it.screenX > safeRight + 30) return false;
        if (it.screenY < safeTop - 24 || it.screenY > safeBottom + 24) return false;
        return true;
      })
      .sort((a, b) => priority(a.kind) - priority(b.kind) || a.screenY - b.screenY)
      .slice(0, maxLabels);

    const NS = 'http://www.w3.org/2000/svg';
    while (this.calloutPool.length < visible.length) {
      const line = document.createElementNS(NS, 'line');
      line.setAttribute('stroke-width', '1');
      const dot = document.createElementNS(NS, 'circle');
      dot.setAttribute('r', '2.4');
      this.calloutGroup.append(line, dot);

      const label = document.createElement('button');
      label.type = 'button';
      label.className = 'dx-atlas-callout';
      const entry: CalloutDomEntry = { line, dot, label };
      label.addEventListener('click', (e) => {
        e.stopPropagation();
        if (entry.pointRef && this.onCalloutPick) this.onCalloutPick(entry.pointRef);
      });
      this.calloutLayer.append(label);
      this.calloutPool.push(entry);
    }

    const leftCol: Array<{ item: ProjectedCalloutItem; y: number; side: 'left' | 'right' }> = [];
    const rightCol: Array<{ item: ProjectedCalloutItem; y: number; side: 'left' | 'right' }> = [];
    for (const item of visible) {
      const side: 'left' | 'right' = item.screenX < midX ? 'left' : 'right';
      const entry = { item, y: Math.max(safeTop, Math.min(safeBottom, item.screenY)), side };
      if (side === 'left') leftCol.push(entry);
      else rightCol.push(entry);
    }

    const minGap = compact ? 20 : 23;
    const relax = (col: Array<{ item: ProjectedCalloutItem; y: number }>) => {
      col.sort((a, b) => a.y - b.y);
      for (let pass = 0; pass < 4; pass++) {
        for (let i = 1; i < col.length; i++) {
          const prev = col[i - 1]!;
          const cur = col[i]!;
          if (cur.y - prev.y < minGap) cur.y = prev.y + minGap;
        }
        if (col.length && col[col.length - 1]!.y > safeBottom) {
          col[col.length - 1]!.y = safeBottom;
          for (let i = col.length - 2; i >= 0; i--) {
            if (col[i + 1]!.y - col[i]!.y < minGap) col[i]!.y = col[i + 1]!.y - minGap;
          }
        }
        if (col.length && col[0]!.y < safeTop) col[0]!.y = safeTop;
      }
    };
    relax(leftCol);
    relax(rightCol);

    const accentStroke = this.theme === 'light' ? '#b83227' : '#e8c66a';
    const inkStroke = this.theme === 'light' ? '#5c6662' : '#96ada8';
    const mutedStroke = this.theme === 'light' ? '#85908b' : '#6c827e';
    const placed = [...leftCol, ...rightCol];

    placed.forEach((p, i) => {
      const dom = this.calloutPool[i]!;
      const it = p.item;
      dom.pointRef = it.pointRef;
      const nextClass = `dx-atlas-callout is-${it.kind}${it.pointRef ? ' is-clickable' : ''}`;
      if (dom.lastText !== it.text || dom.lastClass !== nextClass) {
        dom.label.textContent = it.text;
        dom.label.className = nextClass;
        dom.lastText = it.text;
        dom.lastClass = nextClass;
        dom.cachedWidth = dom.label.offsetWidth || Math.min(120, it.text.length * 13 + 8);
      }
      dom.label.style.opacity = '1';
      dom.label.style.pointerEvents = it.pointRef ? 'auto' : 'none';

      const w = dom.cachedWidth || Math.min(120, it.text.length * 13 + 8);
      const lead = compact ? 22 : 34;
      let lx: number;
      let anchorEndX: number;
      if (p.side === 'left') {
        lx = Math.max(safeLeft, Math.min(it.screenX - lead - w, midX - w - 12));
        anchorEndX = lx + w + 4;
      } else {
        lx = Math.min(safeRight - w, Math.max(it.screenX + lead, midX + 12));
        anchorEndX = lx - 4;
      }
      const ly = Math.max(safeTop, Math.min(safeBottom - 16, p.y));
      dom.label.style.transform = `translate3d(${lx}px, ${ly - 10}px, 0)`;

      const stroke = it.kind === 'knot' || it.kind === 'bracket' ? accentStroke : it.kind === 'reference' ? mutedStroke : inkStroke;
      dom.line.setAttribute('x1', String(it.screenX));
      dom.line.setAttribute('y1', String(it.screenY));
      dom.line.setAttribute('x2', String(anchorEndX));
      dom.line.setAttribute('y2', String(ly));
      dom.line.setAttribute('stroke', stroke);
      dom.line.setAttribute('stroke-opacity', it.kind === 'bracket' ? '0.45' : '0.62');
      dom.line.setAttribute('stroke-dasharray', it.kind === 'reference' ? '2 2' : '');

      dom.dot.setAttribute('cx', String(it.screenX));
      dom.dot.setAttribute('cy', String(it.screenY));
      dom.dot.setAttribute('fill', stroke);
      dom.dot.setAttribute('fill-opacity', it.kind === 'bracket' ? '0' : '0.85');
    });

    for (let i = placed.length; i < this.calloutPool.length; i++) {
      const dom = this.calloutPool[i]!;
      dom.label.style.opacity = '0';
      dom.label.style.pointerEvents = 'none';
      dom.line.setAttribute('stroke-opacity', '0');
      dom.dot.setAttribute('fill-opacity', '0');
    }
  }

  public updatePositions(
    viewportW: number,
    viewportH: number,
    pointScreenMap: Map<string, ScreenPointInfo>,
    branchPositions: Array<{ branch: 'inner' | 'outer'; screenX: number; screenY: number }>,
  ) {
    if (this.currentPointId) {
      const info = pointScreenMap.get(`${this.currentPointId}_${this.currentSide}`) || pointScreenMap.get(`${this.currentPointId}_left`);
      if (info && !info.isOccluded && !this.overview) {
        const cardW = this.card.offsetWidth || 48;
        const cardH = this.card.offsetHeight || 28;
        const layout = computeCardPlacement(info.screenX, info.screenY, cardW, cardH, viewportW, viewportH, this.insets, 40);
        this.card.style.transform = `translate3d(${layout.cardLeft}px, ${layout.cardTop}px, 0)`;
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

    if (this.currentMeridianId === 'bl' && branchPositions.length > 0) {
      while (this.branchLabels.length < branchPositions.length) {
        const b = document.createElement('div');
        b.className = 'dx-atlas-branch-badge';
        this.container.append(b);
        this.branchLabels.push(b);
      }
      const bColors = BLADDER_BRANCH_COLORS[this.theme];
      branchPositions.forEach((bp, i) => {
        const el = this.branchLabels[i]!;
        el.textContent = bp.branch === 'inner' ? '内侧线' : '外侧线';
        el.style.color = bColors[bp.branch];
        el.style.transform = `translate3d(${bp.screenX}px, ${bp.screenY}px, 0) translate(-50%, -50%)`;
        el.style.opacity = '0.9';
      });
      for (let i = branchPositions.length; i < this.branchLabels.length; i++) {
        this.branchLabels[i]!.style.opacity = '0';
      }
    } else {
      for (const el of this.branchLabels) el.style.opacity = '0';
    }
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
    leftEl.style.top = rightEl.style.top = `${mid}px`;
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
