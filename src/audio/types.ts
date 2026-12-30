import type { AtlasData } from '../types.ts';

export interface AudioSettings {
  /** 总静音 */
  muted: boolean;
  /** 切穴音效 */
  chime: boolean;
  /** 语音播报 */
  voice: boolean;
  /** 0–1 */
  volume: number;
}

export interface AudioEngine {
  /** 必须在用户手势回调内调用一次，解锁 AudioContext */
  unlock(): Promise<void>;
  configure(settings: AudioSettings): void;
  /** 切穴：先音效，再念穴名；meridianIntro=true 且清单含该经介绍时先播介绍 */
  announcePoint(pointId: string, options?: { meridianIntro?: boolean }): void;
  /** 预取接下来可能播报的语音 */
  preload(pointIds: readonly string[]): void;
  /** 路线页：先音效（固定宫音），再念语音清单 clips 区的一段；清单里没有这一段时只有音效 */
  announceClip(clipId: string): void;
  /** 路线页：预取 clips 区的语音 */
  preloadClips(clipIds: readonly string[]): void;
  /** 立即停止正在播放的语音 */
  stop(): void;
  dispose(): void;
}

export interface CreateAudioOptions {
  data: AtlasData;
  /** 语音目录 URL，内含 manifest.json */
  voiceBaseUrl: string;
  settings: AudioSettings;
}
