import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { LyricsPreferences, LyricsSourceStatus, LyricsVariant } from '../types/lyrics'
import type { Track } from '../types/track'
import { evaluateLyrics, timingOf, type AvailableLyrics, type LyricsCandidate } from './LyricsCandidates'
import type { LyricsProvider, LyricsTrackSignature } from './LyricsProvider'

export interface LyricsCatalog extends Pick<LyricsProvider, 'id' | 'name'> {
  readonly cache: 'session' | 'allowed'
  readonly prefetch: boolean
  appliesTo?(input: LyricsTrackSignature): boolean
  search(input: LyricsTrackSignature, signal: AbortSignal, alternatives: boolean): Promise<LyricsCandidate[]>
}

export interface LocalLyricsCatalog extends Pick<LyricsProvider<Track, LyricsCandidate[]>, 'id' | 'name' | 'find'> {}

export interface RankedLyrics {
  variant: LyricsVariant
  match: AvailableLyrics
}

interface SearchOutcome {
  candidates: RankedLyrics[]
  failed: boolean
}

const missTtl = 18 * 60 * 60_000
const hitTtl = 60 * 60_000
const limit = 2
const rank = { instrumental: 0, plain: 1, line: 2, word: 3, syllable: 4 }
export function rankLyrics(candidates: RankedLyrics[], preferences: LyricsPreferences) {
  const timing = (item: RankedLyrics) => {
    const level = rank[item.variant.timing]
    return preferences.preferSynced ? preferences.preferWord ? level : Math.min(level, 2) : 0
  }
  const count = (match: AvailableLyrics) => match.status === 'synced' ? match.lines.filter(line => line.text).length :
    match.status === 'plain' ? match.text.split('\n').filter(Boolean).length : 0
  return candidates.sort((a, b) => b.variant.score - a.variant.score ||
    timing(b) - timing(a) || preferences.sourceOrder.indexOf(a.variant.provider as never) -
      preferences.sourceOrder.indexOf(b.variant.provider as never) || count(b.match) - count(a.match))
}

export function ranked(provider: string, source: string, candidate: LyricsCandidate, score: number,
  match = candidate.match, original = false, preview = false, editable = false): RankedLyrics {
  const id = provider + ':' + createHash('sha256').update(candidate.key).digest('hex').slice(0, 24) +
    (original ? ':original' : '')
  const translation = match.status === 'synced' && match.lines.some(line => !!line.translation)
  const excerpt = match.status === 'plain' ? match.text : match.status === 'synced' ?
    match.lines.filter(line => line.text).slice(0, 4).map(line => line.text).join('\n') : ''
  return { match, variant: { id, provider, source, title: candidate.title, artist: candidate.artist,
    durationSeconds: candidate.durationSeconds, timing: timingOf(match), score, translation,
    ...(candidate.url ? { url: candidate.url } : {}), ...(candidate.credit ? { credit: candidate.credit } : {}),
    ...(original ? { original } : {}), ...(preview && excerpt ? { preview: excerpt.slice(0, 360) } : {}), ...(editable ? { editable } : {}),
  } }
}

export class LyricsProviderManager {
  private readonly health = new Map<string, LyricsSourceStatus['availability']>()
  private readonly memory = new Map<string, { expires: number; candidates: LyricsCandidate[] }>()
  private active = 0
  private readonly waiting = new Set<() => void>()
  private generation = 0

  constructor(private readonly db: DatabaseSync, private readonly providers: readonly LyricsCatalog[],
    private readonly local: readonly LocalLyricsCatalog[] = [], private readonly now = Date.now) {}

  statuses(): LyricsSourceStatus[] {
    return [...this.providers, ...this.local].map(({ id }) => ({ id, availability: this.health.get(id) ?? 'unknown' }))
  }

  clear() {
    this.generation++
    this.memory.clear()
    this.db.prepare('DELETE FROM lyrics_provider_cache').run()
  }

  private async slot<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
    signal.throwIfAborted()
    if (this.active >= limit) await new Promise<void>((resolve, reject) => {
      const cleanup = () => { this.waiting.delete(wake); signal.removeEventListener('abort', abort) }
      const abort = () => { cleanup(); reject(signal.reason) }
      const wake = () => { cleanup(); this.active++; resolve() }
      this.waiting.add(wake)
      signal.addEventListener('abort', abort, { once: true })
    })
    else this.active++
    try { signal.throwIfAborted(); return await run() }
    finally { this.active--; this.waiting.values().next().value?.() }
  }

  async localCandidates(track: Track, preferences: LyricsPreferences, signal: AbortSignal) {
    if (track.providerId !== 'local') return []
    const enabled = this.local.filter(source => !preferences.disabledSources.includes(source.id as never))
    const results = await Promise.all(enabled.map(async source => {
      try {
        const values = await source.find(track, signal)
        this.health.set(source.id, 'available')
        return values.map(item => ranked(source.id, source.name, item, 99, item.match, false, true, true))
      } catch {
        if (!signal.aborted) this.health.set(source.id, 'unavailable')
        return []
      }
    }))
    return results.flat()
  }

  async search(track: LyricsTrackSignature, preferences: LyricsPreferences, signal: AbortSignal,
    options: { retry: boolean; alternatives: boolean; prefetch: boolean }): Promise<SearchOutcome> {
    const sources = this.providers.filter(source => !preferences.disabledSources.some(id => id === source.id) &&
      source.appliesTo?.(track) !== false)
      .sort((a, b) => preferences.sourceOrder.indexOf(a.id as never) - preferences.sourceOrder.indexOf(b.id as never))
    const enabled = (preferences.multiSource ? sources : sources.slice(0, 1))
      .filter(source => !options.prefetch || source.prefetch)
    const results = await Promise.all(enabled.map(async source => {
      try {
        const values = await this.load(source, track, signal, options)
        return values.flatMap(candidate => {
          const evaluation = evaluateLyrics(track, candidate)
          return evaluation ? [ranked(source.id, source.name, candidate, evaluation.score, evaluation.match,
            evaluation.original, source.cache === 'allowed')] : []
        })
      } catch (error) {
        if (!signal.aborted) this.health.set(source.id, /HTTP 429|temporarily unavailable/i.test(String(error)) ?
          'limited' : 'unavailable')
        return null
      }
    }))
    return { candidates: rankLyrics(results.flatMap(result => result ?? []), preferences),
      failed: results.some(result => result === null) }
  }

  private async load(source: LyricsCatalog, track: LyricsTrackSignature, signal: AbortSignal,
    { retry, alternatives }: { retry: boolean; alternatives: boolean }) {
    const key = createHash('sha256').update(JSON.stringify([track, alternatives])).digest('hex')
    const memoryKey = source.id + ':' + key
    const time = this.now()
    if (!retry) {
      const hit = this.memory.get(memoryKey)
      if (hit && hit.expires > time) return hit.candidates
      const cached = this.db.prepare('SELECT data FROM lyrics_provider_cache WHERE source=? AND signature=? AND expires_at>?')
        .get(source.id, key, time)
      if (typeof cached?.data === 'string') return JSON.parse(cached.data) as LyricsCandidate[]
    }
    const generation = this.generation
    const values = await this.slot(signal, () => source.search(track,
      AbortSignal.any([signal, AbortSignal.timeout(9000)]), alternatives))
    signal.throwIfAborted()
    const unique = [...new Map(values.slice(0, 20).map(value => [value.key, value])).values()]
      .filter(candidate => evaluateLyrics(track, candidate) !== null)
    if (generation !== this.generation) return unique
    this.health.set(source.id, 'available')
    const searched = this.now()
    const expires = searched + (unique.length ? hitTtl : missTtl)
    if (!unique.length || source.cache === 'allowed') {
      this.db.prepare('DELETE FROM lyrics_provider_cache WHERE expires_at<=?').run(searched)
      this.db.prepare(`INSERT INTO lyrics_provider_cache(source,signature,data,searched_at,expires_at) VALUES (?,?,?,?,?)
        ON CONFLICT(source,signature) DO UPDATE SET data=excluded.data,searched_at=excluded.searched_at,expires_at=excluded.expires_at`)
        .run(source.id, key, JSON.stringify(unique), searched, expires)
    }
    this.memory.delete(memoryKey)
    this.memory.set(memoryKey, { candidates: unique, expires })
    if (this.memory.size > 64) this.memory.delete(this.memory.keys().next().value!)
    return unique
  }
}
