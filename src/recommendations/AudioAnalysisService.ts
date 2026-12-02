import type { LocalSource } from '../library/TrackLibrary'
import { currentIdentity } from '../services/localFile'
import type { Track } from '../types/track'
import type { RecommendationCache } from './RecommendationCache'
import type { AcousticFeatures } from './acousticFeatures'

interface AudioInput {
  source: LocalSource
  identity: string
  version: string
}

export class AudioAnalysisService {
  private pending = Promise.resolve()

  constructor(private readonly cache: RecommendationCache,
    private readonly source: (track: Track) => LocalSource | null,
    private readonly decode: (source: LocalSource, identity: string) => Promise<AcousticFeatures | null>,
    private readonly maxBytes: number) {}

  async input(track: Track): Promise<AudioInput | null> {
    const source = this.source(track)
    if (!source || (track.durationMs !== null && track.durationMs > 20 * 60_000)) return null
    try {
      const identity = await currentIdentity(source.path)
      if (source.identity && source.identity !== identity) return null
      if (Number(identity.split(':')[2]) > this.maxBytes) return null
      return { source, identity, version: 'pcm-v1:' + (source.fingerprint ?? identity) }
    } catch { return null }
  }

  cached(track: Track, input: AudioInput) { return this.cache.feature(track, input.version) }

  async analyze(track: Track, input: AudioInput, signal: AbortSignal) {
    const task = this.pending.then(async () => {
      signal.throwIfAborted()
      const known = this.cached(track, input)
      if (known) return known.features
      try {
        const features = await this.decode(input.source, input.identity)
        if (!signal.aborted && (await this.input(track))?.version === input.version) this.cache.saveFeature(track, input.version, features)
        return features
      } catch { return null }
    })
    this.pending = task.then(() => {}, () => {})
    return task
  }
}
