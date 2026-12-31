// 3D 引擎纯数学与几何辅助函数（迁移自 meridian-atlas/src/engine/math.ts + route-math.ts）。

import type { RouteOverlay, RouteOverlayLink, RouteOverlayMarker, Side, Vec3, ViewportInsets } from '../types.ts';

/** 镜头的竖直视角（度） */
export const CAMERA_FOV = 34;

export interface OffsetResult {
  fullWidth: number;
  fullHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function computeViewOffset(width: number, height: number, insets: ViewportInsets): OffsetResult {
  const dx = (insets.left - insets.right) / 2;
  const dy = (insets.top - insets.bottom) / 2;
  return {
    fullWidth: width,
    fullHeight: height,
    x: dx === 0 ? 0 : -dx,
    y: dy === 0 ? 0 : -dy,
    width,
    height,
  };
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function computeFlyDuration(targetDistance: number, angleRad: number): number {
  const ms = 680 + 480 * targetDistance + 280 * angleRad;
  return Math.max(680, Math.min(1650, ms));
}

export function interpolateCameraOffset(
  startOffset: Vec3,
  endOffset: Vec3,
  targetDistance: number,
  t: number,
): Vec3 {
  const lenStart = Math.hypot(startOffset[0], startOffset[1], startOffset[2]);
  const lenEnd = Math.hypot(endOffset[0], endOffset[1], endOffset[2]);

  const uStart: Vec3 = lenStart > 1e-6 ? [startOffset[0] / lenStart, startOffset[1] / lenStart, startOffset[2] / lenStart] : [0, 0, 1];
  const uEnd: Vec3 = lenEnd > 1e-6 ? [endOffset[0] / lenEnd, endOffset[1] / lenEnd, endOffset[2] / lenEnd] : [0, 0, 1];

  const dot = Math.max(-1, Math.min(1, uStart[0] * uEnd[0] + uStart[1] * uEnd[1] + uStart[2] * uEnd[2]));
  const theta = Math.acos(dot);

  let uInterp: Vec3;
  if (Math.abs(theta) < 1e-5) {
    uInterp = uStart;
  } else {
    const sinTheta = Math.sin(theta);
    const w1 = Math.sin((1 - t) * theta) / sinTheta;
    const w2 = Math.sin(t * theta) / sinTheta;
    uInterp = [
      w1 * uStart[0] + w2 * uEnd[0],
      w1 * uStart[1] + w2 * uEnd[1],
      w1 * uStart[2] + w2 * uEnd[2],
    ];
  }

  let dist = lenStart + (lenEnd - lenStart) * t;
  if (targetDistance > 0.8) {
    dist += Math.min(1.5, targetDistance * 0.45) * Math.sin(Math.PI * t);
  }
  return [uInterp[0] * dist, uInterp[1] * dist, uInterp[2] * dist];
}

export interface PickCandidate {
  id: string;
  side: Side;
  screenX: number;
  screenY: number;
  isOccluded: boolean;
}

export function pickClosestPoint(
  clickX: number,
  clickY: number,
  candidates: readonly PickCandidate[],
  threshold: number,
): { id: string; side: Side } | null {
  let bestVisible: { cand: PickCandidate; distSq: number } | null = null;
  let bestOccluded: { cand: PickCandidate; distSq: number } | null = null;
  const threshSq = threshold * threshold;

  for (const c of candidates) {
    const dSq = (c.screenX - clickX) ** 2 + (c.screenY - clickY) ** 2;
    if (dSq <= threshSq) {
      if (!c.isOccluded) {
        if (!bestVisible || dSq < bestVisible.distSq) bestVisible = { cand: c, distSq: dSq };
      } else {
        if (!bestOccluded || dSq < bestOccluded.distSq) bestOccluded = { cand: c, distSq: dSq };
      }
    }
  }
  const selected = bestVisible ?? bestOccluded;
  return selected ? { id: selected.cand.id, side: selected.cand.side } : null;
}

export type CardPlacement = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';

export interface CardLayoutResult {
  placement: CardPlacement;
  cardLeft: number;
  cardTop: number;
}

export function computeCardPlacement(
  pointScreenX: number,
  pointScreenY: number,
  cardWidth: number,
  cardHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  insets: ViewportInsets,
  minDistance = 42,
): CardLayoutResult {
  const safeLeft = insets.left + 8;
  const safeRight = viewportWidth - insets.right - 8;
  const safeTop = insets.top + 8;
  const safeBottom = viewportHeight - insets.bottom - 8;

  const candidates: Array<{ placement: CardPlacement; left: number; top: number }> = [
    { placement: 'top-right', left: pointScreenX + minDistance, top: pointScreenY - minDistance - cardHeight },
    { placement: 'top-left', left: pointScreenX - minDistance - cardWidth, top: pointScreenY - minDistance - cardHeight },
    { placement: 'bottom-right', left: pointScreenX + minDistance, top: pointScreenY + minDistance },
    { placement: 'bottom-left', left: pointScreenX - minDistance - cardWidth, top: pointScreenY + minDistance },
  ];

  for (const cand of candidates) {
    if (
      cand.left >= safeLeft &&
      cand.left + cardWidth <= safeRight &&
      cand.top >= safeTop &&
      cand.top + cardHeight <= safeBottom
    ) {
      return { placement: cand.placement, cardLeft: cand.left, cardTop: cand.top };
    }
  }

  const fb = candidates[0]!;
  return {
    placement: fb.placement,
    cardLeft: Math.max(safeLeft, Math.min(safeRight - cardWidth, fb.left)),
    cardTop: Math.max(safeTop, Math.min(safeBottom - cardHeight, fb.top)),
  };
}

export function traceDurationMs(lengths: readonly number[]): number {
  const longest = lengths.length > 0 ? Math.max(...lengths) : 0;
  return Math.min(2400, Math.max(1100, 800 + 1150 * longest));
}

export function linksBetween(overlay: RouteOverlay, from: number, to: number): RouteOverlayLink[] {
  return overlay.links.filter((link) => link.from === from && link.to === to);
}

/** 离镜头最近的一处；正面看左右两处几乎一样远，取排在前面的（当前这一侧），名字才不会挂到对侧去 */
export function nearestMarker(markers: readonly RouteOverlayMarker[], camera: Vec3): RouteOverlayMarker | null {
  let best: RouteOverlayMarker | null = null;
  let bestDist = Infinity;
  for (const m of markers) {
    const dist = Math.hypot(m.position[0] - camera[0], m.position[1] - camera[1], m.position[2] - camera[2]);
    if (dist < bestDist - 0.05) {
      bestDist = dist;
      best = m;
    }
  }
  return best;
}

/** 体表上的标记是不是朝着镜头；刚转过轮廓边（约 20° 以内）的还看得见，也算 */
export function facesCamera({ position, normal }: RouteOverlayMarker, camera: Vec3): boolean {
  const toCamera = position.map((p, i) => camera[i]! - p);
  const facing = toCamera.reduce((sum, d, i) => sum + d * normal[i]!, 0);
  return facing > -0.35 * Math.hypot(...toCamera) * Math.hypot(...normal);
}

export interface ScreenBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function overlapArea(a: ScreenBox, b: ScreenBox): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, w) * Math.max(0, h);
}

/** 「下丹田（气海真室）」拆成名字和注，上下两行写：写成一长条时，窄画面里要往回收，会压住落点和经过的线 */
export function splitName(label: string): { name: string; note: string } {
  const [, name = label, note = ''] = /^(.+?)\s*[（(](.+)[）)]$/.exec(label) ?? [];
  return { name, note };
}

/** 名字放在落点右上；那里已经有字或按钮，或者靠边写不下，就依次试右下、左上、左下，都躲不开时取压得最少的一处 */
export function placeLabel(
  anchor: { x: number; y: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  insets: ViewportInsets,
  taken: readonly ScreenBox[] = [],
): { x: number; y: number } {
  const minX = insets.left + 8;
  const maxX = Math.max(minX, viewport.width - insets.right - 8 - size.width);
  const minY = insets.top + 8;
  const maxY = Math.max(minY, viewport.height - insets.bottom - 8 - size.height);
  const right = Math.max(minX, Math.min(anchor.x + 14, maxX));
  const left = Math.max(minX, Math.min(anchor.x - 14 - size.width, maxX));
  const up = Math.max(minY, Math.min(anchor.y - 14 - size.height, maxY));
  const down = Math.max(minY, Math.min(anchor.y + 14, maxY));

  // 贴边收回来时可能盖住落点本身，也算压着；左右收回来的那一截会盖住落点上下的线，同样算
  const boxes = [...taken, { x: anchor.x - 8, y: anchor.y - 8, width: 16, height: 16 }];
  const cost = ({ x, y }: { x: number; y: number }) => boxes.reduce(
    (sum, b) => sum + overlapArea({ x, y, ...size }, b),
    Math.min(Math.abs(x - anchor.x - 14), Math.abs(x + size.width + 14 - anchor.x)) * size.height,
  );
  return [{ x: right, y: up }, { x: right, y: down }, { x: left, y: up }, { x: left, y: down }]
    .reduce((best, spot) => (cost(spot) < cost(best) ? spot : best));
}

export interface LabelSlot {
  side: 'left' | 'right';
  x: number;
  width: number;
  /** 字的中线高度 */
  y: number;
}

/**
 * 把标注上下错开到不相压，直接改写 slots 的 y。
 * 同侧的排成一列；窄画面里两侧的长标注左右碰得上时也要让。落点差不多高时左边的在上，转动人偶时不来回换位。
 */
export function spreadLabels(slots: readonly LabelSlot[], minGap: number, top: number, bottom: number) {
  const rank = (s: LabelSlot) => s.y - (s.side === 'left' ? 6 : 0);
  const order = [...slots].sort((a, b) => rank(a) - rank(b));
  const meets = (a: LabelSlot, b: LabelSlot) => a.side === b.side || (a.x < b.x + b.width + 4 && b.x < a.x + a.width + 4);
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < order.length; i++) {
      const cur = order[i]!;
      cur.y = Math.max(cur.y, top);
      for (let j = 0; j < i; j++) if (meets(order[j]!, cur)) cur.y = Math.max(cur.y, order[j]!.y + minGap);
    }
    for (let i = order.length - 1; i >= 0; i--) {
      const cur = order[i]!;
      cur.y = Math.min(cur.y, bottom);
      for (let j = i + 1; j < order.length; j++) if (meets(cur, order[j]!)) cur.y = Math.min(cur.y, order[j]!.y - minGap);
    }
  }
}

/** 名字写在线上：spots 按先后挑，取第一处不压着别的、也不出画面的；一处都没有就不写 */
export function freeSpot(
  spots: readonly { x: number; y: number }[],
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  insets: ViewportInsets,
  taken: readonly ScreenBox[],
): ScreenBox | null {
  for (const spot of spots) {
    const box = { x: spot.x - size.width / 2, y: spot.y - size.height / 2, ...size };
    const inside = box.x >= insets.left + 8 && box.x + box.width <= viewport.width - insets.right - 8
      && box.y >= insets.top + 8 && box.y + box.height <= viewport.height - insets.bottom - 8;
    if (inside && taken.every((b) => overlapArea(box, b) === 0)) return box;
  }
  return null;
}
