// 循经纯状态机（迁移自 meridian-atlas/src/tour/tour.ts）。

export const MIN_DURATION_SECONDS = 2;
export const MAX_DURATION_SECONDS = 60;
export const DEFAULT_DURATION_SECONDS = 8;
export const DURATION_PRESETS = [5, 8, 15] as const;

export type TourStatus = 'idle' | 'playing' | 'paused' | 'completed';

export interface TourState {
  index: number;
  status: TourStatus;
  durationSeconds: number;
  remainingMs: number;
}

export type TourAction =
  | { type: 'PLAY' }
  | { type: 'PAUSE' }
  | { type: 'RESET' }
  | { type: 'NEXT' }
  | { type: 'PREVIOUS' }
  | { type: 'SEEK'; index: number }
  | { type: 'TICK'; elapsedMs: number }
  | { type: 'SET_DURATION'; seconds: number };

export function clampDuration(seconds: unknown): number {
  const value = Math.round(Number(seconds));
  if (!Number.isFinite(value)) return DEFAULT_DURATION_SECONDS;
  return Math.min(MAX_DURATION_SECONDS, Math.max(MIN_DURATION_SECONDS, value));
}

export function createTourState(durationSeconds: number = DEFAULT_DURATION_SECONDS): TourState {
  const duration = clampDuration(durationSeconds);
  return { index: 0, status: 'idle', durationSeconds: duration, remainingMs: duration * 1000 };
}

export function updateTour(state: TourState, action: TourAction, totalStops: number): TourState {
  if (!Number.isInteger(totalStops) || totalStops < 1) return state;
  const clampIndex = (idx: number) => Math.min(totalStops - 1, Math.max(0, idx));
  const full = state.durationSeconds * 1000;

  switch (action.type) {
    case 'PLAY':
      if (state.status === 'completed') return { ...state, index: 0, status: 'playing', remainingMs: full };
      if (state.status === 'idle' || state.status === 'paused') return { ...state, status: 'playing' };
      return state;
    case 'PAUSE':
      return state.status === 'playing' ? { ...state, status: 'paused' } : state;
    case 'RESET':
      return { ...state, index: 0, status: 'idle', remainingMs: full };
    case 'NEXT':
      return { ...state, index: clampIndex(state.index + 1), status: 'paused', remainingMs: full };
    case 'PREVIOUS':
      return { ...state, index: clampIndex(state.index - 1), status: 'paused', remainingMs: full };
    case 'SEEK':
      return { ...state, index: clampIndex(action.index), status: 'paused', remainingMs: full };
    case 'TICK': {
      if (state.status !== 'playing') return state;
      const remainingMs = state.remainingMs - Math.max(0, Number(action.elapsedMs) || 0);
      if (remainingMs > 0) return { ...state, remainingMs };
      if (state.index >= totalStops - 1) return { ...state, status: 'completed', remainingMs: 0 };
      return { ...state, index: state.index + 1, remainingMs: full };
    }
    case 'SET_DURATION': {
      const durationSeconds = clampDuration(action.seconds);
      if (state.status === 'completed') return { ...state, durationSeconds };
      return { ...state, durationSeconds, remainingMs: durationSeconds * 1000 };
    }
  }
}

export function ringFraction(remainingMs: number, durationSeconds: number): number {
  const total = Math.max(1, durationSeconds * 1000);
  return Math.max(0, Math.min(1, remainingMs / total));
}
