import * as THREE from 'three';
import type { AtlasData, CutaneousZoneId, SceneTheme } from '../types.ts';
import { loadSharedBodyGeometry } from './body.ts';
import { INK_OUTPUT } from './ink.ts';
import { ZONE_MERIDIANS, zoneFieldSteps, type ZoneField } from './zones.ts';

const COUNT = ZONE_MERIDIANS.length;

/** 与 ZONE_MERIDIANS 同序：花青、土黄、松绿、黛青、朱砂、紫檀 */
const COLORS: Record<SceneTheme, readonly string[]> = {
  light: ['#1f63a8', '#c07f1e', '#22805a', '#55708c', '#ae383d', '#8f3068'],
  dark: ['#4d9ce8', '#e3ab45', '#46bd8c', '#93aecb', '#de5c60', '#c75d9b'],
};

/**
 * 六经皮部：把人体网格沿法向微微抬起，按「离哪条经最近」着色，一眼看清体表怎样分归六经。
 * 花纹照原书图例：太阳点纹、阳明留白、少阳斜纹、太阴粗横纹、少阴断横纹、厥阴三角纹。
 * 当前步骤讲的那一部着色重、描边清楚，其余五部只留淡色作参照。
 */
export class CutaneousSystem {
  public readonly group = new THREE.Group();

  private readonly uniforms = {
    uIsLight: { value: 0 },
    uColors: { value: Array.from({ length: COUNT }, () => new THREE.Color()) },
    /** 各部着重的程度，换步时渐变 */
    uActive: { value: new Array<number>(COUNT).fill(0) },
    uFocus: { value: 0 },
    uLevel: { value: 0 },
  };
  private readonly material: THREE.ShaderMaterial;
  private readonly active = new Set<CutaneousZoneId>();
  private enabled = false;
  private disposed = false;
  private started = false;
  private geometry: THREE.BufferGeometry | null = null;
  private job: Generator<void, ZoneField> | null = null;
  private lastTime = -1;

  constructor(
    private readonly modelUrl: string,
    private readonly atlas: AtlasData,
    private readonly reducedMotion: boolean,
    initialInk: SceneTheme,
  ) {
    this.group.name = 'CutaneousSystem';
    this.group.visible = false;
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      toneMapped: false,
      uniforms: this.uniforms,
      vertexShader: `
        attribute vec4 color;
        attribute vec4 aZoneA;
        attribute vec4 aZoneB;
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        varying vec4 vZoneA;
        varying vec2 vZoneB;
        varying float vAO;
        void main() {
          vZoneA = aZoneA;
          vZoneB = aZoneB.xy;
          vAO = color.r;
          vec4 wp = modelMatrix * vec4(position + normal * 0.004, 1.0);
          vWorldPos = wp.xyz;
          vWorldNorm = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        varying vec4 vZoneA;
        varying vec2 vZoneB;
        varying float vAO;
        uniform float uIsLight;
        uniform vec3 uColors[${COUNT}];
        uniform float uActive[${COUNT}];
        uniform float uFocus;
        uniform float uLevel;

        /** 一道宽 2w 的线，d 为到线心的距离；px 是一像素占多少格 */
        float stroke(float d, float w, float px) {
          return 1.0 - smoothstep(w - px * 0.7, w + px * 0.7, d);
        }
        /** p 的横轴沿体表水平方向，纵轴向上；unit 是一像素多长 */
        float hatch(int zone, vec2 p, float unit) {
          if (zone == 0) {
            vec2 g = p / 0.072;
            g.x += 0.5 * mod(floor(g.y), 2.0);
            return stroke(length(fract(g) - 0.5), 0.19, unit / 0.072);
          }
          if (zone == 2) return stroke(abs(fract((p.x + p.y) / 0.088) - 0.5), 0.10, unit * 1.4 / 0.088);
          if (zone == 3) return stroke(abs(fract(p.y / 0.082) - 0.5), 0.17, unit / 0.082);
          if (zone == 4) {
            float row = p.y / 0.066;
            float dash = abs(fract(p.x / 0.125 + 0.5 * mod(floor(row), 2.0)) - 0.5);
            return stroke(abs(fract(row) - 0.5), 0.12, unit / 0.066) * stroke(dash, 0.31, unit / 0.125);
          }
          if (zone == 5) {
            vec2 g = p / 0.092;
            g.x += 0.5 * mod(floor(g.y), 2.0);
            g = fract(g) - 0.5;
            float side = max(-g.y - 0.20, abs(g.x) * 0.86 + g.y * 0.5 - 0.135);
            return stroke(side, 0.0, unit / 0.092);
          }
          return 0.0;
        }

        void main() {
          vec4 ax = dFdx(vZoneA);
          vec4 ay = dFdy(vZoneA);
          vec2 bx = dFdx(vZoneB);
          vec2 by = dFdy(vZoneB);
          // 每部一行：占几成，以及往右、往上一像素各变多少
          vec3 share[${COUNT}];
          share[0] = vec3(vZoneA.x, ax.x, ay.x);
          share[1] = vec3(vZoneA.y, ax.y, ay.y);
          share[2] = vec3(vZoneA.z, ax.z, ay.z);
          share[3] = vec3(vZoneA.w, ax.w, ay.w);
          share[4] = vec3(vZoneB.x, bx.x, by.x);
          share[5] = vec3(vZoneB.y, bx.y, by.y);
          int zone = 0;
          vec3 most = share[0];
          vec3 next = vec3(-1.0, 0.0, 0.0);
          for (int i = 1; i < ${COUNT}; i++) {
            if (share[i].x > most.x) { next = most; most = share[i]; zone = i; }
            else if (share[i].x > next.x) next = share[i];
          }
          // 两部各占一半处就是界线；差值除以它的坡度，得到离界线几个像素
          vec3 lead = most - next;
          float border = lead.x / max(length(lead.yz), 1e-5);
          float unit = max(length(dFdx(vWorldPos)), length(dFdy(vWorldPos)));

          vec3 n = normalize(vWorldNorm);
          vec3 w = pow(abs(n), vec3(14.0));
          w /= w.x + w.y + w.z;
          // 三个朝向各铺一遍再按法向调和，花纹转到体侧也不拉长
          float ink = w.z * hatch(zone, vWorldPos.xy, unit) + w.x * hatch(zone, vWorldPos.zy, unit) + w.y * hatch(zone, vWorldPos.xz, unit);
          ink *= 1.0 - smoothstep(0.012, 0.024, unit);

          float lit = uActive[zone];
          float shade = mix(0.42, 1.0, vAO) * (0.72 + 0.40 * max(0.0, dot(n, normalize(vec3(-0.30, 0.55, 0.78 * sign(n.z))))));
          // 深色页上填色压深，亮的留给花纹和边
          vec3 col = uColors[zone] * shade * mix(0.5, 1.0, uIsLight);
          float base = mix(0.44, mix(0.13, mix(0.76, 0.62, uIsLight), lit), uFocus);
          float mark = mix(0.42, mix(0.12, 0.62, lit), uFocus);
          vec3 pen = mix(min(vec3(1.0), uColors[zone] * 1.35 + 0.08), col * 0.34, uIsLight);
          float a = base + (1.0 - base) * ink * mark;
          col = mix(col, pen, ink * mark / max(a, 0.001));
          // 界线处留一丝底色，当前这一部再在里侧描一道边
          float rim = (1.0 - smoothstep(1.6, 2.8, border)) * lit * uFocus;
          col = mix(col, uColors[zone] * mix(1.25, 0.62, uIsLight), rim);
          a = max(a, rim * 0.92) * smoothstep(0.1, 1.0, border);
          gl_FragColor = vec4(col, a * uLevel);
          ${INK_OUTPUT}
        }
      `,
    });
    this.setInk(initialInk);
  }

  public setInk(ink: SceneTheme) {
    this.uniforms.uIsLight.value = ink === 'light' ? 1 : 0;
    this.uniforms.uColors.value.forEach((color, i) => color.set(COLORS[ink][i]!));
  }

  public setZones(zones: readonly CutaneousZoneId[] | null, enabled: boolean) {
    // 刚亮出来时直接就位，之后换步才渐变
    if (enabled && !this.enabled) this.lastTime = -1;
    this.enabled = enabled;
    this.active.clear();
    for (const id of zones ?? []) this.active.add(id);
    if (enabled) void this.prepare();
    this.group.visible = enabled && this.group.children.length > 0;
  }

  /** 分区只有皮部图用得上，用到时才算；算好存在共用的几何上，同页其他图不再重算 */
  private async prepare() {
    if (this.started) return;
    this.started = true;
    try {
      const { geometry, matrixWorld, surface } = await loadSharedBodyGeometry(this.modelUrl);
      if (this.disposed) return;
      this.geometry = geometry;
      if (!geometry.hasAttribute('aZoneA')) this.job = zoneFieldSteps(this.atlas, surface, geometry.getIndex()!.array);
      const mesh = new THREE.Mesh(geometry, this.material);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(matrixWorld);
      mesh.renderOrder = 18;
      this.group.add(mesh);
    } catch {
      // 人体没载入时由 BodySystem 报错并退回文字
      this.started = false;
    }
  }

  private runJob(budgetMs: number) {
    const until = performance.now() + budgetMs;
    while (this.job && performance.now() < until) {
      const { done, value } = this.job.next();
      if (!done) continue;
      this.job = null;
      this.geometry!.setAttribute('aZoneA', new THREE.BufferAttribute(value.a, 4, true));
      this.geometry!.setAttribute('aZoneB', new THREE.BufferAttribute(value.b, 4, true));
    }
  }

  public update(timeSec: number) {
    const dt = this.lastTime < 0 ? 0 : Math.max(0, timeSec - this.lastTime);
    const instant = this.reducedMotion || this.lastTime < 0;
    this.lastTime = timeSec;
    this.runJob(Math.min(40, Math.max(6, dt * 330)));
    this.settle(instant ? 1 : 1 - Math.exp(-Math.min(0.1, dt) * 8));
  }

  /** 画面暂停时补画一帧用：没算完的算完，浓淡直接到位 */
  public finish() {
    this.runJob(Infinity);
    this.settle(1);
  }

  private settle(share: number) {
    const ready = Boolean(this.geometry?.hasAttribute('aZoneA'));
    this.group.visible = this.enabled && ready;
    if (!this.group.visible) return;
    const { uActive, uFocus, uLevel } = this.uniforms;
    ZONE_MERIDIANS.forEach(([id], i) => {
      uActive.value[i]! += ((this.active.has(id) ? 1 : 0) - uActive.value[i]!) * share;
    });
    uFocus.value += ((this.active.size ? 1 : 0) - uFocus.value) * share;
    uLevel.value += (1 - uLevel.value) * share;
  }

  public dispose() {
    this.disposed = true;
    this.job = null;
    this.group.clear();
    this.material.dispose();
  }
}
