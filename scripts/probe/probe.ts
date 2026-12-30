// 开发用：正交视图渲染人体并叠加世界坐标网格与标注点，用于人工识别解剖标志、校验穴位。
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

interface View {
  /** 相机看向的方向（世界坐标），如 [0,0,-1] = 从前往后看（看正面） */
  dir: [number, number, number];
  up?: [number, number, number];
  center: [number, number, number];
  /** 视口宽度（世界单位） */
  width: number;
  px: number;
  aspect?: number;
  grid?: number;
  labelEvery?: number;
  points?: Array<{ p: [number, number, number]; label?: string; color?: string }>;
  opacity?: number;
  /** 相机距中心的距离与近裁剪面（用于从身体内部向外看，例如看手臂内侧） */
  distance?: number;
  near?: number;
  /** 主光来向（世界坐标方向，默认相机右上方）；ambient 为半球光强度 */
  light?: [number, number, number];
  ambient?: number;
  keyIntensity?: number;
  /** 体表起伏着色：拉普拉斯平滑 iterations 次后，原位置相对平滑面沿法向的高差（世界单位），range 为色标满量程 */
  relief?: { iterations: number; range: number };
}

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.append(renderer.domElement);
const overlay = document.createElement('canvas');
overlay.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none';
document.body.append(overlay);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#1b2233');
const hemi = new THREE.HemisphereLight(0xffffff, 0x445566, 1.4);
scene.add(hemi);
const key = new THREE.DirectionalLight(0xffffff, 1.6);
scene.add(key);
const material = new THREE.MeshStandardMaterial({ color: '#d9b49c', roughness: 0.6, transparent: true });

const reliefMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
let bodyMesh: THREE.Mesh | null = null;
const reliefCache = new Map<number, Float32Array>();

/** 每顶点特征高度：原始位置与 N 次均匀拉普拉斯平滑结果之差在法向上的投影（世界单位） */
function reliefHeights(mesh: THREE.Mesh, iterations: number): Float32Array {
  const cached = reliefCache.get(iterations);
  if (cached) return cached;
  const geometry = mesh.geometry;
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const index = geometry.getIndex()!;
  const n = pos.count;
  const scale = new THREE.Vector3().setFromMatrixScale(mesh.matrixWorld).x;
  const P = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { P[i * 3] = pos.getX(i); P[i * 3 + 1] = pos.getY(i); P[i * 3 + 2] = pos.getZ(i); }
  // CSR 邻接
  const deg = new Uint32Array(n);
  const idx = index.array;
  for (let i = 0; i < idx.length; i += 3) for (let k = 0; k < 3; k++) { deg[idx[i + k]!]! += 2; }
  const start = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) start[i + 1] = start[i]! + deg[i]!;
  const fill = start.slice(0, n);
  const adj = new Uint32Array(start[n]!);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i]!, b = idx[i + 1]!, c = idx[i + 2]!;
    adj[fill[a]!++] = b; adj[fill[a]!++] = c;
    adj[fill[b]!++] = a; adj[fill[b]!++] = c;
    adj[fill[c]!++] = a; adj[fill[c]!++] = b;
  }
  let S = P.slice();
  let T = new Float32Array(n * 3);
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < n; i++) {
      let sx = 0, sy = 0, sz = 0;
      const s0 = start[i]!, s1 = start[i + 1]!;
      for (let k = s0; k < s1; k++) { const j = adj[k]! * 3; sx += S[j]!; sy += S[j + 1]!; sz += S[j + 2]!; }
      const m = s1 - s0;
      T[i * 3] = 0.5 * S[i * 3]! + 0.5 * sx / m;
      T[i * 3 + 1] = 0.5 * S[i * 3 + 1]! + 0.5 * sy / m;
      T[i * 3 + 2] = 0.5 * S[i * 3 + 2]! + 0.5 * sz / m;
    }
    [S, T] = [T, S];
  }
  const h = new Float32Array(n);
  const nv = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    nv.set(nor.getX(i), nor.getY(i), nor.getZ(i)).normalize();
    h[i] = ((P[i * 3]! - S[i * 3]!) * nv.x + (P[i * 3 + 1]! - S[i * 3 + 1]!) * nv.y + (P[i * 3 + 2]! - S[i * 3 + 2]!) * nv.z) * scale;
  }
  reliefCache.set(iterations, h);
  return h;
}

function applyRelief(relief: View['relief']) {
  if (!bodyMesh) return;
  if (!relief) { bodyMesh.material = material; return; }
  const h = reliefHeights(bodyMesh, relief.iterations);
  const colors = new Float32Array(h.length * 3);
  const c = new THREE.Color();
  for (let i = 0; i < h.length; i++) {
    const t = Math.max(-1, Math.min(1, h[i]! / relief.range));
    // 凸起 → 暖红，凹陷 → 冷蓝，平坦 → 浅灰
    if (t >= 0) c.setRGB(0.82 + 0.18 * t, 0.82 - 0.55 * t, 0.8 - 0.65 * t);
    else c.setRGB(0.82 + 0.62 * t, 0.82 + 0.3 * t, 0.8 - 0.2 * t);
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  bodyMesh.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  bodyMesh.material = reliefMaterial;
}

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const ready = loader.loadAsync('/models/body.glb').then((gltf) => {
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) { m.material = material; bodyMesh = m; }
  });
  scene.add(gltf.scene);
});

function render(view: View) {
  const aspect = view.aspect ?? 1;
  const w = view.px;
  const h = Math.round(view.px / aspect);
  renderer.setPixelRatio(1);
  renderer.setSize(w, h);
  overlay.width = w;
  overlay.height = h;
  const halfW = view.width / 2;
  const halfH = halfW / aspect;
  const camera = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, view.near ?? 0.01, 100);
  const dir = new THREE.Vector3(...view.dir).normalize();
  const center = new THREE.Vector3(...view.center);
  camera.position.copy(center).addScaledVector(dir, -(view.distance ?? 20));
  camera.up.set(...(view.up ?? [0, 1, 0]));
  camera.lookAt(center);
  camera.updateMatrixWorld();
  if (view.light) key.position.copy(center).addScaledVector(new THREE.Vector3(...view.light).normalize(), 20);
  else key.position.copy(camera.position).add(new THREE.Vector3(2, 4, 0));
  key.target.position.copy(center);
  key.target.updateMatrixWorld();
  key.intensity = view.keyIntensity ?? 1.6;
  hemi.intensity = view.ambient ?? 1.4;
  applyRelief(view.relief);
  material.opacity = view.opacity ?? 1;
  material.transparent = (view.opacity ?? 1) < 1;
  renderer.render(scene, camera);

  // 网格：在视平面内按世界坐标画线
  const ctx = overlay.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const upv = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const toPx = (p: THREE.Vector3) => {
    const d = p.clone().sub(center);
    return [w / 2 + (d.dot(right) / halfW) * (w / 2), h / 2 - (d.dot(upv) / halfH) * (h / 2)] as const;
  };
  const step = view.grid ?? 0.05;
  const every = view.labelEvery ?? 2;
  ctx.font = '11px monospace';
  // 网格线按视平面两个轴向，标注对应的世界坐标分量
  const axisName = (v: THREE.Vector3) => (Math.abs(v.x) > 0.9 ? 'x' : Math.abs(v.y) > 0.9 ? 'y' : 'z');
  const rName = axisName(right);
  const uName = axisName(upv);
  const rc = center.dot(right);
  const uc = center.dot(upv);
  const i0 = Math.ceil((rc - halfW) / step);
  const i1 = Math.floor((rc + halfW) / step);
  for (let i = i0; i <= i1; i++) {
    const v = i * step;
    const x = w / 2 + ((v - rc) / halfW) * (w / 2);
    const major = i % every === 0;
    ctx.strokeStyle = major ? 'rgba(80,220,255,0.55)' : 'rgba(80,220,255,0.18)';
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    if (major) { ctx.fillStyle = '#7fe7ff'; ctx.fillText(`${rName}${(v * Math.sign(right.x + right.y + right.z)).toFixed(2)}`, x + 2, 12); }
  }
  const j0 = Math.ceil((uc - halfH) / step);
  const j1 = Math.floor((uc + halfH) / step);
  for (let j = j0; j <= j1; j++) {
    const v = j * step;
    const y = h / 2 - ((v - uc) / halfH) * (h / 2);
    const major = j % every === 0;
    ctx.strokeStyle = major ? 'rgba(255,200,80,0.55)' : 'rgba(255,200,80,0.18)';
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    if (major) { ctx.fillStyle = '#ffd27a'; ctx.fillText(`${uName}${(v * Math.sign(upv.x + upv.y + upv.z)).toFixed(2)}`, 2, y - 2); }
  }
  for (const item of view.points ?? []) {
    const [x, y] = toPx(new THREE.Vector3(...item.p));
    ctx.fillStyle = item.color ?? '#ff2a5c';
    ctx.strokeStyle = '#fff';
    ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    if (item.label) {
      ctx.font = 'bold 12px monospace';
      const tw = ctx.measureText(item.label).width;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(x + 5, y - 15, tw + 6, 15);
      ctx.fillStyle = item.color ?? '#ff8fae';
      ctx.fillText(item.label, x + 8, y - 4);
      ctx.font = '11px monospace';
    }
  }
}

Object.assign(window, { probe: { ready, render } });
