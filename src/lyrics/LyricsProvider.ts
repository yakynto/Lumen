import type { LyricsMatch } from '../types/lyrics'

export interface LyricsTrackSignature {
  title: string
  artist: string
  album: string | null
  durationSeconds: number
  isrc?: string
  identifiers?: Record<string, string>
}

export interface LyricsProvider<Input = LyricsTrackSignature, Result = LyricsMatch> {
  readonly id: string
  readonly name: string
  find(input: Input, signal?: AbortSignal): Promise<Result>
}

export function normalizeLyricsTag(value: string) {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase()
}
