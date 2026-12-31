import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ViewPreset, ViewportInsets } from '../types.ts';
import { CAMERA_FOV, computeFlyDuration, computeViewOffset, easeInOutCubic, interpolateCameraOffset } from './math.ts';

/**
 * 运镜系统（嵌入防滚屏劫持增强版）：
 * - 嵌入态默认关闭普通滚轮缩放，避免读者顺滑浏览长卷时被 3D 画布「吸住」；按住 Ctrl/⌘+滚轮 或点击工具条 +/- 均可缩放；
 * - 全屏态自动开启原生滚轮与双指缩放；
 * - 球面弧线飞镜、循经光点追踪、视口避让 insets、预设视角均完整保留。
 */
export class CameraSystem {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private domElement: HTMLElement;
  private onUserInteract: () => void;
  private reducedMotion: boolean;
  private scrollZoomEnabled = false;

  private isFlying = false;
  private flyStartTime = 0;
  private flyDuration = 950;
  private flyStartPos = new THREE.Vector3();
  private flyEndPos = new THREE.Vector3();
  private flyStartTarget = new THREE.Vector3();
  private flyEndTarget = new THREE.Vector3();
  private flyTargetDistance = 0;

  private trackTarget: ((out: THREE.Vector3) => number | null) | null = null;
  private trackStartOffset = new THREE.Vector3();
  private trackEndOffset = new THREE.Vector3();
  private trackEndTarget = new THREE.Vector3();

  private overview: { center: THREE.Vector3; direction: THREE.Vector3; halfWidth: number } | null = null;

  private currentInsets: ViewportInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  private targetInsets: ViewportInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  private startInsets: ViewportInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  private insetsTransitionStart = 0;
  private viewportW = 800;
  private viewportH = 560;

  private readonly onWheelBound: (e: WheelEvent) => void;

  constructor(
    domElement: HTMLElement,
    width: number,
    height: number,
    onUserInteract: () => void,
    reducedMotion = false,
  ) {
    this.domElement = domElement;
    this.onUserInteract = onUserInteract;
    this.reducedMotion = reducedMotion;
    this.viewportW = Math.max(1, width);
    this.viewportH = Math.max(1, height);

    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, this.viewportW / this.viewportH, 0.1, 500);
    this.camera.position.set(0, 0.6, 10.2);

    this.controls = new OrbitControls(this.camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.enableZoom = false; // 嵌入态默认防滚轮劫持
    this.controls.minDistance = 0.45;
    this.controls.maxDistance = 19.0;
    this.controls.minPolarAngle = 0.08;
    this.controls.maxPolarAngle = Math.PI - 0.08;
    this.controls.target.set(0, 0.1, 0);

    const cancelFly = () => {
      if (this.trackTarget) {
        this.trackTarget = null;
        this.controls.enabled = true;
        this.onUserInteract();
      }
      if (this.isFlying) {
        this.isFlying = false;
        this.controls.enabled = true;
        this.onUserInteract();
      }
    };

    this.controls.addEventListener('start', () => {
      this.overview = null;
      cancelFly();
      this.onUserInteract();
    });

    this.onWheelBound = (e: WheelEvent) => {
      if (this.scrollZoomEnabled) {
        cancelFly();
        return;
      }
      // 嵌入态下，仅按住 Ctrl / Meta（含触控板捏合）才缩放，普通滚轮直接还给页面滚动
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        cancelFly();
        this.zoomBy(e.deltaY > 0 ? 1.12 : 0.89);
      }
    };
    this.domElement.addEventListener('wheel', this.onWheelBound, { passive: false });
  }

  public setScrollZoomEnabled(enabled: boolean) {
    this.scrollZoomEnabled = enabled;
    this.controls.enableZoom = enabled;
  }

  public zoomBy(factor: number) {
    this.overview = null;
    this.isFlying = false;
    this.trackTarget = null;
    this.controls.enabled = true;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const nextLen = Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, offset.length() * factor));
    offset.setLength(nextLen);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  public resize(width: number, height: number) {
    this.viewportW = Math.max(1, width);
    this.viewportH = Math.max(1, height);
    this.camera.aspect = this.viewportW / this.viewportH;
    this.applyViewOffset(this.currentInsets);
    this.camera.updateProjectionMatrix();
    this.reframeOverview();
  }

  public setViewportInsets(insets: ViewportInsets) {
    this.startInsets = { ...this.currentInsets };
    this.targetInsets = { ...insets };
    this.insetsTransitionStart = performance.now();
    this.reframeOverview();
  }

  public showOverview(center: THREE.Vector3, direction = new THREE.Vector3(0, 0.12, 1), halfWidth = 1.2, fly = true) {
    const pos = this.framePosition(center, direction, halfWidth);
    this.flyTo(pos, center.clone(), fly);
    this.overview = { center: center.clone(), direction: direction.clone(), halfWidth };
  }

  private reframeOverview() {
    if (!this.overview || this.trackTarget) return;
    const pos = this.framePosition(this.overview.center, this.overview.direction, this.overview.halfWidth);
    if (this.isFlying) {
      this.flyEndPos.copy(pos);
    } else {
      this.camera.position.copy(pos);
      this.controls.target.copy(this.overview.center);
      this.controls.update();
    }
  }

  public get inOverview(): boolean {
    return this.overview !== null;
  }

  private applyViewOffset(insets: ViewportInsets) {
    const off = computeViewOffset(this.viewportW, this.viewportH, insets);
    this.camera.setViewOffset(off.fullWidth, off.fullHeight, off.x, off.y, off.width, off.height);
  }

  public flyTo(targetPos: THREE.Vector3, targetLookAt: THREE.Vector3, fly = true) {
    this.trackTarget = null;
    this.overview = null;

    const minPolar = 0.08;
    const maxPolar = Math.PI - 0.08;
    const offset = targetPos.clone().sub(targetLookAt);
    const radius = offset.length();
    if (radius > 1e-4) {
      let phi = Math.acos(Math.max(-1, Math.min(1, offset.y / radius)));
      const theta = Math.atan2(offset.x, offset.z);
      if (phi < minPolar || phi > maxPolar) {
        phi = Math.max(minPolar, Math.min(maxPolar, phi));
        offset.set(radius * Math.sin(phi) * Math.sin(theta), radius * Math.cos(phi), radius * Math.sin(phi) * Math.cos(theta));
        targetPos.copy(targetLookAt).add(offset);
      }
    }

    if (!fly || this.reducedMotion) {
      this.isFlying = false;
      this.controls.enabled = true;
      this.camera.position.copy(targetPos);
      this.controls.target.copy(targetLookAt);
      this.controls.update();
      return;
    }

    this.isFlying = true;
    this.controls.enabled = false;
    this.flyStartTime = performance.now();
    this.flyStartPos.copy(this.camera.position);
    this.flyStartTarget.copy(this.controls.target);
    this.flyEndPos.copy(targetPos);
    this.flyEndTarget.copy(targetLookAt);

    const d = this.flyStartTarget.distanceTo(this.flyEndTarget);
    this.flyTargetDistance = d;
    const startOff = this.flyStartPos.clone().sub(this.flyStartTarget);
    const endOff = this.flyEndPos.clone().sub(this.flyEndTarget);
    this.flyDuration = computeFlyDuration(d, startOff.angleTo(endOff));
  }

  public trackTo(target: (out: THREE.Vector3) => number | null, endPos: THREE.Vector3, endTarget: THREE.Vector3) {
    if (this.reducedMotion) {
      this.flyTo(endPos, endTarget, false);
      return;
    }
    this.overview = null;
    this.isFlying = false;
    this.trackTarget = target;
    this.controls.enabled = false;
    this.trackStartOffset.copy(this.camera.position).sub(this.controls.target);
    this.trackEndOffset.copy(endPos).sub(endTarget);
    this.trackEndTarget.copy(endTarget);
  }

  private updateTrack() {
    const follow = new THREE.Vector3();
    const progress = this.trackTarget!(follow);
    if (progress === null) {
      this.trackTarget = null;
      this.controls.enabled = true;
      return;
    }
    const settle = Math.max(0, (progress - 0.85) / 0.15);
    follow.lerp(this.trackEndTarget, settle * settle);
    this.controls.target.lerp(follow, 0.18 + 0.5 * settle);

    const startLen = this.trackStartOffset.length();
    const endLen = this.trackEndOffset.length();
    const dir = this.trackStartOffset.clone().normalize();
    const endDir = this.trackEndOffset.clone().normalize();
    const eased = easeInOutCubic(progress);
    const q = new THREE.Quaternion().setFromUnitVectors(dir, endDir);
    const qi = new THREE.Quaternion().slerp(q, eased);
    dir.applyQuaternion(qi);
    const len = (startLen + (endLen - startLen) * eased) * (1 + 0.14 * Math.sin(Math.PI * progress));
    this.camera.position.copy(this.controls.target).addScaledVector(dir, len);
    this.camera.lookAt(this.controls.target);

    if (progress >= 1) {
      this.trackTarget = null;
      this.controls.target.copy(this.trackEndTarget);
      this.camera.position.copy(this.trackEndTarget).add(this.trackEndOffset);
      this.controls.enabled = true;
      this.controls.update();
    }
  }

  public framePosition(center: THREE.Vector3, direction = new THREE.Vector3(0, 0.12, 1), halfWidth = 1.2): THREE.Vector3 {
    const insets = this.targetInsets;
    const visH = Math.max(0.35, (this.viewportH - insets.top - insets.bottom) / this.viewportH);
    const visW = Math.max(0.35, (this.viewportW - insets.left - insets.right) / this.viewportW);
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    const distance = Math.max(3.05 / Math.tan(vfov / 2) / visH, halfWidth / Math.tan(hfov / 2) / visW) * 1.04;
    return center.clone().add(direction.clone().normalize().multiplyScalar(Math.min(18.5, distance)));
  }

  public static directionForPreset(preset: ViewPreset): THREE.Vector3 {
    switch (preset) {
      case 'back': return new THREE.Vector3(0, 0.10, -1).normalize();
      case 'left': return new THREE.Vector3(1, 0.10, 0).normalize();
      case 'right': return new THREE.Vector3(-1, 0.10, 0).normalize();
      case 'top': return new THREE.Vector3(0, 0.96, 0.28).normalize();
      case 'bottom': return new THREE.Vector3(0, -0.92, 0.39).normalize();
      case 'front-left': return new THREE.Vector3(0.68, 0.12, 0.72).normalize();
      case 'front-right': return new THREE.Vector3(-0.68, 0.12, 0.72).normalize();
      case 'back-left': return new THREE.Vector3(0.68, 0.12, -0.72).normalize();
      case 'back-right': return new THREE.Vector3(-0.68, 0.12, -0.72).normalize();
      case 'reset':
      case 'front':
      default:
        return new THREE.Vector3(0, 0.12, 1).normalize();
    }
  }

  public setViewPreset(preset: ViewPreset, modelCenter = new THREE.Vector3(0, 0.05, 0), fly = true) {
    const dir = CameraSystem.directionForPreset(preset);
    const isSide = preset === 'left' || preset === 'right';
    this.showOverview(modelCenter.clone(), dir, isSide ? 0.62 : 1.2, fly);
  }

  /** 局部自动框景：把一组 3D 目标点按给定视角方向居中并放大到约占可用画布的 65%，兼顾宽屏右侧文字避让与手机窄屏 */
  public frameTargets(targets: readonly THREE.Vector3[], preset: ViewPreset = 'front', pad = 1.48, fly = true) {
    if (!targets.length) {
      this.setViewPreset(preset, new THREE.Vector3(0, 0.05, 0), fly);
      return;
    }
    const box = new THREE.Box3();
    for (const p of targets) box.expandByPoint(p);
    const center = new THREE.Vector3();
    box.getCenter(center);

    const dir = CameraSystem.directionForPreset(preset);
    const worldUp = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(worldUp, dir).normalize();
    const up = new THREE.Vector3().crossVectors(dir, right).normalize();

    let maxRx = 0.16;
    let maxRy = 0.18;
    let maxDepth = 0.10;
    for (const p of targets) {
      const d = p.clone().sub(center);
      maxRx = Math.max(maxRx, Math.abs(d.dot(right)) + 0.11);
      maxRy = Math.max(maxRy, Math.abs(d.dot(up)) + 0.11);
      maxDepth = Math.max(maxDepth, Math.abs(d.dot(dir)));
    }

    const insets = this.targetInsets;
    const visH = Math.max(0.38, (this.viewportH - insets.top - insets.bottom) / this.viewportH);
    const visW = Math.max(0.38, (this.viewportW - insets.left - insets.right) / this.viewportW);
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);

    const distH = (maxRy * pad) / Math.tan(vfov / 2) / visH;
    const distW = (maxRx * pad) / Math.tan(hfov / 2) / visW;
    const distance = Math.max(0.68, Math.min(14.5, Math.max(distH, distW) + maxDepth * 0.85));
    const camPos = center.clone().addScaledVector(dir, distance);
    this.flyTo(camPos, center, fly);
  }

  public update() {
    const now = performance.now();
    if (this.insetsTransitionStart > 0) {
      const t = Math.min(1, (now - this.insetsTransitionStart) / 280);
      const e = easeInOutCubic(t);
      this.currentInsets.top = this.startInsets.top + (this.targetInsets.top - this.startInsets.top) * e;
      this.currentInsets.right = this.startInsets.right + (this.targetInsets.right - this.startInsets.right) * e;
      this.currentInsets.bottom = this.startInsets.bottom + (this.targetInsets.bottom - this.startInsets.bottom) * e;
      this.currentInsets.left = this.startInsets.left + (this.targetInsets.left - this.startInsets.left) * e;
      this.applyViewOffset(this.currentInsets);
      if (t >= 1) this.insetsTransitionStart = 0;
    }

    if (this.trackTarget) {
      this.updateTrack();
    } else if (this.isFlying) {
      const p = Math.min(1, (now - this.flyStartTime) / this.flyDuration);
      const t = easeInOutCubic(p);
      this.controls.target.lerpVectors(this.flyStartTarget, this.flyEndTarget, t);
      const startOff: [number, number, number] = [
        this.flyStartPos.x - this.flyStartTarget.x,
        this.flyStartPos.y - this.flyStartTarget.y,
        this.flyStartPos.z - this.flyStartTarget.z,
      ];
      const endOff: [number, number, number] = [
        this.flyEndPos.x - this.flyEndTarget.x,
        this.flyEndPos.y - this.flyEndTarget.y,
        this.flyEndPos.z - this.flyEndTarget.z,
      ];
      const interp = interpolateCameraOffset(startOff, endOff, this.flyTargetDistance, t);
      const vec = new THREE.Vector3(interp[0], interp[1], interp[2]);
      const r = vec.length();
      if (r > 1e-4) {
        let phi = Math.acos(Math.max(-1, Math.min(1, vec.y / r)));
        const theta = Math.atan2(vec.x, vec.z);
        phi = Math.max(0.08, Math.min(Math.PI - 0.08, phi));
        vec.set(r * Math.sin(phi) * Math.sin(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.cos(theta));
      }
      this.camera.position.copy(this.controls.target).add(vec);
      this.camera.lookAt(this.controls.target);
      if (p >= 1) {
        this.isFlying = false;
        this.controls.enabled = true;
      }
    } else {
      this.controls.update();
    }
  }

  public dispose() {
    this.domElement.removeEventListener('wheel', this.onWheelBound);
    this.controls.dispose();
  }
}
