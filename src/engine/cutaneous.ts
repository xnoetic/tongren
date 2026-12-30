import * as THREE from 'three';
import type { CutaneousZoneId, SceneTheme } from '../types.ts';
import { loadSharedBodyGeometry } from './body.ts';

const ZONE_INDEX: Record<CutaneousZoneId, number> = {
  taiyang: 1,
  yangming: 2,
  shaoyang: 3,
  taiyin: 4,
  shaoyin: 5,
  jueyin: 6,
};

/**
 * 六经皮部体表分区系统（图 1-4 正面、图 1-5 背面一体化 3D 呈现）：
 * - 直接复用已加载的 body.glb 网格，沿顶点法向微抬 +0.004 贴合体表，零额外资源体积；
 * - 片元着色器依解剖坐标与法向划分太阳/阳明/少阳/太阴/少阴/厥阴六部（含小腿内侧太阴/厥阴交叉），
 *   并辅以呼应原书图例的轻淡细纹（点、素、斜线、横纹、断纹、三角）；
 * - 当前步骤聚焦的皮部高亮清晰，其余五部退为柔和底色，旋转人偶可通观正、背、侧全貌。
 */
export class CutaneousSystem {
  public readonly group = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  private material: THREE.ShaderMaterial;
  private activeMask = new Float32Array(7);
  private enabled = false;

  constructor(modelUrl: string, initialTheme: SceneTheme = 'dark') {
    this.group.name = 'CutaneousSystem';
    this.group.visible = false;

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      uniforms: {
        uIsLight: { value: initialTheme === 'light' ? 1.0 : 0.0 },
        uActive: { value: Array.from(this.activeMask) },
        uAnyActive: { value: 0.0 },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        void main() {
          vec3 displaced = position + normal * 0.004;
          vec4 wp = modelMatrix * vec4(displaced, 1.0);
          vWorldPos = wp.xyz;
          vWorldNorm = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec3 vWorldPos;
        varying vec3 vWorldNorm;
        uniform float uIsLight;
        uniform float uActive[7];
        uniform float uAnyActive;

        // 1=太阳, 2=阳明, 3=少阳, 4=太阴, 5=少阴, 6=厥阴
        int classifyZone(vec3 p, vec3 n) {
          float ax = abs(p.x);
          float y = p.y;
          float z = p.z;
          // 1. 头颈部 (y > 1.82)
          if (y > 1.82) {
            float az = atan(ax, z); // 0=前, 1.57=侧, 3.14=后
            if (az < 0.88) return 2;       // 颜面：阳明
            if (az < 2.15) return 3;       // 颞侧耳周：少阳
            return 1;                      // 枕后项背：太阳
          }
          // 2. 上肢与手部（依据实测躯干-手臂间隙分割）
          float armSplit = mix(0.76, 0.54, clamp((y - 0.05) / 1.45, 0.0, 1.0));
          if (y > -0.45 && y < 1.82 && ax > armSplit) {
            // 沿上肢轴线求局部方向（手掌偏内前，手背偏外后；拇指在 +z，小指在 -z）
            float tArm = clamp((1.55 - y) / 1.9, 0.0, 1.0);
            float armCx = mix(0.62, 1.32, tArm);
            float armCz = mix(-0.04, 0.22, tArm);
            float dx = ax - armCx;
            float dz = z - armCz;
            // 内侧面（偏前/内，朝向身体中线侧）：手三阴（拇指侧太阴、中厥阴、小指侧少阴）
            // 外侧面（偏背/外）：手三阳（拇指侧阳明、中少阳、小指侧太阳）
            bool isYinFace = (n.x * sign(p.x) < 0.15 && n.z > -0.25) || (dx < -0.02 && n.z > -0.35);
            if (isYinFace) {
              if (dz > 0.045 || n.z > 0.62) return 4;   // 手太阴（靠拇指前缘）
              if (dz < -0.045 || n.z < -0.25) return 5; // 手少阴（靠小指后缘）
              return 6;                                  // 手厥阴（中间）
            } else {
              if (dz > 0.045 || n.z > 0.45) return 2;   // 手阳明（前缘）
              if (dz < -0.045 || n.z < -0.45) return 1; // 手太阳（后缘）
              return 3;                                  // 手少阳（外侧中）
            }
          }
          // 3. 躯干 (y >= 0.02)
          if (y >= 0.02) {
            if (n.z < -0.22 || (z < -0.06 && ax < 0.46)) return 1;      // 背腰：太阳
            if (abs(n.x) > 0.62 && z < 0.18) return 3;                  // 胁腰侧缘：少阳
            if (ax < 0.088 && z > 0.02) return 5;                       // 胸腹正中窄带：少阴
            if (y > 0.76 && y < 1.26 && ax > 0.23 && ax < 0.45 && z > 0.02) return 6; // 乳下胁角：厥阴
            if (ax >= 0.34 && z >= -0.04) return 4;                     // 肩前与腹侧：太阴
            return 2;                                                   // 胸腹前面：阳明
          }
          // 4. 下肢与足部 (y < 0.02)
          float tLeg = clamp((-y) / 2.65, 0.0, 1.0);
          float legCx = mix(0.29, 0.60, tLeg);
          float legCz = mix(-0.04, -0.16, tLeg);
          float inX = legCx - ax; // >0 表示内侧（朝向中线）
          float fz = z - legCz;   // >0 表示前方
          float ang = atan(inX, fz); // 0=正前, +pi/2=内侧, -pi/2=外侧, ±pi=后方
          if (abs(ang) > 2.28) return 1;        // 臀股后、小腿后：太阳
          if (ang > -0.78 && ang < 0.56) return 2; // 股前、胫前：阳明
          if (ang <= -0.78 && ang >= -2.28) return 3; // 股外、小腿外：少阳
          // 内侧面 (ang >= 0.56 && ang <= 2.28)：太阴 / 厥阴 / 少阴，且小腿下段太阴与厥阴交叉
          if (ang > 1.78) return 5;             // 内侧后缘：少阴
          bool lowerShin = (y < -1.78);
          if (ang < 1.18) {
            return lowerShin ? 6 : 4;           // 胫前缘：下段厥阴、上段太阴
          }
          return lowerShin ? 4 : 6;             // 内侧中：下段太阴、上段厥阴
        }

        vec3 zoneColor(int z) {
          if (uIsLight > 0.5) {
            if (z == 1) return vec3(0.14, 0.41, 0.68); // 太阳：花青蓝
            if (z == 2) return vec3(0.76, 0.51, 0.14); // 阳明：土黄赭
            if (z == 3) return vec3(0.15, 0.52, 0.37); // 少阳：松青绿
            if (z == 4) return vec3(0.36, 0.46, 0.56); // 太阴：素黛青
            if (z == 5) return vec3(0.68, 0.22, 0.24); // 少阴：朱砂红
            return vec3(0.58, 0.20, 0.42);             // 厥阴：紫檀绛
          } else {
            if (z == 1) return vec3(0.34, 0.68, 0.98);
            if (z == 2) return vec3(0.94, 0.75, 0.34);
            if (z == 3) return vec3(0.36, 0.86, 0.64);
            if (z == 4) return vec3(0.68, 0.78, 0.88);
            if (z == 5) return vec3(0.92, 0.40, 0.42);
            return vec3(0.84, 0.42, 0.66);
          }
        }

        // 轻微呼应图 1-4/1-5 的六种版画纹样，不抢视觉层次
        float zonePattern(int z, vec3 p) {
          vec2 g = p.xy * 26.0 + vec2(p.z * 14.0, 0.0);
          if (z == 1) {
            // 点纹
            vec2 f = fract(g * 0.75) - 0.5;
            return smoothstep(0.24, 0.10, length(f)) * 0.22;
          }
          if (z == 2) return 0.0; // 阳明留素
          if (z == 3) {
            // 斜纹
            return smoothstep(0.18, 0.0, abs(fract((g.x + g.y) * 0.45) - 0.5)) * 0.22;
          }
          if (z == 4) {
            // 粗横纹
            return smoothstep(0.22, 0.0, abs(fract(g.y * 0.52) - 0.5)) * 0.24;
          }
          if (z == 5) {
            // 断横纹
            float row = smoothstep(0.18, 0.0, abs(fract(g.y * 0.65) - 0.5));
            float dash = step(0.35, fract(g.x * 0.55));
            return row * dash * 0.26;
          }
          // 厥阴：细三角格纹
          vec2 f = fract(g * 0.55);
          float tri = step(f.x + f.y, 0.55) * step(0.18, f.x) * step(0.18, f.y);
          return tri * 0.24;
        }

        void main() {
          int z = classifyZone(vWorldPos, normalize(vWorldNorm));
          vec3 col = zoneColor(z);
          float pat = zonePattern(z, vWorldPos);
          float isAct = 0.0;
          if (z == 1) isAct = uActive[1];
          else if (z == 2) isAct = uActive[2];
          else if (z == 3) isAct = uActive[3];
          else if (z == 4) isAct = uActive[4];
          else if (z == 5) isAct = uActive[5];
          else isAct = uActive[6];

          float baseA = uAnyActive > 0.5
            ? (isAct > 0.5 ? (uIsLight > 0.5 ? 0.54 : 0.60) : (uIsLight > 0.5 ? 0.11 : 0.14))
            : (uIsLight > 0.5 ? 0.36 : 0.42);
          vec3 finalCol = uIsLight > 0.5 ? mix(col, col * 0.62, pat) : col * (1.0 + pat * 0.9);
          gl_FragColor = vec4(finalCol, clamp(baseA + pat * (isAct > 0.5 ? 0.22 : 0.05), 0.0, 0.85));
        }
      `,
    });

    void loadSharedBodyGeometry(modelUrl).then(({ geometry, matrixWorld }) => {
      const m = new THREE.Mesh(geometry, this.material);
      m.matrixAutoUpdate = false;
      m.matrix.copy(matrixWorld);
      m.renderOrder = 18;
      this.mesh = m;
      this.group.add(m);
      this.group.visible = this.enabled;
    }).catch(() => {
      // 主体加载失败时由 BodySystem 兜底回退
    });
  }

  public setTheme(theme: SceneTheme) {
    (this.material.uniforms['uIsLight'] as { value: number }).value = theme === 'light' ? 1.0 : 0.0;
  }

  public setZones(activeZones: readonly CutaneousZoneId[] | null, enabled: boolean) {
    this.enabled = enabled;
    this.group.visible = enabled;
    this.activeMask.fill(0);
    let any = 0;
    if (activeZones?.length) {
      for (const z of activeZones) {
        const idx = ZONE_INDEX[z];
        if (idx) {
          this.activeMask[idx] = 1;
          any = 1;
        }
      }
    }
    (this.material.uniforms['uActive'] as { value: number[] }).value = Array.from(this.activeMask);
    (this.material.uniforms['uAnyActive'] as { value: number }).value = any;
  }

  public dispose() {
    if (this.mesh) this.group.remove(this.mesh);
    this.material.dispose();
  }
}
