import type { TrackKey } from '../types/track'
import type { PlaybackRate } from '../types/playbackSpeed'

export interface PlaybackAdapter {
  play(track: TrackKey, positionMs?: number): Promise<void>
  resume(): Promise<void>
  pause(): Promise<void>
  seek?(positionMs: number): Promise<void>
  setVolume?(level: number): Promise<void> // Normalized to 0..1.
  setMuted?(value: boolean): void | Promise<void>
  setSpeed?(rate: PlaybackRate, preservePitch: boolean): void
  // Invalidate pending commands. Resolve only once this session can no longer produce sound.
  dispose(): Promise<void>
}

export type PlaybackEvent =
  | { type: 'time'; position: number; duration: number; sample?: false; discontinuity?: true }
  | { type: 'playing' | 'externalPlay' | 'paused' | 'buffering' | 'ended' }
  | { type: 'error'; message: string }
