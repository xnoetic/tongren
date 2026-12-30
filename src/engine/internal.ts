import * as THREE from 'three';
import type { AtlasData, InternalBranch, Meridian, SceneTheme } from '../types.ts';
import { meridianColor } from '../palette.ts';
import type { ProjectedCalloutItem } from './overlays.ts';
import { throughPoints } from './paths.ts';
import { StrandBundle, strandColor, type StationRank } from './strands.ts';
import { spotsAlong, type XrayLayer } from './xray.ts';

interface Station {
  id: string;
  text: string;
  rank: StationRank;
  position: THREE.Vector3;
}

interface InternalRecord {
  id: string;
  curves: THREE.CatmullRomCurve3[];
  bundle: StrandBundle;
  window: THREE.Mesh;
  stations: Station[];
}

/** 经文里「属某」是本经所属之脏腑，「络某」是相表里之脏腑，其余是路过的部位 */
function stationRank(name: string): StationRank {
  if (name.includes('属')) return 'own';
  if (/络|散落/.test(name)) return 'linked';
  return 'pass';
}

/** 每经所属与所络（相表里）的脏腑，体内循行画出来时一起露出，看得出线进了哪里 */
const MERIDIAN_ORGANS: Record<string, readonly [own: string, linked: string]> = {
  lu: ['fei', 'dachang'], li: ['dachang', 'fei'], st: ['wei', 'pi'], sp: ['pi', 'wei'],
  ht: ['xin', 'xiaochang'], si: ['xiaochang', 'xin'], bl: ['pangguang', 'shen'], ki: ['shen', 'pangguang'],
  pc: ['xinbao', 'sanjiao'], te: ['sanjiao', 'xinbao'], gb: ['dan', 'gan'], lr: ['gan', 'dan'],
};
const OWN_STRENGTH = 0.85;
const LINKED_STRENGTH = 0.62;

/** 体内循行：沿线在人体上打开透视窗，线画成带走向的虚管，每站画圈，站名交给引线标注 */
export class InternalRoutesSystem {
  public readonly group = new THREE.Group();

  private readonly records = new Map<string, InternalRecord>();
  private shown: readonly string[] = [];
  private currentId = '';
  private enabled = false;

  constructor(
    private readonly data: AtlasData,
    private readonly xray: XrayLayer,
    private ink: SceneTheme,
  ) {
    this.group.name = 'InternalRoutesSystem';
  }

  /** 需要时才建几何：十二经全建要几万个顶点，读者通常只看一两条 */
  private ensure(meridian: Meridian): InternalRecord | null {
    const existing = this.records.get(meridian.id);
    if (existing) return existing;
    const branches: readonly InternalBranch[] = meridian.internal?.branches.filter((b) => b.points.length >= 2) ?? [];
    if (!branches.length) return null;

    const curves = branches.map((b) => throughPoints(b.points.map((p) => new THREE.Vector3(...p))));
    const stations: Station[] = [];
    branches.forEach((branch, bi) => {
      branch.points.forEach((p, i) => {
        const text = branch.stations?.[i] ?? '';
        if (!text) return;
        const position = new THREE.Vector3(...p);
        // 几条支线共用一站时只画一次
        if (stations.some((s) => s.position.distanceToSquared(position) < 4e-4)) return;
        stations.push({ id: `${meridian.id}:${bi}:${i}`, text, rank: stationRank(text), position });
      });
    });

    const bundle = new StrandBundle(this.xray.uniforms, curves.map((curve) => ({ curve })), stations);
    this.group.add(bundle.group);
    const window = this.xray.add(curves.flatMap(spotsAlong));
    const record: InternalRecord = { id: meridian.id, curves, bundle, window, stations };
    this.records.set(meridian.id, record);
    this.paint(record);
    return record;
  }

  private paint({ id, bundle }: InternalRecord) {
    const m = this.data.meridians.find((x) => x.id === id);
    bundle.setLook(strandColor(meridianColor(id, this.ink, m?.color), this.ink));
  }

  /** 铜面与暗底用亮色，纸面与肤色用深色 */
  public setInk(ink: SceneTheme) {
    this.ink = ink;
    for (const record of this.records.values()) this.paint(record);
  }

  public setVisibleMeridians(visibleIds: readonly string[], currentId: string) {
    this.currentId = currentId;
    // 多经并存时只画当前经脉，十二经内线全开会在胸腹叠成一团
    this.shown = visibleIds.filter((id) => id === currentId || visibleIds.length <= 2);
    this.refresh();
  }

  public setEnabled(enabled: boolean) {
    this.enabled = enabled;
    this.refresh();
  }

  private refresh() {
    const active = new Set(this.enabled ? this.shown : []);
    for (const id of active) {
      const m = this.data.meridians.find((x) => x.id === id);
      if (m) this.ensure(m);
    }
    for (const record of this.records.values()) {
      record.bundle.group.visible = record.window.visible = active.has(record.id);
    }
  }

  private get visibleIds(): string[] {
    return [...this.records.values()].filter((r) => r.window.visible).map((r) => r.id);
  }

  /** 正在画着的体内线上的一串点，图例里照着同一段再描的线据此略去 */
  public get trail(): THREE.Vector3[] {
    return [...this.records.values()]
      .filter((r) => r.window.visible)
      .flatMap((r) => r.curves.flatMap((curve) => curve.getSpacedPoints(Math.ceil(curve.getLength() / 0.04))));
  }

  /** 正在标着的站名 */
  public get stationNames(): string[] {
    const record = this.records.get(this.currentId);
    return record?.window.visible ? record.stations.map((s) => s.text) : [];
  }

  /** 正在画着的经脉所属、所络的脏腑，与各自该露多清楚 */
  public get organs(): Map<string, number> {
    const out = new Map<string, number>();
    for (const id of this.visibleIds) {
      const [own, linked] = MERIDIAN_ORGANS[id] ?? [];
      if (linked && !out.has(linked)) out.set(linked, LINKED_STRENGTH);
      if (own) out.set(own, OWN_STRENGTH);
    }
    return out;
  }

  /** 只标当前经脉的站名；两经对照时全标会挤成一片 */
  public projectStations(camera: THREE.Camera, width: number, height: number): ProjectedCalloutItem[] {
    const record = this.records.get(this.currentId);
    if (!record?.window.visible) return [];
    const v = new THREE.Vector3();
    const out: ProjectedCalloutItem[] = [];
    const named: Station[] = [];
    for (const s of record.stations) {
      // 两条支线并排经过同一处（如两次贯膈），站名写一次就够
      if (named.some((n) => n.text === s.text && n.position.distanceToSquared(s.position) < 0.04)) continue;
      v.copy(s.position).project(camera);
      if (v.z > 1) continue;
      named.push(s);
      out.push({
        id: `station:${s.id}`,
        text: s.text,
        kind: 'station',
        position: s.position,
        screenX: (v.x * 0.5 + 0.5) * width,
        screenY: (-v.y * 0.5 + 0.5) * height,
        isOccluded: false,
        internal: true,
        marked: true,
        rank: s.rank,
      });
    }
    return out;
  }

  public dispose() {
    for (const { bundle, window } of this.records.values()) {
      bundle.dispose();
      this.xray.remove(window);
    }
  }
}
