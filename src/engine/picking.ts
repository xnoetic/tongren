import * as THREE from 'three';
import type { AtlasData, Side } from '../types.ts';
import type { PointItem } from './points.ts';
import type { RouteStationCandidate } from './routes.ts';
import type { OverlayPickCandidate } from './overlays.ts';
import { pickClosestPoint, type PickCandidate } from './math.ts';

/**
 * 屏幕空间双层拾取系统：优先拾取当前路线/丹道关窍站点，其次拾取所有可见 WHO 穴位。
 */
export class PickingSystem {
  private domElement: HTMLElement;
  private data: AtlasData;
  private camera: THREE.Camera;

  private onPickPoint: (pointId: string, side: Side) => void;
  private onPickStation: (stationIndex: number) => void;
  private onPickExtra?: (extraId: string) => void;
  private onHover: (text: string | null, x: number, y: number) => void;

  private pointerDownX = 0;
  private pointerDownY = 0;
  private isPointerDown = false;
  private isTouch = false;

  private pointCandidates: PickCandidate[] = [];
  private stationCandidates: RouteStationCandidate[] = [];
  private overlayCandidates: OverlayPickCandidate[] = [];

  private readonly onDownBound: (e: PointerEvent) => void;
  private readonly onUpBound: (e: PointerEvent) => void;
  private readonly onMoveBound: (e: PointerEvent) => void;
  private readonly onLeaveBound: () => void;

  constructor(
    domElement: HTMLElement,
    data: AtlasData,
    camera: THREE.Camera,
    onPickPoint: (pointId: string, side: Side) => void,
    onPickStation: (stationIndex: number) => void,
    onHover: (text: string | null, x: number, y: number) => void,
    onPickExtra?: (extraId: string) => void,
  ) {
    this.domElement = domElement;
    this.data = data;
    this.camera = camera;
    this.onPickPoint = onPickPoint;
    this.onPickStation = onPickStation;
    this.onPickExtra = onPickExtra;
    this.onHover = onHover;

    this.onDownBound = (e) => {
      this.isPointerDown = true;
      this.isTouch = e.pointerType === 'touch';
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
    };
    this.onUpBound = (e) => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;
      const dist = Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY);
      if (dist < (this.isTouch ? 10 : 6)) {
        this.handleClick(e.clientX, e.clientY);
      }
    };
    this.onMoveBound = (e) => {
      if (e.pointerType === 'touch') return;
      this.handleHover(e.clientX, e.clientY);
    };
    this.onLeaveBound = () => {
      this.domElement.style.cursor = 'grab';
      this.onHover(null, 0, 0);
    };

    domElement.addEventListener('pointerdown', this.onDownBound);
    domElement.addEventListener('pointerup', this.onUpBound);
    domElement.addEventListener('pointermove', this.onMoveBound);
    domElement.addEventListener('pointerleave', this.onLeaveBound);
  }

  private pickStation(x: number, y: number, radius: number): RouteStationCandidate | null {
    let best: RouteStationCandidate | null = null;
    let bestD = radius * radius;
    for (const s of this.stationCandidates) {
      const d = (s.screenX - x) ** 2 + (s.screenY - y) ** 2;
      if (d <= bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  private pickOverlay(x: number, y: number, radius: number): OverlayPickCandidate | null {
    let best: OverlayPickCandidate | null = null;
    let bestD = radius * radius;
    for (const o of this.overlayCandidates) {
      if (o.isOccluded) continue;
      const d = (o.screenX - x) ** 2 + (o.screenY - y) ** 2;
      if (d <= bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  }

  private handleClick(clientX: number, clientY: number) {
    // 点完镜头会移走，指针旁的名字不再对得上
    this.onHover(null, 0, 0);
    const rect = this.domElement.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const radius = this.isTouch ? 24 : 16;

    const st = this.pickStation(x, y, radius);
    if (st) {
      this.onPickStation(st.station);
      return;
    }

    const ov = this.pickOverlay(x, y, radius);
    if (ov) {
      if (ov.kind === 'extra') this.onPickExtra?.(ov.id);
      else this.onPickPoint(ov.id, 'left');
      return;
    }

    const pt = pickClosestPoint(x, y, this.pointCandidates, radius);
    if (pt) {
      this.onPickPoint(pt.id, pt.side);
    }
  }

  private handleHover(clientX: number, clientY: number) {
    const rect = this.domElement.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    const st = this.pickStation(x, y, 16);
    if (st) {
      this.domElement.style.cursor = 'pointer';
      this.onHover(st.label, x, y);
      return;
    }

    const ov = this.pickOverlay(x, y, 15);
    if (ov) {
      this.domElement.style.cursor = 'pointer';
      this.onHover(ov.name, x, y);
      return;
    }

    const pt = pickClosestPoint(x, y, this.pointCandidates, 14);
    if (pt) {
      this.domElement.style.cursor = 'pointer';
      const info = this.data.points[pt.id];
      this.onHover(info ? info.name : pt.id, x, y);
      return;
    }

    this.domElement.style.cursor = 'grab';
    this.onHover(null, 0, 0);
  }

  public setStationCandidates(candidates: RouteStationCandidate[]) {
    this.stationCandidates = candidates;
  }

  public setOverlayCandidates(candidates: OverlayPickCandidate[]) {
    this.overlayCandidates = candidates;
  }

  public updateCandidates(
    allPoints: PointItem[],
    visibleMeridians: Set<string>,
    highlightPoints: Set<string>,
    viewportW: number,
    viewportH: number,
  ): Map<string, { id: string; side: Side; screenX: number; screenY: number; isOccluded: boolean }> {
    this.pointCandidates = [];
    const map = new Map<string, { id: string; side: Side; screenX: number; screenY: number; isOccluded: boolean }>();
    const camPos = this.camera.position;
    const tmp = new THREE.Vector3();

    for (const item of allPoints) {
      if (!visibleMeridians.has(item.meridianId) && !highlightPoints.has(item.id)) continue;
      tmp.copy(item.position).project(this.camera);
      if (tmp.z > 1.0) continue;

      const screenX = (tmp.x * 0.5 + 0.5) * viewportW;
      const screenY = (-tmp.y * 0.5 + 0.5) * viewportH;

      let isOccluded = false;
      const n = item.side === 'left' ? item.point.normals[0] : item.point.normals[1] ?? item.point.normals[0];
      if (n) {
        const dot =
          n[0] * (camPos.x - item.position.x) +
          n[1] * (camPos.y - item.position.y) +
          n[2] * (camPos.z - item.position.z);
        isOccluded = dot < -0.05;
      }

      const cand: PickCandidate = { id: item.id, side: item.side, screenX, screenY, isOccluded };
      this.pointCandidates.push(cand);
      map.set(`${item.id}_${item.side}`, cand);
    }
    return map;
  }

  public dispose() {
    this.domElement.removeEventListener('pointerdown', this.onDownBound);
    this.domElement.removeEventListener('pointerup', this.onUpBound);
    this.domElement.removeEventListener('pointermove', this.onMoveBound);
    this.domElement.removeEventListener('pointerleave', this.onLeaveBound);
  }
}
