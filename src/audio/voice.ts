// src/audio/index.ts
// 音频引擎实现：颂钵/磬音 Web Audio 实时合成 + 预生成真人感语音播报
// 满足 AudioEngine 契约。

import type { AudioEngine, AudioSettings, CreateAudioOptions } from './types.ts';
import type { AtlasData, Meridian } from '../types.ts';
import {
  BOWL_PARTIALS,
  BEAT_DETUNE_HZ,
  CHIME_VOICE_DELAY_MS,
  CONVOLVER_WET,
  FADE_OUT_DURATION_MS,
  MAX_SIMULTANEOUS_CHIMES,
  MERIDIAN_POINT_GAP_MS,
  PITCH_ELEMENT,
  pitchFor,
  VoiceDebounceScheduler,
} from './model.ts';

interface ManifestItem {
  file: string;
  text: string;
  ms: number;
}

interface VoiceManifest {
  voice: string;
  rate: string;
  points: Record<string, ManifestItem>;
  meridians: Record<string, ManifestItem>;
  /** 路线页语音段（文件在 c/<clipId>.<内容指纹>.mp3），旧清单可能没有 */
  clips?: Record<string, ManifestItem>;
}

interface ActiveChime {
  gainNode: GainNode;
  stopTime: number;
}

/**
 * 简易 LRU 内存缓存
 */
class LRUCache<K, V> {
  private readonly map = new Map<K, V>();
  private readonly maxSize: number;

  constructor(maxSize: number) {
    this.maxSize = maxSize;
  }

  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key)!;
    // 刷新访问序
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxSize) {
      // 淘汰头部（最久未访问）
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, value);
  }

  clear(): void {
    this.map.clear();
  }
}

export function createAudioEngine(options: CreateAudioOptions): AudioEngine {
  const { data, voiceBaseUrl } = options;
  let settings: AudioSettings = { ...options.settings };

  let audioCtx: AudioContext | null = null;
  let isUnlocked = false;

  // Master Gain & Reverb Convolver
  let masterGain: GainNode | null = null;
  let convolverNode: ConvolverNode | null = null;
  let dryGain: GainNode | null = null;
  let wetGain: GainNode | null = null;

  // Active chimes list to limit overlap to MAX_SIMULTANEOUS_CHIMES
  const activeChimes: ActiveChime[] = [];

  // Voice playback
  let manifest: VoiceManifest | null = null;
  let manifestPromise: Promise<VoiceManifest | null> | null = null;
  const audioBufferCache = new LRUCache<string, AudioBuffer>(40);
  let activeVoiceSource: AudioBufferSourceNode | null = null;
  let activeVoiceGain: GainNode | null = null;
  let voiceTimer: ReturnType<typeof setTimeout> | null = null;
  let voiceSessionId = 0; // 区分不同播放会话

  const scheduler = new VoiceDebounceScheduler();

  const meridianMap = new Map<string, Meridian>();
  for (const m of data.meridians) {
    meridianMap.set(m.id, m);
  }

  // 规范化 voiceBaseUrl（保证末尾有 /）
  const baseUrl = voiceBaseUrl.endsWith('/') ? voiceBaseUrl : `${voiceBaseUrl}/`;

  function ensureAudioContext(): AudioContext {
    if (!audioCtx || audioCtx.state === 'closed') {
      const AudioContextClass =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx = new AudioContextClass();
      initAudioGraph(audioCtx);
    }
    return audioCtx;
  }

  function initAudioGraph(ctx: AudioContext) {
    masterGain = ctx.createGain();
    applyMasterGain(ctx.currentTime);

    // Convolver IR (2.2s 指数衰减立体声噪声)
    convolverNode = ctx.createConvolver();
    convolverNode.buffer = createReverbBuffer(ctx, 2.2);

    dryGain = ctx.createGain();
    dryGain.gain.setValueAtTime(1.0 - CONVOLVER_WET, ctx.currentTime);

    wetGain = ctx.createGain();
    wetGain.gain.setValueAtTime(CONVOLVER_WET, ctx.currentTime);

    // Routing: dry/wet -> masterGain -> destination
    dryGain.connect(masterGain);
    convolverNode.connect(wetGain);
    wetGain.connect(masterGain);
    masterGain.connect(ctx.destination);
  }

  function applyMasterGain(now: number) {
    if (!masterGain || !audioCtx) return;
    const target = settings.muted ? 0.0 : Math.max(0, Math.min(1, settings.volume));
    // 80ms 平滑淡入/淡出
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setValueAtTime(masterGain.gain.value, now);
    masterGain.gain.linearRampToValueAtTime(target, now + FADE_OUT_DURATION_MS / 1000);
  }

  function createReverbBuffer(ctx: AudioContext, durationSeconds: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * durationSeconds);
    const buffer = ctx.createBuffer(2, length, rate);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);

    const decay = 3.5; // 衰减速率
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const factor = Math.exp(-t * decay);
      left[i] = (Math.random() * 2 - 1) * factor;
      right[i] = (Math.random() * 2 - 1) * factor;
    }
    return buffer;
  }

  async function loadManifest(): Promise<VoiceManifest | null> {
    if (manifest) return manifest;
    if (manifestPromise) return manifestPromise;

    manifestPromise = (async () => {
      try {
        // 清单决定播哪段语音，必须每次向服务器确认，不能用浏览器缓存
        const resp = await fetch(`${baseUrl}manifest.json`, { cache: 'no-cache' });
        if (!resp.ok) return null;
        const json = (await resp.json()) as VoiceManifest;
        manifest = json;
        return json;
      } catch {
        return null;
      }
    })();
    return manifestPromise;
  }

  async function fetchAndDecodeAudio(relPath: string): Promise<AudioBuffer | null> {
    const cached = audioBufferCache.get(relPath);
    if (cached) return cached;

    if (!audioCtx) return null;

    try {
      const url = `${baseUrl}${relPath}`;
      const resp = await fetch(url);
      if (!resp.ok) return null;
      const arrayBuffer = await resp.arrayBuffer();
      const decoded = await audioCtx.decodeAudioData(arrayBuffer);
      audioBufferCache.set(relPath, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  function playChime(freq: number) {
    if (!audioCtx || !isUnlocked || !settings.chime || settings.muted) return;

    const ctx = audioCtx;
    const now = ctx.currentTime;

    // 清理已结束的 chime，并控制最大同时重叠为 MAX_SIMULTANEOUS_CHIMES
    for (let i = activeChimes.length - 1; i >= 0; i--) {
      if (activeChimes[i]!.stopTime <= now) {
        activeChimes.splice(i, 1);
      }
    }

    if (activeChimes.length >= MAX_SIMULTANEOUS_CHIMES) {
      const oldest = activeChimes.shift()!;
      try {
        oldest.gainNode.gain.cancelScheduledValues(now);
        oldest.gainNode.gain.setValueAtTime(oldest.gainNode.gain.value, now);
        oldest.gainNode.gain.linearRampToValueAtTime(0.0001, now + 0.05);
      } catch {
        // ignore
      }
    }

    const chimeGain = ctx.createGain();
    // 总体目标约 -12 dBFS（峰值振幅约 0.25）
    const masterChimeVolume = 0.25;
    chimeGain.gain.setValueAtTime(masterChimeVolume, now);

    // 连接干声与混响
    if (dryGain && convolverNode) {
      chimeGain.connect(dryGain);
      chimeGain.connect(convolverNode);
    } else if (masterGain) {
      chimeGain.connect(masterGain);
    }

    let maxDuration = 2.8;

    // 1. 泛音合成 (4 个 partials，每个 partial 包含原频率 + 0.6Hz 失谐产生温润拍频)
    for (const partial of BOWL_PARTIALS) {
      const pFreq = freq * partial.ratio;
      const pGainVal = partial.amplitude * 0.4;
      const decayTime = partial.decaySeconds;
      if (decayTime > maxDuration) maxDuration = decayTime;

      // 泛音主振荡器与微失谐振荡器
      for (const detune of [0, BEAT_DETUNE_HZ]) {
        const osc = ctx.createOscillator();
        const oscGain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(pFreq + detune, now);

        // 指数衰减包络
        oscGain.gain.setValueAtTime(pGainVal * 0.5, now);
        oscGain.gain.exponentialRampToValueAtTime(0.0001, now + decayTime);

        osc.connect(oscGain);
        oscGain.connect(chimeGain);

        osc.start(now);
        osc.stop(now + decayTime + 0.1);
      }
    }

    // 2. 击打瞬态：15ms 带通滤波噪声（中心频率约 3×基频）
    try {
      const strikeDuration = 0.015;
      const strikeBuffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * strikeDuration), ctx.sampleRate);
      const data = strikeBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const strikeSource = ctx.createBufferSource();
      strikeSource.buffer = strikeBuffer;

      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.setValueAtTime(Math.min(freq * 3, 4000), now);
      bandpass.Q.setValueAtTime(3.0, now);

      const strikeGain = ctx.createGain();
      strikeGain.gain.setValueAtTime(0.2, now);
      strikeGain.gain.exponentialRampToValueAtTime(0.001, now + strikeDuration);

      strikeSource.connect(bandpass);
      bandpass.connect(strikeGain);
      strikeGain.connect(chimeGain);

      strikeSource.start(now);
      strikeSource.stop(now + strikeDuration);
    } catch {
      // ignore
    }

    activeChimes.push({
      gainNode: chimeGain,
      stopTime: now + maxDuration + 0.2,
    });
  }

  function stopActiveVoice() {
    voiceSessionId++;
    if (voiceTimer !== null) {
      clearTimeout(voiceTimer);
      voiceTimer = null;
    }
    if (activeVoiceSource) {
      try {
        if (activeVoiceGain && audioCtx) {
          const now = audioCtx.currentTime;
          activeVoiceGain.gain.cancelScheduledValues(now);
          activeVoiceGain.gain.setValueAtTime(activeVoiceGain.gain.value, now);
          activeVoiceGain.gain.linearRampToValueAtTime(0.0001, now + 0.05);
          const oldSource = activeVoiceSource;
          setTimeout(() => {
            try {
              oldSource.stop();
              oldSource.disconnect();
            } catch {
              // ignore
            }
          }, 60);
        } else {
          activeVoiceSource.stop();
          activeVoiceSource.disconnect();
        }
      } catch {
        // ignore
      }
      activeVoiceSource = null;
      activeVoiceGain = null;
    }
  }

  async function playVoiceClip(relPath: string, currentSession: number): Promise<void> {
    if (!audioCtx || !isUnlocked || !settings.voice || settings.muted) return;
    if (currentSession !== voiceSessionId) return;

    const buffer = await fetchAndDecodeAudio(relPath);
    if (!buffer || currentSession !== voiceSessionId || !audioCtx) return;

    stopActiveVoice();
    // 恢复 session
    voiceSessionId = currentSession;

    const source = audioCtx.createBufferSource();
    source.buffer = buffer;

    const voiceGain = audioCtx.createGain();
    voiceGain.gain.setValueAtTime(1.0, audioCtx.currentTime);

    // 语音直接进 masterGain，不经过混响
    if (masterGain) {
      source.connect(voiceGain);
      voiceGain.connect(masterGain);
    } else {
      source.connect(audioCtx.destination);
    }

    activeVoiceSource = source;
    activeVoiceGain = voiceGain;

    return new Promise<void>((resolve) => {
      source.onended = () => {
        if (activeVoiceSource === source) {
          activeVoiceSource = null;
          activeVoiceGain = null;
        }
        resolve();
      };
      source.start();
    });
  }

  return {
    async unlock() {
      const ctx = ensureAudioContext();
      if (ctx.state === 'suspended') {
        try {
          await ctx.resume();
        } catch {
          // ignore
        }
      }

      // iOS silent buffer trigger
      try {
        const silentBuf = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = silentBuf;
        src.connect(ctx.destination);
        src.start(0);
      } catch {
        // ignore
      }

      isUnlocked = true;
      // 预先后台加载 manifest
      loadManifest().catch(() => null);
    },

    configure(newSettings: AudioSettings) {
      settings = { ...newSettings };
      if (audioCtx) {
        applyMasterGain(audioCtx.currentTime);
      }
      if (settings.muted || !settings.voice) {
        stopActiveVoice();
      }
    },

    announcePoint(pointId: string, announceOptions?: { meridianIntro?: boolean }) {
      if (!isUnlocked || !audioCtx) {
        // 未 unlock 前静默忽略
        return;
      }

      const point = data.points[pointId];
      if (!point) return;

      const meridian = meridianMap.get(point.meridianId);
      if (!meridian) return;

      // 1. 播放音效（每次切换均播音效）
      const freq = pitchFor(meridian);
      playChime(freq);

      if (!settings.voice || settings.muted) {
        stopActiveVoice();
        scheduler.cancel();
        return;
      }

      // 2. 语音去抖调度 (< 300ms 快速连续切换只播最后一个)
      const now = performance.now();
      scheduler.schedule(pointId, now, (targetPid, seq) => {
        // 停止之前的语音
        stopActiveVoice();
        const session = voiceSessionId;

        // 音效后延时 180ms 播放语音
        voiceTimer = setTimeout(async () => {
          voiceTimer = null;
          if (!scheduler.isCurrent(seq) || session !== voiceSessionId) return;

          const m = await loadManifest();
          if (!m) return;

          const pInfo = m.points[targetPid];
          if (!pInfo) return;

          if (announceOptions?.meridianIntro) {
            const mInfo = m.meridians[point.meridianId];
            if (mInfo) {
              // 播经脉介绍
              await playVoiceClip(mInfo.file, session);
              if (!scheduler.isCurrent(seq) || session !== voiceSessionId) return;

              // 结束后间隔 250ms 再播穴位
              await new Promise<void>((r) => {
                voiceTimer = setTimeout(r, MERIDIAN_POINT_GAP_MS);
              });
              if (!scheduler.isCurrent(seq) || session !== voiceSessionId) return;
            }
          }

          // 播穴位
          await playVoiceClip(pInfo.file, session);
        }, CHIME_VOICE_DELAY_MS);
      });
    },

    preload(pointIds: readonly string[]) {
      if (!isUnlocked || !audioCtx) return;
      loadManifest().then((m) => {
        if (!m) return;
        for (const pid of pointIds) {
          const item = m.points[pid];
          if (item) {
            fetchAndDecodeAudio(item.file).catch(() => null);
          }
        }
      });
    },

    // 路线页语音段：流程同 announcePoint，固定宫音作为音效，清单 clips 缺项时只播音效
    announceClip(clipId: string) {
      if (!isUnlocked || !audioCtx) {
        // 未 unlock 前静默忽略
        return;
      }

      // 1. 音效：固定宫音（土）
      playChime(PITCH_ELEMENT.earth ?? 261.63);

      if (!settings.voice || settings.muted) {
        stopActiveVoice();
        scheduler.cancel();
        return;
      }

      // 2. 语音去抖：与穴位共用同一个 scheduler（300ms 内快速切换只播最后一段）
      const now = performance.now();
      scheduler.schedule(`clip:${clipId}`, now, (_key, seq) => {
        stopActiveVoice();
        const session = voiceSessionId;

        // 音效后延时 180ms 播放语音
        voiceTimer = setTimeout(async () => {
          voiceTimer = null;
          if (!scheduler.isCurrent(seq) || session !== voiceSessionId) return;

          const m = await loadManifest();
          if (!m) return;

          // 不播经脉介绍：路线页只有这一段语音
          const info = m.clips?.[clipId];
          if (!info) return;

          await playVoiceClip(info.file, session);
        }, CHIME_VOICE_DELAY_MS);
      });
    },

    preloadClips(clipIds: readonly string[]) {
      if (!isUnlocked || !audioCtx) return;
      loadManifest().then((m) => {
        if (!m?.clips) return;
        for (const clipId of clipIds) {
          const item = m.clips[clipId];
          if (item) {
            fetchAndDecodeAudio(item.file).catch(() => null);
          }
        }
      });
    },

    stop() {
      stopActiveVoice();
      scheduler.cancel();
    },

    dispose() {
      stopActiveVoice();
      scheduler.cancel();
      audioBufferCache.clear();
      manifest = null;
      manifestPromise = null;

      if (audioCtx && audioCtx.state !== 'closed') {
        audioCtx.close().catch(() => null);
      }
      audioCtx = null;
      isUnlocked = false;
    },
  };
}
