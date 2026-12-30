// src/audio/model.ts
// 纯函数与核心数据结构：音高映射、五行音阶、包络参数、调度决策

import type { Meridian } from '../types.ts';

/**
 * 五行五音基频表（中音区 C4–A4，十二平均律频率 Hz）：
 * 宫 (土): C4 = 261.63
 * 商 (金): D4 = 293.66
 * 角 (木): E4 = 329.63
 * 徵 (火): G4 = 392.00
 * 羽 (水): A4 = 440.00
 * 阳经频率 ×2
 *
 * 奇经八脉：
 * 任脉: C3 = 130.81
 * 督脉: G3 = 196.00
 * 其余奇经 (冲/带/阴跷/阳跷/阴维/阳维): E3 = 164.81
 */

export const PITCH_ELEMENT: Record<string, number> = {
  earth: 261.63, // 宫
  metal: 293.66, // 商
  wood: 329.63,  // 角
  fire: 392.00,  // 徵
  water: 440.00, // 羽
};

export const PITCH_EXTRAORDINARY: Record<string, number> = {
  cv: 130.81, // 任脉 C3
  gv: 196.00, // 督脉 G3
  chong: 164.81, // E3
  dai: 164.81,
  yinqiao: 164.81,
  yangqiao: 164.81,
  yinwei: 164.81,
  yangwei: 164.81,
};

/**
 * 颂钵泛音比例、振幅、衰减时间常数
 */
export const BOWL_PARTIALS = [
  { ratio: 1.0, amplitude: 1.0, decaySeconds: 2.8 },
  { ratio: 2.32, amplitude: 0.42, decaySeconds: 1.6 },
  { ratio: 4.25, amplitude: 0.22, decaySeconds: 0.9 },
  { ratio: 6.63, amplitude: 0.1, decaySeconds: 0.5 },
] as const;

export const BEAT_DETUNE_HZ = 0.6; // 微失谐拍频
export const CHIME_VOICE_DELAY_MS = 180; // 音效后 180ms 播放语音
export const MERIDIAN_POINT_GAP_MS = 250; // 经脉介绍结束后 250ms 播穴位
export const VOICE_DEBOUNCE_MS = 300; // 快速切穴去抖阈值 (<300ms 只播最后一个)
export const MAX_SIMULTANEOUS_CHIMES = 2; // 同时最多 2 个重叠音效
export const CONVOLVER_WET = 0.22; // 混响湿声比例
export const FADE_OUT_DURATION_MS = 80; // 静音时的淡出时间

/**
 * 计算经脉对应的基频（Hz）
 */
export function pitchFor(meridian: Pick<Meridian, 'id' | 'category' | 'element' | 'yinyang'>): number {
  if (meridian.category === 'extraordinary') {
    const freq = PITCH_EXTRAORDINARY[meridian.id];
    if (freq !== undefined) return freq;
    return 164.81; // 其余奇经默认 E3
  }

  const base = PITCH_ELEMENT[meridian.element] ?? 261.63;
  if (meridian.yinyang === 'yang') {
    return Math.round(base * 2 * 100) / 100;
  }
  return base;
}

/**
 * 去抖调度器：判断快速连续切换穴位时是否跳过前面的语音
 */
export class VoiceDebounceScheduler {
  private lastRequestTime = 0;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private activeSequence = 0;
  private readonly debounceMs: number;

  constructor(debounceMs = VOICE_DEBOUNCE_MS) {
    this.debounceMs = debounceMs;
  }

  schedule(
    pointId: string,
    now: number,
    onExecute: (pointId: string, seq: number) => void
  ): { seq: number; isDebounced: boolean } {
    this.activeSequence++;
    const currentSeq = this.activeSequence;
    const timeSinceLast = now - this.lastRequestTime;
    this.lastRequestTime = now;

    if (this.pendingTimer !== null) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }

    const isDebounced = timeSinceLast < this.debounceMs && timeSinceLast >= 0;

    if (isDebounced) {
      // 快速切换，延迟执行最后一个
      this.pendingTimer = setTimeout(() => {
        this.pendingTimer = null;
        onExecute(pointId, currentSeq);
      }, this.debounceMs);
    } else {
      // 非快速切换，立即执行
      onExecute(pointId, currentSeq);
    }

    return { seq: currentSeq, isDebounced };
  }

  isCurrent(seq: number): boolean {
    return seq === this.activeSequence;
  }

  cancel(): void {
    if (this.pendingTimer !== null) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.activeSequence++;
  }
}
