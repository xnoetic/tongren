// 纯 Web Audio 五声音阶颂钵 / 磬音合成器（零外部音频文件依赖，迁移自 meridian-atlas/src/audio/）。
// 宫土 C4、商金 D4、角木 E4、徵火 G4、羽水 A4；阳经高八度；任脉 C3、督脉 G3。

import type { Meridian } from '../types.ts';
import { PITCH_ELEMENT, PITCH_EXTRAORDINARY, pitchFor } from './model.ts';

export { PITCH_ELEMENT, PITCH_EXTRAORDINARY };

const BOWL_PARTIALS = [
  { ratio: 1.0, amplitude: 1.0, decaySeconds: 2.6 },
  { ratio: 2.32, amplitude: 0.4, decaySeconds: 1.5 },
  { ratio: 4.25, amplitude: 0.2, decaySeconds: 0.85 },
  { ratio: 6.63, amplitude: 0.08, decaySeconds: 0.45 },
] as const;

export function pitchForMeridian(meridian?: Pick<Meridian, 'id' | 'category' | 'element' | 'yinyang'> | null): number {
  if (!meridian) return PITCH_ELEMENT.earth!;
  return pitchFor(meridian);
}

export class ChimeSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private muted = false;
  private activeCount = 0;

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
      this.masterGain.gain.linearRampToValueAtTime(muted ? 0 : 0.72, now + 0.08);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new Ctor();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.muted ? 0 : 0.72, this.ctx.currentTime);

      this.convolver = this.ctx.createConvolver();
      this.convolver.buffer = this.createReverb(this.ctx, 2.0);
      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.setValueAtTime(0.78, this.ctx.currentTime);
      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.setValueAtTime(0.22, this.ctx.currentTime);

      this.dryGain.connect(this.masterGain);
      this.convolver.connect(this.wetGain);
      this.wetGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => null);
    }
    return this.ctx;
  }

  private createReverb(ctx: AudioContext, duration: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * duration);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-(i / rate) * 3.6);
      }
    }
    return buf;
  }

  public play(freq: number): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.dryGain || !this.convolver) return;
    if (this.activeCount >= 3) return;

    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.22, now);
    gain.connect(this.dryGain);
    gain.connect(this.convolver);

    this.activeCount++;
    let maxDecay = 2.6;
    for (const p of BOWL_PARTIALS) {
      if (p.decaySeconds > maxDecay) maxDecay = p.decaySeconds;
      for (const detune of [0, 0.6]) {
        const osc = ctx.createOscillator();
        const og = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * p.ratio + detune, now);
        og.gain.setValueAtTime(p.amplitude * 0.18, now);
        og.gain.exponentialRampToValueAtTime(0.0001, now + p.decaySeconds);
        osc.connect(og);
        og.connect(gain);
        osc.start(now);
        osc.stop(now + p.decaySeconds + 0.08);
      }
    }
    setTimeout(() => {
      this.activeCount = Math.max(0, this.activeCount - 1);
    }, maxDecay * 1000);
  }

  public dispose(): void {
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => null);
    }
    this.ctx = null;
  }
}
