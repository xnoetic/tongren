// 3D 引擎纯数学与几何辅助函数（迁移自 meridian-atlas/src/engine/math.ts + route-math.ts）。

import type { RouteOverlay, RouteOverlayLink, RouteOverlayMarker, Side, Vec3, ViewportInsets } from '../types.ts';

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

export function nearestMarker(markers: readonly RouteOverlayMarker[], camera: Vec3): RouteOverlayMarker | null {
  let best: RouteOverlayMarker | null = null;
  let bestDist = Infinity;
  for (const m of markers) {
    const dist = Math.hypot(m.position[0] - camera[0], m.position[1] - camera[1], m.position[2] - camera[2]);
    if (dist < bestDist) {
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

/** 名字放在落点右上；那里已经有字或按钮，就依次试右下、左上、左下，都躲不开时取压得最少的一处 */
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

  // 贴边收回来时可能盖住落点本身，也算压着
  const boxes = [...taken, { x: anchor.x - 8, y: anchor.y - 8, width: 16, height: 16 }];
  const overlap = (x: number, y: number) =>
    boxes.reduce((sum, b) => {
      const w = Math.min(x + size.width, b.x + b.width) - Math.max(x, b.x);
      const h = Math.min(y + size.height, b.y + b.height) - Math.max(y, b.y);
      return sum + Math.max(0, w) * Math.max(0, h);
    }, 0);
  return [{ x: right, y: up }, { x: right, y: down }, { x: left, y: up }, { x: left, y: down }]
    .reduce((best, spot) => (overlap(spot.x, spot.y) < overlap(best.x, best.y) ? spot : best));
}
