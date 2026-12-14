import type { DatabaseSync } from 'node:sqlite'
import { trackKey, type Track, type TrackKey } from '../types/track'
import { lyricsDefaults, type LyricsFormat, type LyricsImportResult, type LyricsLine, type LyricsLookupOptions,
  type LyricsManualQuery, type LyricsPreferences, type LyricsResult } from '../types/lyrics'
import { parseLyricsFormat } from './LyricsFormats'
import { normalizeLyricsTag, type LyricsProvider, type LyricsTrackSignature } from './LyricsProvider'
import { LyricsProviderManager, rankLyrics, ranked, type RankedLyrics } from './LyricsProviderManager'
import type { RecordingInfo } from '../types/metadata'
import { lyricsEdition, withoutTiming } from './LyricsCandidates'

const minute = 60_000

type Lookup = LyricsResult['match']

function timingCompatible(raw: string, title: string) {
  const edition = lyricsEdition(raw)
  if (edition !== lyricsEdition(title)) return false
  if (!/(remix|cover|edit)/.test(edition)) return true
  const qualifiers = (value: string) => [...value.matchAll(/[(\[]([^()[\]]+)[)\]]/gu)]
    .map(match => match[1]!).filter(note => lyricsEdition(note)).map(normalizeLyricsTag).join()
  return qualifiers(raw) === qualifiers(title)
}

function signatureFor(track: Track, mediaDurationMs: number | null): LyricsTrackSignature | null {
  const durationSeconds = (mediaDurationMs ?? track.durationMs ?? 0) / 1000
  const title = track.title.trim()
  const artistCredit = track.providerId === 'soundcloud' && track.metadata.artistCredit
  const artist = (typeof artistCredit === 'string' && artistCredit.trim() || track.artist?.trim()) ?? ''
  if (!title || !artist || !Number.isFinite(durationSeconds) || durationSeconds < 0 || durationSeconds > 3600) return null
  const isrc = typeof track.metadata.isrc === 'string' ? track.metadata.isrc.toUpperCase().replace(/-/g, '') : ''
  const musicbrainz = typeof track.metadata.musicbrainzRecording === 'string' ? track.metadata.musicbrainzRecording.toLowerCase() : ''
  const identifiers: Record<string, string> = {}
  if (typeof track.metadata.lrclibId === 'string' && /^\d{1,15}$/.test(track.metadata.lrclibId)) {
    identifiers.lrclib = track.metadata.lrclibId
  }
  if (/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(musicbrainz)) identifiers.musicbrainz = musicbrainz
  if (track.providerId === 'soundcloud' && /^\d+$/.test(track.trackId)) identifiers.soundcloud = track.trackId
  return { title, artist, album: track.album?.trim() || (typeof track.metadata.albumTitle === 'string' ? track.metadata.albumTitle : null), durationSeconds,
    ...(/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc) ? { isrc } : {}),
    ...(Object.keys(identifiers).length ? { identifiers } : {}) }
}

export class LyricsService {
  private readonly session = new Map<string, { match: Lookup; expires: number }>()
  private readonly pending = new Map<string, Promise<Lookup>>()
  private cacheGeneration = 0
  private readonly manager?: LyricsProviderManager
  private readonly provider?: LyricsProvider
  private foreground: { track: string; metadataKey: string | undefined; abort: AbortController; generation: number } | undefined
  private background: { track: string; metadataKey: string | undefined; abort: AbortController; generation: number } | undefined
  private requestGeneration = 0
  private readonly catalogRequests = new Map<string, Promise<LyricsResult>>()
  private readonly offered = new Map<string, Map<string, { entry: RankedLyrics; query: LyricsManualQuery | undefined }>>()

  constructor(private readonly db: DatabaseSync, source: LyricsProvider | LyricsProviderManager, private readonly now = Date.now,
    private readonly metadata?: (track: Track) => RecordingInfo | undefined) {
    if (source instanceof LyricsProviderManager) this.manager = source
    else this.provider = source
  }

  private local(track: TrackKey) {
    const row = this.db.prepare('SELECT offset_ms,format,content FROM track_lyrics WHERE provider_id=? AND track_id=?')
      .get(track.providerId, track.trackId)
    const saved = this.db.prepare('SELECT data FROM lyrics_personal WHERE provider_id=? AND track_id=?')
      .get(track.providerId, track.trackId)?.data
    const content = typeof saved === 'string' ? JSON.parse(saved) as ReturnType<typeof parseLyricsFormat> :
      typeof row?.content === 'string' && (row.format === 'lrc' || row.format === 'txt') ?
        parseLyricsFormat(row.format, row.content) : null
    return { content, offsetMs: Number(row?.offset_ms ?? 0) }
  }

  hasImport(track: TrackKey) { return this.local(track).content !== null }

  recognition(track: TrackKey): LyricsResult | null {
    const row = this.db.prepare(`SELECT r.language, r.lines, coalesce(t.offset_ms, 0) AS offset_ms
      FROM lyrics_recognition r JOIN local_sources s USING (provider_id, track_id)
      LEFT JOIN track_lyrics t USING (provider_id, track_id)
      WHERE r.provider_id=? AND r.track_id=? AND r.file_identity=s.file_identity`)
      .get(track.providerId, track.trackId)
    return row ? { match: { status: 'synced', lines: JSON.parse(String(row.lines)) as LyricsLine[], fileOffsetMs: 0 },
      source: null, offsetMs: this.offset(track, 'recognition', Number(row.offset_ms)), recognition: { language: String(row.language) } } : null
  }

  saveRecognition(track: TrackKey, identity: string, lines: LyricsLine[], language: string) {
    this.db.prepare(`INSERT INTO lyrics_recognition(provider_id,track_id,file_identity,lines,language) VALUES (?,?,?,?,?)
      ON CONFLICT(provider_id,track_id) DO UPDATE SET file_identity=excluded.file_identity,lines=excluded.lines,language=excluded.language`)
      .run(track.providerId, track.trackId, identity, JSON.stringify(lines), language)
  }

  saveImport(track: TrackKey, format: LyricsFormat, content: string): LyricsImportResult {
    const match = parseLyricsFormat(format, content)
    if (!match) return { status: 'invalid' }
    if (this.manager || format !== 'lrc' && format !== 'txt') {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db.prepare(`INSERT INTO lyrics_personal(provider_id,track_id,data) VALUES (?,?,?)
          ON CONFLICT(provider_id,track_id) DO UPDATE SET data=excluded.data`)
          .run(track.providerId, track.trackId, JSON.stringify(match))
        this.pin(track, 'personal')
        this.db.exec('COMMIT')
      } catch (error) {
        this.db.exec('ROLLBACK')
        throw error
      }
      const personal = this.personalVariant('title' in track ? track as Track :
        { ...track, title: '', artist: null, album: null, durationMs: null, artwork: null, metadata: {} }, match)
      const offered = this.offered.get(trackKey(track))
      offered?.set('personal', { entry: personal, query: undefined })
      return { status: 'imported', lyrics: this.variantResult(track, personal, [personal.variant], true) }
    }
    const row = this.db.prepare(`INSERT INTO track_lyrics(provider_id,track_id,format,content) VALUES (?,?,?,?)
      ON CONFLICT(provider_id,track_id) DO UPDATE SET format=excluded.format,content=excluded.content
      RETURNING offset_ms`).get(track.providerId, track.trackId, format, content)
    return { status: 'imported', lyrics: { match, source: null, offsetMs: Number(row!.offset_ms) } }
  }

  setOffset(track: TrackKey, offsetMs: number, variant?: string): void {
    if (variant) {
      if (variant !== 'recognition' && variant !== 'personal' && !this.offered.get(trackKey(track))?.has(variant)) {
        throw new Error('Unknown lyrics variant')
      }
      this.db.prepare(`INSERT INTO lyrics_variant_preferences(provider_id,track_id,variant,offset_ms) VALUES (?,?,?,?)
        ON CONFLICT(provider_id,track_id,variant) DO UPDATE SET offset_ms=excluded.offset_ms`)
        .run(track.providerId, track.trackId, variant, offsetMs)
      return
    }
    this.db.prepare(`INSERT INTO track_lyrics(provider_id,track_id,offset_ms) VALUES (?,?,?)
      ON CONFLICT(provider_id,track_id) DO UPDATE SET offset_ms=excluded.offset_ms`)
      .run(track.providerId, track.trackId, offsetMs)
  }

  clearCache() {
    this.db.prepare('DELETE FROM lyrics_lookup_cache').run()
    this.cacheGeneration++
    this.session.clear()
    this.pending.clear()
    this.manager?.clear()
    this.foreground?.abort.abort()
    this.background?.abort.abort()
    this.foreground = this.background = undefined
    this.catalogRequests.clear()
    this.offered.clear()
  }

  async lookup(track: Track, mediaDurationMs: number | null, retry = false,
    preferences: boolean | LyricsPreferences = true, options: LyricsLookupOptions = {}): Promise<LyricsResult> {
    const autoSearch = typeof preferences === 'boolean' ? preferences : preferences.autoSearch
    if (this.manager) return this.catalogLookup(track, mediaDurationMs, retry,
      typeof preferences === 'boolean' ? { ...lyricsDefaults, autoSearch } : preferences, options)
    const local = this.local(track)
    if (local.content) return { match: local.content, source: null, offsetMs: local.offsetMs }
    const recognized = this.recognition(track)
    if (recognized) return recognized
    const signature = signatureFor(track, mediaDurationMs)
    if (!signature || (!autoSearch && !retry)) return { match: { status: 'not-found' }, source: null, offsetMs: local.offsetMs }

    const match = await this.remote(signature, retry)
    // An import or offset change may have completed while LRCLIB was answering.
    const latest = this.local(track)
    if (!latest.content) {
      const recognized = this.recognition(track)
      if (recognized) return recognized
    }
    return { match: latest.content ?? match, source: latest.content ? null : this.provider!.name, offsetMs: latest.offsetMs }
  }

  statuses() { return this.manager?.statuses() ?? [] }

  focus(track: TrackKey | null) {
    if (this.foreground && this.foreground.track !== (track ? trackKey(track) : null)) {
      this.foreground.abort.abort()
      this.foreground = undefined
    }
    if (!track && this.background) {
      this.background.abort.abort()
      this.background = undefined
    }
  }

  private offset(track: TrackKey, variant: string, fallback: number) {
    return Number(this.db.prepare(`SELECT offset_ms FROM lyrics_variant_preferences
      WHERE provider_id=? AND track_id=? AND variant=?`).get(track.providerId, track.trackId, variant)?.offset_ms ?? fallback)
  }

  private selection(track: TrackKey) {
    return this.db.prepare('SELECT variant,query FROM lyrics_selected_variant WHERE provider_id=? AND track_id=?')
      .get(track.providerId, track.trackId)
  }

  private pin(track: TrackKey, id: string, query?: LyricsManualQuery) {
    this.db.prepare(`INSERT INTO lyrics_selected_variant(provider_id,track_id,variant,query) VALUES (?,?,?,?)
      ON CONFLICT(provider_id,track_id) DO UPDATE SET variant=excluded.variant,query=excluded.query`)
      .run(track.providerId, track.trackId, id, query ? JSON.stringify(query) : null)
  }

  select(track: Track, id: string | null, preferences: LyricsPreferences): LyricsResult | Promise<LyricsResult> {
    if (id === null) {
      this.db.prepare('DELETE FROM lyrics_selected_variant WHERE provider_id=? AND track_id=?').run(track.providerId, track.trackId)
      return this.lookup(track, null, false, preferences)
    }
    const values = this.offered.get(trackKey(track))
    const selected = values?.get(id)
    if (!selected || preferences.disabledSources.includes(selected.entry.variant.provider as never)) throw new Error('Unknown lyrics variant')
    this.pin(track, id, selected.query)
    return this.variantResult(track, selected.entry, [...values!.values()].map(value => value.entry.variant), true)
  }

  sourceUrl(track: TrackKey, id: string) { return this.offered.get(trackKey(track))?.get(id)?.entry.variant.url }

  private variantResult(track: TrackKey, selected: RankedLyrics, variants: NonNullable<LyricsResult['variants']>, pinned: boolean): LyricsResult {
    return { match: selected.match, source: selected.variant.provider === 'personal' ? null : selected.variant.source,
      offsetMs: this.offset(track, selected.variant.id, this.local(track).offsetMs), variant: selected.variant, variants, pinned }
  }

  private catalogLookup(track: Track, duration: number | null, retry: boolean,
    preferences: LyricsPreferences, options: LyricsLookupOptions) {
    const identity = trackKey(track)
    const metadataKey = JSON.stringify(this.metadata?.(track))
    const prefetch = options.prefetch === true
    let active = prefetch ? this.background : this.foreground
    if (!active || active.track !== identity || active.metadataKey !== metadataKey) {
      active?.abort.abort()
      active = { track: identity, metadataKey, abort: new AbortController(), generation: ++this.requestGeneration }
      if (prefetch) this.background = active
      else this.foreground = active
    }
    const key = JSON.stringify([active.generation, identity, duration, retry, preferences, options])
    const existing = this.catalogRequests.get(key)
    if (existing) return existing
    const task = this.findCatalog(track, duration, retry, preferences, options, active.abort.signal).finally(() => {
      if (this.catalogRequests.get(key) === task) this.catalogRequests.delete(key)
    })
    this.catalogRequests.set(key, task)
    return task
  }

  private async findCatalog(track: Track, duration: number | null, retry: boolean, preferences: LyricsPreferences,
    { query, prefetch = false }: LyricsLookupOptions, signal: AbortSignal): Promise<LyricsResult> {
    const signature = signatureFor(track, duration)
    const origin = trackKey(track)
    const selection = this.selection(track)
    const savedQuery = typeof selection?.query === 'string' ? JSON.parse(selection.query) as LyricsManualQuery : undefined
    const searchQuery = query ?? savedQuery
    const pinnedOriginal = !query && typeof selection?.variant === 'string' && selection.variant.endsWith(':original')
    const info = !searchQuery && this.metadata?.(track)
    const refined = info ? signatureFor({ ...track, artist: info.artist, title: info.title, album: info.album ?? track.album,
      metadata: { ...track.metadata, artistCredit: [info.artist, ...(info.guests ?? [])].join(' feat. '),
        ...(info.isrc ? { isrc: info.isrc } : {}), ...(info.ids.lrclib ? { lrclibId: info.ids.lrclib } : {}),
        ...(info.ids.musicbrainz ? { musicbrainzRecording: info.ids.musicbrainz } : {}) } }, duration) : null
    const expected = searchQuery ? { ...searchQuery, album: null,
      durationSeconds: pinnedOriginal ? 0 : signature?.durationSeconds ?? 0 } : refined ?? signature
    const local = this.local(track)
    const none: LyricsResult = { match: { status: 'not-found' }, source: null, offsetMs: local.offsetMs }
    if (prefetch && (!preferences.prefetch || !preferences.autoSearch || local.content)) return none
    const own = local.content && this.personalVariant(track, local.content)
    const localCandidates = prefetch ? [] : await this.manager!.localCandidates(track, preferences, signal)
    signal.throwIfAborted()
    if (own) localCandidates.unshift(own)
    const keepPersonal = own && (!selection || selection.variant === own.variant.id)
    const partial = this.offered.get(origin)
    const previouslySelected = typeof selection?.variant === 'string' && partial?.get(selection.variant)
    const selectedCached = previouslySelected && !preferences.disabledSources.includes(previouslySelected.entry.variant.provider as never) ?
      previouslySelected.entry : undefined
    if (selectedCached && !retry && !query && !prefetch) {
      return this.variantResult(track, selectedCached, [...partial!.values()].map(row => row.entry.variant), true)
    }
    const needsSearch = !keepPersonal && !localCandidates.some(entry => entry.variant.score >= 99 && entry.match.status === 'synced') ||
      retry || query || !!selection && !selectedCached && !localCandidates.some(entry => entry.variant.id === selection.variant)
    const remote = { candidates: [] as RankedLyrics[], failed: false }
    const queries = new Map<string, LyricsManualQuery>()
    if (expected && needsSearch && (preferences.autoSearch || retry || query || selection && !selectedCached)) {
      const attempts: LyricsTrackSignature[] = [expected]
      if (refined && info && !prefetch) {
        if (info.original !== info.title || info.originalArtist && info.originalArtist !== info.artist) {
          attempts.push({ title: info.original, artist: info.originalArtist || refined.artist,
            album: null, durationSeconds: 0 })
        }
        if (signature) attempts.push(signature)
        const alternative = info.titles?.find(title => title !== info.title && title !== info.original)
        if (alternative) attempts.push({ ...refined, title: alternative })
        const alias = info.aliases?.find(name => name !== info.artist)
        if (alias) attempts.push({ ...refined, artist: alias })
      }
      const seen = new Set<string>()
      for (const attempt of attempts) {
        const id = JSON.stringify([attempt.title, attempt.artist, attempt.album])
        // A catalog may list a compilation or a differently punctuated title. Keep a verified
        // synchronized hit from the original signature when refinement only yields plain text.
        if (!selection && remote.candidates.some(item => !item.variant.original) &&
          (attempt !== signature || !refined || normalizeLyricsTag(attempt.artist) !== normalizeLyricsTag(refined.artist))) continue
        if (seen.has(id)) continue
        seen.add(id)
        const result = await this.manager!.search(attempt, preferences, signal, { retry,
          alternatives: !!query || retry || !!selection && !selectedCached, prefetch })
        signal.throwIfAborted()
        remote.failed ||= result.failed
        const original = pinnedOriginal || !timingCompatible(track.title, attempt.title) ||
          !!info && attempt.title === info.original && (info.original !== info.title ||
            !!info.originalArtist && info.originalArtist !== info.artist && info.originalArtist === attempt.artist)
        for (const entry of result.candidates) {
          let candidate = entry
          if (original && !entry.variant.original) {
            const match = withoutTiming(entry.match)
            if (!match) continue
            candidate = { match, variant: { ...entry.variant, id: entry.variant.id + ':original', timing: 'plain', original: true, score: 60 } }
          }
          const previous = remote.candidates.findIndex(item => item.variant.id === candidate.variant.id)
          if (previous >= 0) {
            if (remote.candidates[previous]!.match.status !== 'plain' || candidate.match.status !== 'synced') continue
            remote.candidates[previous] = candidate
          } else remote.candidates.push(candidate)
          if (refined) queries.set(candidate.variant.id, { title: attempt.title, artist: attempt.artist })
        }
        if (selection ? remote.candidates.some(item => item.variant.id === selection.variant) :
          remote.candidates.some(item => !item.variant.original && (!preferences.preferSynced || item.match.status !== 'plain'))) break
      }
    }
    signal.throwIfAborted()
    if (prefetch) return none
    const freshLocal = this.local(track)
    if (freshLocal.content && JSON.stringify(freshLocal.content) !== JSON.stringify(local.content)) {
      const edited = this.personalVariant(track, freshLocal.content)
      return this.variantResult(track, edited, [edited.variant], true)
    }
    const candidates = rankLyrics([...localCandidates, ...remote.candidates], preferences)
    const byId = new Map(candidates.map(entry => [entry.variant.id, {
      entry, query: remote.candidates.includes(entry) ? queries.get(entry.variant.id) ?? searchQuery : undefined,
    }]))
    const latest = this.selection(track)
    if (selectedCached && !byId.has(selectedCached.variant.id)) byId.set(selectedCached.variant.id, { entry: selectedCached, query: savedQuery })
    if (typeof latest?.variant === 'string' && !byId.has(latest.variant)) {
      const pinned = this.offered.get(origin)?.get(latest.variant)
      if (pinned && !preferences.disabledSources.find(id => id === pinned.entry.variant.provider)) byId.set(latest.variant, pinned)
    }
    this.offered.delete(origin)
    this.offered.set(origin, byId)
    if (this.offered.size > 12) this.offered.delete(this.offered.keys().next().value!)
    const picked = typeof latest?.variant === 'string' ? byId.get(latest.variant)?.entry : undefined
    const variants = [...byId.values()].map(({ entry }) => entry.variant)
    const selected = picked ?? (!latest && !query && (preferences.autoSelect || own) ?
      candidates.find(entry => !entry.variant.original) : undefined)
    if (selected) return this.variantResult(track, selected, variants, selected === picked)
    const alternative = candidates.some(entry => !entry.variant.original)
    const recognition = preferences.useRecognition && !alternative && !latest && !query ? this.recognition(track) : null
    if (recognition) return { ...recognition, variants }
    return { ...none, match: { status: remote.failed && !variants.length ? 'network-error' : 'not-found' }, variants, pinned: !!latest }
  }

  private personalVariant(track: Track, match: NonNullable<ReturnType<typeof parseLyricsFormat>>) {
    const item = ranked('personal', 'Local library', { key: 'personal', title: track.title, artist: track.artist ?? '',
      album: track.album, durationSeconds: track.durationMs === null ? null : track.durationMs / 1000, match }, 100, match, false, true, true)
    item.variant.id = 'personal'
    return item
  }

  private remote(track: LyricsTrackSignature, retry: boolean): Promise<Lookup> {
    const key = JSON.stringify([normalizeLyricsTag(track.title), normalizeLyricsTag(track.artist),
      track.album && normalizeLyricsTag(track.album), track.durationSeconds])
    const pending = this.pending.get(key)
    if (pending) return pending
    const now = this.now()
    const memory = this.session.get(key)
    if (memory && memory.expires > now && (!retry || memory.match.status !== 'network-error')) {
      this.session.delete(key)
      this.session.set(key, memory)
      return Promise.resolve(memory.match)
    }
    const hit = !retry && this.db.prepare('SELECT status FROM lyrics_lookup_cache WHERE provider=? AND signature=? AND expires_at>?')
      .get(this.provider!.id, key, now)?.status
    if (hit === 'instrumental' || hit === 'not-found') return Promise.resolve({ status: hit })

    const task = this.fetch(track, key, this.cacheGeneration).finally(() => {
      if (this.pending.get(key) === task) this.pending.delete(key)
    })
    this.pending.set(key, task)
    return task
  }

  private async fetch(track: LyricsTrackSignature, key: string, generation: number): Promise<Lookup> {
    const match = await this.provider!.find(track).catch((): Lookup => ({ status: 'network-error' }))
    if (generation !== this.cacheGeneration) return match
    const now = this.now()
    this.session.delete(key)
    if (match.status === 'not-found' || match.status === 'instrumental') {
      this.db.prepare('DELETE FROM lyrics_lookup_cache WHERE expires_at<=?').run(now)
      this.db.prepare(`INSERT INTO lyrics_lookup_cache(provider,signature,status,expires_at) VALUES (?,?,?,?)
        ON CONFLICT(provider,signature) DO UPDATE SET status=excluded.status,expires_at=excluded.expires_at`)
        .run(this.provider!.id, key, match.status, now + 24 * 60 * minute)
    } else {
      // The public API does not document a content licence. Keep recent responses in memory only.
      this.session.set(key, { match, expires: now + (match.status === 'network-error' ? 15_000 : 15 * minute) })
      if (this.session.size > 48) this.session.delete(this.session.keys().next().value!)
    }
    return match
  }
}
