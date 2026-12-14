import type { LyricsMatch } from '../types/lyrics'
import { normalizeLyricsTag, type LyricsProvider, type LyricsTrackSignature } from './LyricsProvider'
import { parseLrc } from './lrc'
import { parseWordLyricsFile } from './lyricsFile'
import { evaluateLyrics, lyricsSearchQueries, type LyricsCandidate } from './LyricsCandidates'
import { boundedText, LyricsNetwork, type LyricsRequest } from './LyricsNetwork'
import { setTimeout as delay } from 'node:timers/promises'
import type { MusicBrainzRecording } from './MusicBrainzRecording'

function matches(track: LyricsTrackSignature, value: Record<string, unknown>) {
  const same = (actual: unknown, expected: string) =>
    typeof actual === 'string' && normalizeLyricsTag(actual) === normalizeLyricsTag(expected)
  // Keep the full credit and title, including cover, remix and speed-variant qualifiers.
  return same(value.trackName, track.title) && same(value.artistName, track.artist) &&
    (track.album === null || same(value.albumName, track.album)) &&
    typeof value.duration === 'number' && Math.abs(value.duration - track.durationSeconds) <= 2
}

export class LrclibProvider implements LyricsProvider {
  readonly id = 'lrclib'
  readonly name = 'LRCLIB'
  readonly cache = 'session' as const
  readonly prefetch = false
  private readonly network: LyricsNetwork

  constructor(request: LyricsRequest, version: string, private readonly recordings?: MusicBrainzRecording) {
    this.network = new LyricsNetwork(request, { Accept: 'application/json', 'User-Agent': `Lumen/${version} (https://github.com/yakynto/Lumen)`,
      'Lrclib-Client': `Lumen/${version} (https://github.com/yakynto/Lumen)` })
  }

  private async exact(track: LyricsTrackSignature, signal?: AbortSignal) {
    const url = new URL('https://lrclib.net/api/get')
    url.searchParams.set('track_name', track.title)
    url.searchParams.set('artist_name', track.artist)
    url.searchParams.set('duration', String(track.durationSeconds))
    if (track.album !== null) url.searchParams.set('album_name', track.album)
    return this.json(url, signal)
  }

  private async json(url: URL, signal?: AbortSignal): Promise<unknown> {
    const response = await this.network.get(url, signal)
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`LRCLIB HTTP ${response.status}`)
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('Content-Type') ?? '')) {
      throw new Error('Invalid LRCLIB content type')
    }
    return JSON.parse(await boundedText(response, 2 * 1024 * 1024))
  }

  private candidate(value: unknown): LyricsCandidate | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const record = value as Record<string, unknown>
    const { trackName, artistName, duration, albumName, id } = record
    if (typeof trackName !== 'string' || typeof artistName !== 'string' || typeof duration !== 'number' ||
      duration <= 0 || !Number.isFinite(duration) || typeof record.instrumental !== 'boolean') return null
    let match: LyricsCandidate['match'] | undefined = record.instrumental ? { status: 'instrumental' } : undefined
    if (record.hasWordSync === true && typeof record.lyricsfile === 'string') {
      match ??= parseWordLyricsFile(record.lyricsfile, duration * 1000) ?? undefined
    }
    if (typeof record.syncedLyrics === 'string' && record.syncedLyrics.length < 256 * 1024) {
      const synced = parseLrc(record.syncedLyrics)
      if (synced && synced.lines.every(line => line.timeMs - synced.fileOffsetMs <= duration * 1000 + 2000 &&
          (line.words ?? []).every(word => word.endMs - synced.fileOffsetMs <= duration * 1000 + 2000))) match ??= synced
    }
    const text = typeof record.plainLyrics === 'string' ? record.plainLyrics.trim() : ''
    if (text && text.length < 256 * 1024) match ??= { status: 'plain', text }
    return match ? { key: Number.isSafeInteger(id) ? String(id) : JSON.stringify([trackName, artistName, albumName, duration]),
      ...(Number.isSafeInteger(id) ? { identifiers: { lrclib: String(id) } } : {}),
      title: trackName, artist: artistName, durationSeconds: duration, album: typeof albumName === 'string' ? albumName : null,
      match, url: 'https://lrclib.net/' } : null
  }

  async find(track: LyricsTrackSignature, signal?: AbortSignal): Promise<LyricsMatch> {
    const value = await this.exact(track, signal)
    return value && matches(track, value as Record<string, unknown>) ? this.candidate(value)?.match ??
      { status: 'not-found' } : { status: 'not-found' }
  }

  async search(track: LyricsTrackSignature, signal: AbortSignal, alternatives: boolean): Promise<LyricsCandidate[]> {
    const candidates = new Map<string, LyricsCandidate>()
    const add = (value: unknown) => {
      const candidate = this.candidate(value)
      if (candidate) candidates.set(candidate.key, candidate)
    }
    let firstError: unknown
    const id = track.identifiers?.lrclib
    if (id && /^\d{1,15}$/.test(id)) {
      try {
        const record = this.candidate(await this.json(new URL('https://lrclib.net/api/get/' + id), signal))
        const evaluation = record?.key === id ? evaluateLyrics(track, record, false) : null
        if (record && evaluation) {
          candidates.set(record.key, record)
          if (evaluation.match.status === 'synced' && evaluation.score >= 93 && !alternatives) return [record]
        }
      } catch (error) {
        signal.throwIfAborted()
        firstError = error
      }
    }
    if (track.durationSeconds) {
      try { add(await this.exact(track, signal)) } catch (error) { firstError = error }
    }
    const first = [...candidates.values()].some(candidate => {
      const evaluation = evaluateLyrics(track, candidate, false)
      return evaluation && evaluation.score >= 93 && evaluation.match.status === 'synced'
    })
    if (first && !alternatives) return [...candidates.values()]
    const queries = lyricsSearchQueries(track)
    const canonical = firstError ? null : await this.recordings?.resolve(track, signal).catch(error => {
      if (!candidates.size) throw error
      return null
    })
    if (canonical && !queries.some(query => query.title === canonical.title && query.artist === canonical.artist)) queries.splice(1, 0, canonical)
    for (const query of queries.slice(0, 3)) {
      if (firstError instanceof Error && /429|temporarily unavailable/i.test(firstError.message)) break
      if (signal.aborted) { firstError ??= signal.reason; break }
      try { await delay(220, undefined, { signal }) } catch (error) { firstError ??= error; break }
      const url = new URL('https://lrclib.net/api/search')
      url.searchParams.set('track_name', query.title)
      url.searchParams.set('artist_name', query.artist)
      try {
        const values = await this.json(url, signal)
        if (Array.isArray(values)) for (const value of values.slice(0, 20)) add(value)
        firstError = undefined
      } catch (error) { firstError ??= error; break }
      if (candidates.size && [...candidates.values()].some(candidate => {
        const evaluation = evaluateLyrics(track, candidate, false)
        return evaluation && evaluation.match.status === 'synced'
      })) break
    }
    if (firstError && !candidates.size) throw firstError
    return [...candidates.values()]
  }
}
