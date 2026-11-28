export interface TrackKey {
  readonly providerId: string
  readonly trackId: string
}

export interface Track extends TrackKey {
  readonly title: string
  readonly artist: string | null
  readonly album: string | null
  readonly durationMs: number | null
  readonly artwork: string | null
  readonly metadata: Readonly<Record<string, string | number | boolean | null>>
}

// A serialized pair stays unambiguous even when a provider uses URLs as IDs.
export function trackKey(track: TrackKey): string {
  return JSON.stringify([track.providerId, track.trackId])
}
