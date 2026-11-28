import type { TrackKey } from '../types/track'

export interface PlaybackAdapter {
  play(track: TrackKey): Promise<void>
  pause(): Promise<void>
  seek?(positionMs: number): Promise<void>
  setVolume?(level: number): Promise<void> // Normalized to 0..1.
  dispose(): Promise<void>
}
