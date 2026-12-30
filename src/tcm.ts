// 中医扩展节点解析（WHO 经穴、对侧 -WHO、经外奇穴 EX-*、体内脏腑 ORG:*、体表解剖标志 ANAT:*）。
// 纯函数，无 DOM / Three 依赖，可在 Node 单元测试与浏览器端共用。

import type {
  AtlasData,
  MeridianArtifactSpec,
  Side,
  SidePreference,
  TcmAtlasData,
  Vec3,
} from './types.ts';
import { sideIndex } from './query.ts';

export interface ResolvedNode {
  ref: string;
  id: string;
  name: string;
  kind: 'who' | 'extra' | 'organ' | 'anatomy';
  internal: boolean;
  positions: Vec3[];
  normals: Vec3[];
  region?: string;
  location?: string;
}

/** 判断某份 meridian spec 是否依赖 atlas-tcm.json（无扩展语法的古籍页面无需多发请求） */
export function specNeedsTcmData(spec: MeridianArtifactSpec): boolean {
  const isCustomRef = (s?: string | null) => Boolean(s && (s.startsWith('EX-') || s.startsWith('-EX-') || s.startsWith('ORG:') || s.startsWith('ANAT:') || s.startsWith('-ANAT:')));
  if (spec.referencePoints?.some(isCustomRef)) return true;
  for (const st of spec.steps) {
    if (st.organs?.length) return true;
    if (st.points?.some(isCustomRef)) return true;
    if (st.referencePoints?.some(isCustomRef)) return true;
    if (st.paths?.some((p) => p.nodes.some(isCustomRef))) return true;
    if (st.callouts?.some((c) => isCustomRef(c.at))) return true;
    if (st.brackets?.some((b) => isCustomRef(b.from) || isCustomRef(b.to))) return true;
  }
  return false;
}

function effectiveSide(pref: SidePreference | null | undefined, fallback: Side, opposite: boolean): Side {
  const base: Side = pref === 'right' ? 'right' : pref === 'left' ? 'left' : fallback;
  if (!opposite) return base;
  return base === 'left' ? 'right' : 'left';
}

/** 解析单个节点引用到 3D 坐标与法向列表（多点组穴如四神聪、胸夹脊、八邪会返回全部点位） */
export function resolveTcmNode(
  atlas: AtlasData,
  tcm: TcmAtlasData | null,
  rawRef: string,
  side: Side,
  sidePref?: SidePreference | null,
): ResolvedNode | null {
  const opposite = rawRef.startsWith('-');
  const id = opposite ? rawRef.slice(1) : rawRef;
  const bothSides = !opposite && sidePref === 'both';
  const targetSide = effectiveSide(sidePref, side, opposite);

  // 1. 体内脏腑 ORG:<key>
  if (id.startsWith('ORG:')) {
    const key = id.slice(4);
    const org = tcm?.organs[key];
    if (!org) return null;
    return {
      ref: rawRef,
      id,
      name: org.name,
      kind: 'organ',
      internal: true,
      positions: [org.position],
      normals: [[0, 0, 1]],
    };
  }

  // 2. 解剖与骨度标志 ANAT:<key>
  if (id.startsWith('ANAT:')) {
    const key = id.slice(5);
    const an = tcm?.anatomy[key];
    if (!an || !an.positions.length) return null;
    if (bothSides && an.positions.length > 1) {
      return {
        ref: rawRef,
        id,
        name: an.name,
        kind: 'anatomy',
        internal: false,
        positions: an.positions,
        normals: an.normals,
      };
    }
    const idx = an.positions.length > 1 && targetSide === 'right' ? 1 : 0;
    return {
      ref: rawRef,
      id,
      name: an.name,
      kind: 'anatomy',
      internal: false,
      positions: [an.positions[idx] ?? an.positions[0]!],
      normals: [an.normals[idx] ?? an.normals[0] ?? [0, 0, 1]],
    };
  }

  // 3. 经外奇穴 EX-*
  if (id.startsWith('EX-')) {
    const ex = tcm?.extraPoints[id];
    if (!ex || !ex.positions.length) return null;
    if (ex.multi && ex.bilateral) {
      if (bothSides && ex.rightPositions?.length) {
        return {
          ref: rawRef,
          id,
          name: ex.name,
          kind: 'extra',
          internal: ex.internal,
          positions: [...ex.positions, ...ex.rightPositions],
          normals: [...ex.normals, ...(ex.rightNormals ?? ex.normals)],
          region: ex.region,
          location: ex.location,
        };
      }
      const useRight = targetSide === 'right' && Boolean(ex.rightPositions?.length);
      return {
        ref: rawRef,
        id,
        name: ex.name,
        kind: 'extra',
        internal: ex.internal,
        positions: useRight ? ex.rightPositions! : ex.positions,
        normals: useRight ? (ex.rightNormals ?? ex.normals) : ex.normals,
        region: ex.region,
        location: ex.location,
      };
    }
    if (ex.multi && !ex.bilateral) {
      return {
        ref: rawRef,
        id,
        name: ex.name,
        kind: 'extra',
        internal: ex.internal,
        positions: ex.positions,
        normals: ex.normals,
        region: ex.region,
        location: ex.location,
      };
    }
    if (bothSides && ex.positions.length > 1) {
      return {
        ref: rawRef,
        id,
        name: ex.name,
        kind: 'extra',
        internal: ex.internal,
        positions: ex.positions,
        normals: ex.normals,
        region: ex.region,
        location: ex.location,
      };
    }
    const idx = ex.positions.length > 1 && targetSide === 'right' ? 1 : 0;
    return {
      ref: rawRef,
      id,
      name: ex.name,
      kind: 'extra',
      internal: ex.internal,
      positions: [ex.positions[idx] ?? ex.positions[0]!],
      normals: [ex.normals[idx] ?? ex.normals[0] ?? [0, 0, 1]],
      region: ex.region,
      location: ex.location,
    };
  }

  // 4. WHO 标准经穴
  const pt = atlas.points[id];
  if (!pt || !pt.positions.length) return null;
  if (bothSides && pt.positions.length > 1) {
    return {
      ref: rawRef,
      id,
      name: pt.name,
      kind: 'who',
      internal: false,
      positions: pt.positions,
      normals: pt.normals,
      region: pt.region,
      location: pt.location,
    };
  }
  const idx = sideIndex(pt, targetSide);
  return {
    ref: rawRef,
    id,
    name: pt.name,
    kind: 'who',
    internal: false,
    positions: [pt.positions[idx] ?? pt.positions[0]!],
    normals: [pt.normals[idx] ?? pt.normals[0] ?? [0, 0, 1]],
    region: pt.region,
    location: pt.location,
  };
}

/** 取节点代表位置（双侧对称穴取主侧首点避免均值落入脊柱中线，多点集群组穴如四神聪取重心） */
export function nodeCentroid(node: ResolvedNode): { position: Vec3; normal: Vec3 } {
  if (node.positions.length === 1) {
    return { position: node.positions[0]!, normal: node.normals[0] ?? [0, 0, 1] };
  }
  if (node.positions.length === 2) {
    const a = node.positions[0]!;
    const b = node.positions[1]!;
    if (a[0] * b[0] < -0.005) {
      return { position: a, normal: node.normals[0] ?? [0, 0, 1] };
    }
  }
  let sx = 0, sy = 0, sz = 0;
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < node.positions.length; i++) {
    const p = node.positions[i]!;
    const n = node.normals[i] ?? [0, 0, 1];
    sx += p[0]; sy += p[1]; sz += p[2];
    nx += n[0]; ny += n[1]; nz += n[2];
  }
  const c = node.positions.length;
  const nl = Math.hypot(nx, ny, nz) || 1;
  return {
    position: [sx / c, sy / c, sz / c],
    normal: [nx / nl, ny / nl, nz / nl],
  };
}
