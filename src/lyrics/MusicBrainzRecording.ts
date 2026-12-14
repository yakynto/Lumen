import { evaluateLyrics, type LyricsCandidate } from './LyricsCandidates'
import { boundedText, LyricsNetwork, type LyricsRequest } from './LyricsNetwork'
import type { LyricsTrackSignature } from './LyricsProvider'

interface Recording {
  id?: string
  title?: string
  length?: number
  'artist-credit'?: Array<{ name?: string; joinphrase?: string }>
}

export class MusicBrainzRecording {
  private readonly network: LyricsNetwork
  private readonly cache = new Map<string, { until: number; values: Recording[] }>()
  private nextRequest = 0

  constructor(request: LyricsRequest, version: string) {
    this.network = new LyricsNetwork(request, { Accept: 'application/json',
      'User-Agent': `Lumen/${version} (https://github.com/yakynto/Lumen)` })
  }

  async resolve(track: LyricsTrackSignature, signal: AbortSignal) {
    const mbid = track.identifiers?.musicbrainz
    const resource = mbid ? `recording/${mbid}` : track.isrc ? `isrc/${track.isrc}` : null
    if (!resource || !track.durationSeconds) return null
    const cached = this.cache.get(resource)
    let values = cached && cached.until > Date.now() ? cached.values : null
    if (!values) {
      if (Date.now() < this.nextRequest) return null
      this.nextRequest = Date.now() + 1100
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(2400)])
      const url = new URL(`https://musicbrainz.org/ws/2/${resource}`)
      url.search = 'inc=artist-credits&fmt=json'
      try {
        const response = await this.network.get(url, deadline)
        if (response.status !== 404 && !response.ok) return null
        const data = (response.status === 404 ? {} : JSON.parse(await boundedText(response, 256 * 1024))) as Recording & {
          recordings?: Recording[]
        }
        values = mbid ? data.id === mbid ? [data] : [] : Array.isArray(data.recordings) ? data.recordings.slice(0, 10) : []
        this.cache.set(resource, { values, until: Date.now() + 60 * 60_000 })
        if (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value!)
      } catch {
        signal.throwIfAborted()
        return null
      }
    }
    const variants = values.flatMap(item => {
      const artist = Array.isArray(item['artist-credit']) ? item['artist-credit'].map(credit =>
        (credit.name ?? '') + (credit.joinphrase ?? '')).join('').trim() : ''
      if (!artist || !item.title || typeof item.length !== 'number' || Math.abs(item.length / 1000 - track.durationSeconds) > 2) return []
      const alias: LyricsCandidate = { key: '', title: item.title, artist, durationSeconds: item.length / 1000, album: track.album,
        match: { status: 'instrumental' } }
      return evaluateLyrics(track, alias, false) ? [{ title: item.title, artist }] : []
    })
    return variants.length === 1 ? variants[0] ?? null : null
  }
}
