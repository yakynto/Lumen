import { createHash } from 'node:crypto'
import type { LibraryTrack } from '../types/library'
import type { ChartSource, RecommendationRequest, RecommendationResult } from '../types/recommendations'
import type { SearchResult } from '../types/search'
import { trackKey, type Track, type TrackKey } from '../types/track'
import type { AudioAnalysisService } from './AudioAnalysisService'
import { MusicTasteProfile } from './MusicTasteProfile'
import type { RecommendationCache } from './RecommendationCache'
import { day, type ChartSelection, type RegionalTrendingService } from './RegionalTrendingService'
import { highSimilarity, minimumSimilarity, musicFeatures, TrackSimilarityService, type MusicFeatures } from './TrackSimilarityService'
import type { AcousticFeatures } from './acousticFeatures'
import { artistKey, compositionKey, matchesChartRecording, matchesRecording, recordingKey } from './recordings'
import { trackPopularity } from './trackPopularity'

const resultLimit = 36
const artistWindow = 20
const artistLimit = 3
const retryDelay = 10 * 60_000
const displayKey = 'displayed'
const applePoolKey = 'popular-apple'
const chartLimit = 20
const regionalKey = 'regional-evidence'
const emptySelection: RecommendationResult = { tracks: [], mode: 'popular', source: null, stale: false, limited: true }

interface Reasons {
  similarity: number
  closest: Omit<NonNullable<ReturnType<MusicTasteProfile['match']>>['closest'], 'seed'> & { seed: string }
  preference: Omit<ReturnType<MusicTasteProfile['preference']>, 'score'> & { score: number; recent: number; feedback: number }
  popularity: ReturnType<typeof trackPopularity>
}
interface Scored { track: Track; score: number; direction: number; reasons?: Reasons; chartRank?: number }
interface PersonalPool { signature: string; tracks: Scored[]; limited: boolean; moreAudio: boolean }
interface PopularPool { source: ChartSource; tracks: Scored[]; limited: boolean }
interface Inputs { saved: LibraryTrack[]; likes: LibraryTrack[]; signature: string; catalogs: string[] }
interface PreparedTaste {
  seeds: { track: Track; music: MusicFeatures }[]
  hasAcoustic: boolean
  remainingBudget: number
  limited: boolean
  moreAudio: boolean
}

interface Dependencies {
  refine?(track: Track): Track
  tracks(): LibraryTrack[]
  providers(): string[]
  catalogs(): string[]
  chartProvider: string
  search(query: string, providers: string[], signal: AbortSignal): Promise<SearchResult>
  available(track: Track, signal?: AbortSignal): Promise<boolean>
  chartPlayable(track: Track, signal?: AbortSignal): Promise<'playable' | 'blocked' | 'error' | 'unknown'>
}

async function batches<T, R>(values: readonly T[], size: number, fn: (value: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  for (let i = 0; i < values.length; i += size) results.push(...await Promise.all(values.slice(i, i + size).map(fn)))
  return results
}

export class RecommendationService {
  private readonly similarity = new TrackSimilarityService()
  private readonly exposed = new Map<string, Track>()
  private readonly lifetime = new AbortController()
  private personalFailure = { signature: '', until: 0 }
  private trendRetry = 0
  private flight: Promise<RecommendationResult> | undefined
  private taste: { signature: string; task: Promise<PreparedTaste>; expires: number } | undefined
  private tasteTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly cache: RecommendationCache, private readonly audio: AudioAnalysisService,
    private readonly charts: RegionalTrendingService, private readonly deps: Dependencies) {}

  cachedTracks(): readonly Track[] {
    const displayed = this.cache.read<RecommendationResult>(displayKey)?.value.tracks ?? []
    const personal = this.cache.read<PersonalPool>('personal')?.value.tracks ?? []
    const { ids, recordings } = this.exclusions([])
    return [...new Map([...displayed, ...personal.map(item => item.track)].map(track => [trackKey(track), track])).values()]
      .filter(track => !ids.has(trackKey(track)) && !recordings.has(recordingKey(track)))
  }

  private inputs(): Inputs {
    const saved = this.deps.tracks(), providers = this.deps.providers().sort(), catalogs = this.deps.catalogs()
    const likes = saved.filter(track => track.favorite)
    const sources = likes.length ? saved.filter(track => track.favorite || !track.metadata.catalogOnly)
      .map(track => [trackKey(track), track.favorite, track.title, track.artist, track.metadata]).sort() : []
    const signature = createHash('sha256').update(JSON.stringify(['ranking-v2', providers, sources])).digest('hex')
    return { saved, likes, signature, catalogs }
  }

  async get(request: RecommendationRequest): Promise<RecommendationResult> {
    const snapshot = this.cache.read<RecommendationResult>(displayKey)
    const displayed = snapshot?.value.mode === 'popular' && ((snapshot.value.source && snapshot.value.source.provider !== 'appleMusic') ||
      Date.now() - snapshot.at >= 3 * day) ? undefined : snapshot
    if (request === 'cached' || (request === 'normal' && displayed && Date.now() - displayed.at < day)) {
      if (displayed?.value.source?.provider === 'appleMusic' && displayed.value.tracks.some(track => this.recentPlaybackFailure(track))) {
        const pool = this.cache.read<PopularPool>(applePoolKey)
        const tracks = await this.select(pool?.value.tracks ?? [], [], displayed.value.source)
        return this.present({ ...displayed.value, tracks })
      }
      return this.present(displayed?.value)
    }
    if (this.flight) return this.flight
    const task = this.refresh(this.inputs(), request === 'refresh', displayed).catch(error => {
      if (!this.lifetime.signal.aborted) throw error
      return displayed?.value ?? emptySelection
    })
    this.flight = task
    try { return await task }
    finally { if (this.flight === task) this.flight = undefined }
  }

  profileChanged() {
    clearTimeout(this.tasteTimer)
    this.tasteTimer = setTimeout(() => {
      void this.prepareTaste(this.inputs()).catch(() => {})
    }, 150)
  }

  private async refresh(input: Inputs, force: boolean, displayed: { at: number; value: RecommendationResult } | undefined) {
    const signal = this.lifetime.signal
    await this.update(input, force, signal)
    signal.throwIfAborted()
    const result = await this.rank(input)
    signal.throwIfAborted()
    if (result.stale) this.cache.write(displayKey, result, displayed?.at ?? Date.now() - day)
    else if (result.tracks.length || !result.limited) this.cache.write(displayKey, result)
    else if (displayed) this.cache.write(displayKey, result, Math.min(displayed.at, Date.now() - day))
    return this.present(result)
  }

  private present(result = emptySelection) {
    const { ids, recordings } = this.exclusions([])
    const tracks = result.tracks.filter(track => !ids.has(trackKey(track)) && !recordings.has(recordingKey(track)))
    for (const track of tracks) {
      const key = trackKey(track)
      this.exposed.delete(key)
      this.exposed.set(key, track)
    }
    while (this.exposed.size > 500) this.exposed.delete(this.exposed.keys().next().value!)
    return { ...result, tracks }
  }

  hide(key: TrackKey) {
    const track = this.exposed.get(trackKey(key))
    if (!track) throw new Error('Unknown recommendation')
    this.cache.hide(track, recordingKey(track))
  }

  reportPlaybackFailure(key: TrackKey) {
    if (!this.exposed.has(trackKey(key))) throw new Error('Unknown recommendation')
    this.cache.write('check:playback:' + trackKey(key), true)
  }

  private recentPlaybackFailure(track: TrackKey) {
    const failure = this.cache.read<boolean>('check:playback:' + trackKey(track))
    return !!failure && Date.now() - failure.at < 30 * 60_000
  }

  close() { clearTimeout(this.tasteTimer); this.lifetime.abort() }

  private exclusions(likes: Track[]) {
    const feedback = this.cache.feedback()
    const excluded = [...likes, ...feedback.map(item => item.track)]
    return { ids: new Set(excluded.map(trackKey)), recordings: new Set([
      ...likes.map(recordingKey), ...feedback.map(item => item.recording),
    ].filter(Boolean)), feedback }
  }

  private async rank(input: Inputs): Promise<RecommendationResult> {
    if (input.likes.length) {
      const personal = this.cache.read<PersonalPool>('personal')?.value
      const current = personal?.signature === input.signature ? personal : undefined
      return { tracks: await this.select(current?.tracks ?? [], input.likes), mode: 'personal', source: null,
        stale: false, limited: !current || current.limited }
    }
    const popular = this.deps.catalogs().includes(this.deps.chartProvider) ? this.cache.read<PopularPool>(applePoolKey) : undefined
    const tracks = await this.select(popular?.value.tracks ?? [], [], popular?.value.source)
    return { tracks, mode: 'popular', source: tracks.length ? popular?.value.source ?? null : null,
      stale: !!(tracks.length && popular && (this.trendFailed || Date.now() - popular.at >= day)),
      limited: !popular || this.trendFailed || popular.value.limited }
  }

  private recentPlays(saved: readonly LibraryTrack[]) {
    const plays = new Map<string, number>()
    const recordings = new Map<string, number>()
    for (const track of saved) {
      if (track.lastPlayed === null) continue
      plays.set(trackKey(track), track.lastPlayed)
      const recording = recordingKey(track)
      if (recording) recordings.set(recording, Math.max(recordings.get(recording) ?? 0, track.lastPlayed))
    }
    const now = Date.now()
    return (track: Track) => {
      const last = Math.max(plays.get(trackKey(track)) ?? 0, recordings.get(recordingKey(track)) ?? 0)
      return last ? Math.exp(-Math.max(0, now - last) / (4 * day)) : 0
    }
  }

  private async select(items: Scored[], likes: Track[], source?: ChartSource) {
    const { ids, recordings } = this.exclusions(likes)
    const enabled = new Set(this.deps.providers())
    const pending = items.filter(({ track }) => enabled.has(track.providerId)).map(item => {
      const track = this.deps.refine?.(item.track) ?? item.track
      return { ...item, id: trackKey(track), recording: recordingKey(track), artist: artistKey(track), composition: compositionKey(track) }
    })
    const result: Track[] = []
    const recentArtists: string[] = []
    const compositions: string[] = []
    const directions = new Map<number, number>()
    while (result.length < (source?.provider === 'appleMusic' ? chartLimit : resultLimit)) {
      let best = -1, finalScore = -Infinity, diversity = 0, repeats = 0
      for (const [index, item] of pending.entries()) {
        if (ids.has(item.id) || recordings.has(item.recording)) continue
        const artistRepeats = item.artist ? recentArtists.filter(artist => artist === item.artist).length : 0
        if (artistRepeats >= artistLimit) continue
        const directionRepeats = directions.get(item.direction) ?? 0
        const variety = 0.75 / (1 + artistRepeats) + 0.25 / (1 + directionRepeats)
        const score = (source ? 0.95 : 1) * item.score + 0.05 * variety -
          (item.composition && compositions.slice(-4).includes(item.composition) ? 0.32 : 0)
        if (score <= finalScore) continue
        best = index
        finalScore = score
        diversity = variety
        repeats = artistRepeats
      }
      if (best < 0) break
      const [item] = pending.splice(best, 1)
      const { track, id, recording, artist, direction, reasons, chartRank } = item!
      if (source?.provider === 'appleMusic' ? this.recentPlaybackFailure(track) || await this.deps.chartPlayable(track) !== 'playable' :
          !await this.deps.available(track)) continue
      ids.add(id)
      if (recording) recordings.add(recording)
      compositions.push(item!.composition)
      recentArtists.push(artist)
      if (recentArtists.length >= artistWindow) recentArtists.shift()
      directions.set(direction, (directions.get(direction) ?? 0) + 1)
      result.push(track)
      console.debug('[recommendations]', { track: id, position: result.length,
        ...(reasons ?? { similarity: null, source, chartRank: chartRank ?? null }), diversity, artistRepeats: repeats, finalScore })
    }
    return result
  }

  private async update(input: Inputs, force: boolean, signal: AbortSignal) {
    this.cache.pruneChecks(Date.now() - 45 * day)
    if (!input.likes.length) {
      if (input.catalogs.includes(this.deps.chartProvider)) await this.updateTrending(force, signal)
      return
    }
    const previous = this.cache.read<PersonalPool>('personal')
    const due = previous?.value.signature !== input.signature || force || previous.value.moreAudio ||
      Date.now() - previous.at >= (previous.value.limited ? retryDelay : day)
    if (!due || (!force && this.personalFailure.signature === input.signature && Date.now() < this.personalFailure.until)) return
    const personal = await this.updatePersonal(input, previous?.value.tracks ?? [], signal)
    signal.throwIfAborted()
    this.cache.write('personal', personal)
    this.personalFailure = { signature: input.signature, until: personal.limited && !personal.moreAudio ? Date.now() + retryDelay : 0 }
  }

  private prepareTaste(input: Inputs): Promise<PreparedTaste> {
    const signature = JSON.stringify([input.catalogs, input.likes.map(track =>
      [trackKey(track), track.title, track.artist, track.durationMs, track.metadata])])
    if (this.taste?.signature === signature && this.taste.expires > Date.now()) return this.taste.task
    const task = this.buildTaste(input, this.lifetime.signal)
    const taste = this.taste = { signature, task, expires: Infinity }
    void task.then(result => {
      taste.expires = Date.now() + (result.moreAudio ? 0 : result.limited ? retryDelay : day)
    }, () => { taste.expires = 0 })
    return task
  }

  private async buildTaste(input: Inputs, signal: AbortSignal): Promise<PreparedTaste> {
    let limited = false, moreAudio = false, decodeBudget = 28
    const signalForSearch = AbortSignal.any([signal, AbortSignal.timeout(45_000)])
    const seeds = input.likes.slice(0, 200)
    const seedTags = new Map<string, Track>()
    const enrich = seeds.filter(track => !track.metadata.genre && !track.metadata.tags && input.catalogs.includes(track.providerId)).slice(0, 20)
    await batches(enrich, 3, async track => {
      const key = trackKey(track)
      const cached = this.cache.read<Track | null>('check:metadata:' + key)
      if (cached && Date.now() - cached.at < day) {
        if (cached.value) seedTags.set(key, { ...track, metadata: { ...track.metadata, ...cached.value.metadata } })
        return
      }
      const page = await this.deps.search([track.artist, track.title].filter(Boolean).join(' ').slice(0, 200), [track.providerId], signalForSearch)
        .catch(() => null)
      if (!page || page.failed.includes(track.providerId) || page.degraded?.includes(track.providerId)) { limited = true; return }
      const exact = page.tracks.find(item => trackKey(item) === key)
      signal.throwIfAborted()
      this.cache.write('check:metadata:' + key, exact ?? null)
      if (exact) seedTags.set(key, { ...track, metadata: { ...track.metadata, ...exact.metadata } })
    })
    const inputs = await batches(seeds, 24, track => this.audio.input(track))
    const analyzed: PreparedTaste['seeds'] = []
    for (const [i, track] of seeds.entries()) {
      signal.throwIfAborted()
      const source = inputs[i]
      const known = source && this.audio.cached(track, source)
      let acoustic = known ? known.features : null
      if (source && !known) {
        if (decodeBudget > 0) { decodeBudget--; acoustic = await this.audio.analyze(track, source, signal) }
        else moreAudio = true
      }
      const enriched = seedTags.get(trackKey(track)) ?? track
      analyzed.push({ track: enriched, music: musicFeatures(enriched, acoustic) })
    }
    return { seeds: analyzed, hasAcoustic: analyzed.some(seed => Boolean(seed.music.acoustic)),
      limited, moreAudio, remainingBudget: decodeBudget }
  }

  private async regionalChart(signal: AbortSignal) {
    const cached = this.cache.read<ChartSelection | null>(regionalKey)
    if (cached && Date.now() - cached.at < (cached.value ? day : retryDelay)) return cached.value
    const chart = await this.charts.radioCharts(true, AbortSignal.any([signal, AbortSignal.timeout(16_000)])).catch(() => null)
    signal.throwIfAborted()
    const regional = chart?.source.countries.length ? chart : null
    this.cache.write(regionalKey, regional)
    return regional
  }

  private async updatePersonal(input: Inputs, old: Scored[], signal: AbortSignal): Promise<PersonalPool> {
    const { seeds, hasAcoustic, limited: tasteLimited, moreAudio: tasteMoreAudio, remainingBudget } = await this.prepareTaste(input)
    signal.throwIfAborted()
    const profile = new MusicTasteProfile(seeds, input.saved, this.similarity)
    let limited = tasteLimited, moreAudio = tasteMoreAudio, decodeBudget = remainingBudget
    const providerIds = new Set(this.deps.providers())
    const localCandidates = input.saved.filter(track => providerIds.has(track.providerId) &&
      (track.providerId === 'local' || !track.metadata.catalogOnly))
    const { ids, recordings, feedback } = this.exclusions(input.likes)
    const negative = feedback.slice(-40).map(item => musicFeatures(item.track))
    const recent = this.recentPlays(input.saved)
    const acousticFeatures = new Map<string, AcousticFeatures>()
    const signalForSearch = AbortSignal.any([signal, AbortSignal.timeout(45_000)])
    const useRegionalChart = input.catalogs.includes(this.deps.chartProvider)
    const regionalTask = useRegionalChart ? this.regionalChart(signal) : Promise.resolve(null)
    const popular = useRegionalChart ? this.cache.read<PopularPool>('popular') : undefined
    const queryTask = batches(profile.queries(), 3, async query => {
      if (!input.catalogs.length || signalForSearch.aborted) return []
      const page = await this.deps.search(query, input.catalogs, signalForSearch).catch(() => null)
      if (!page || page.failed.length || page.degraded?.length) limited = true
      return page?.tracks ?? []
    })
    let catalog: Track[][] = []
    let regional: ChartSelection | null = null
    try {
      const candidates = localCandidates.filter(track => !ids.has(trackKey(track)))
      const inputs = await batches(candidates, 24, track => this.audio.input(track))
      for (const [i, track] of candidates.entries()) {
        signal.throwIfAborted()
        const source = inputs[i]
        const known = source && this.audio.cached(track, source)
        let acoustic = known ? known.features : null
        if (source && !known && hasAcoustic) {
          if (decodeBudget > 0) { decodeBudget--; acoustic = await this.audio.analyze(track, source, signal) }
          else moreAudio = true
        }
        if (acoustic) acousticFeatures.set(trackKey(track), acoustic)
      }
    } finally { [catalog, regional] = await Promise.all([queryTask, regionalTask]) }
    signal.throwIfAborted()
    limited ||= signalForSearch.aborted && input.catalogs.length > 0
    const chartCandidates = popular?.value.source.countries.length && Date.now() - popular.at < day
      ? popular.value.tracks.map(item => item.track) : []
    const candidates = new Map<string, Track>()
    for (const track of [...old.map(item => item.track), ...localCandidates, ...chartCandidates, ...catalog.flat()]) {
      const key = trackKey(track)
      candidates.set(key, { ...track, metadata: { ...candidates.get(key)?.metadata, ...track.metadata } })
    }
    const scored: Scored[] = []
    for (const [key, raw] of candidates) {
      const track = this.deps.refine?.(raw) ?? raw
      if (ids.has(key) || recordings.has(recordingKey(track)) || !providerIds.has(track.providerId) || track.metadata.recommendationPlayable === false) continue
      const features = musicFeatures(track, acousticFeatures.get(key))
      const match = profile.match(features, track)
      if (!match || match.score < minimumSimilarity) continue
      const preference = profile.preference(track, features)
      if (preference.unfamiliarLanguage && match.score < highSimilarity) continue
      const regionalIndex = regional?.entries.findIndex(entry => matchesRecording(track, entry.title, entry.artist) > 0) ?? -1
      const popularity = trackPopularity(track, regionalIndex < 0 ? null : regionalIndex + 1)
      const replay = 0.32 * recent(track)
      const hidden = Math.max(0, ...negative.map(seed => this.similarity.compare(features, seed) - 0.72)) * 0.45
      const preferenceScore = Math.max(0, preference.score - replay - hidden)
      const { seed, ...evidence } = match.closest
      scored.push({ track: raw, direction: match.direction,
        score: 0.50 * match.score + 0.25 * preferenceScore + 0.20 * popularity.score,
        reasons: { similarity: match.score, closest: { seed: trackKey(seed), ...evidence },
          preference: { ...preference, score: preferenceScore, recent: replay, feedback: hidden }, popularity } })
    }
    scored.sort((a, b) => b.score - a.score)
    const first: Scored[] = [], extra: Scored[] = []
    const artists = new Map<string, number>()
    for (const item of scored) {
      if (item.track.providerId === 'local') continue
      const artist = artistKey(item.track)
      const count = artists.get(artist) ?? 0
      if (artist) artists.set(artist, count + 1)
      const priority = count < artistLimit * 2 ? first : extra
      priority.push(item)
    }
    const budget = [...first, ...extra].slice(0, 75)
    const checks = await batches(budget, 4, async item => {
      signal.throwIfAborted()
      return await this.deps.available(item.track, signal) ? item : null
    })
    const available = new Set(checks.filter(item => item !== null))
    return { signature: input.signature, tracks: scored.filter(item => item.track.providerId === 'local' || available.has(item))
      .slice(0, 375), limited, moreAudio }
  }

  private trendFlight: Promise<void> | undefined
  private trendFailed = false

  private async updateTrending(force: boolean, signal: AbortSignal) {
    if (this.trendFlight) return this.trendFlight
    const cached = this.cache.read<PopularPool>(applePoolKey)
    const now = Date.now()
    if (!force && (now < this.trendRetry || (cached && now - cached.at < (cached.value.limited ? retryDelay : day)))) return
    const task = this.findTrending(cached, signal)
    this.trendFlight = task
    try { await task } finally { this.trendFlight = undefined }
  }

  private async findTrending(cached: { value: PopularPool; at: number } | undefined, lifetime: AbortSignal) {
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(105_000)])
    this.trendRetry = Date.now() + retryDelay
    this.trendFailed = true
    const chart = await this.charts.appleCharts(signal).catch(() => null)
    if (!chart?.source.countries.length || !chart.entries.length || signal.aborted) return
    const pool = await this.resolveChart(chart, cached, signal)
    if (lifetime.aborted || (pool.limited && !pool.tracks.length)) return
    this.cache.write(applePoolKey, pool)
    this.trendFailed = false
  }

  private async resolveChart(chart: NonNullable<Awaited<ReturnType<RegionalTrendingService['appleCharts']>>>,
    cached: { value: PopularPool; at: number } | undefined,
    signal: AbortSignal): Promise<PopularPool> {
    const result: Scored[] = []
    const known = cached?.value.tracks ?? []
    const provider = this.deps.chartProvider
    const genres = new Map<string, number>()
    const excluded = this.exclusions([])
    let limited = chart.limited
    for (let i = 0; i < chart.entries.length && result.length < 26 && !signal.aborted; i += 5) {
      const rows = await Promise.all(chart.entries.slice(i, i + 5).map(async item => {
        const matching = (track: Track) => track.providerId === provider && !excluded.ids.has(trackKey(track)) &&
          !excluded.recordings.has(recordingKey(track)) && track.metadata.recommendationPlayable !== false &&
          matchesChartRecording(track, item.title, item.artist, item.durationMs)
        const local = known.find(({ track }) => matching(track))?.track
        const page = await this.deps.search((item.artist + ' ' + item.title).slice(0, 200), [provider], signal).catch(() => null)
        const failed = !page || page.failed.includes(provider) || page.degraded?.includes(provider)
        const candidates = (page?.tracks ?? []).filter(matching).sort((a, b) =>
          trackPopularity(b, null).score - trackPopularity(a, null).score)
        if (local && !candidates.some(candidate => trackKey(candidate) === trackKey(local))) candidates.unshift(local)
        let uncertain = false
        for (const candidate of candidates.slice(0, 3)) {
          const availability = await this.deps.chartPlayable(candidate, signal)
          if (availability === 'playable') {
            // Preserve the verified chart credit on uploads whose account is a label or distributor.
            const track = { ...candidate, artist: item.artist, metadata: { ...candidate.metadata, artistCredit: item.artist } }
            return { value: { track, direction: 0, score: 0.9 * item.score + 0.1 * trackPopularity(track, null).score,
              chartRank: item.rank }, failed, uncertain }
          }
          uncertain ||= availability === 'unknown'
        }
        return { value: null, failed, uncertain }
      }))
      for (const { value } of rows) {
        if (!value || result.some(item => trackKey(item.track) === trackKey(value.track))) continue
        const music = musicFeatures(value.track)
        const genre = music.families[0] ?? music.genres[0] ?? ''
        if (!genres.has(genre)) genres.set(genre, genres.size)
        result.push({ ...value, direction: genres.get(genre)! })
      }
      if (rows.some(row => row.failed || row.uncertain)) limited = true
      if (rows.every(row => row.failed)) break
    }
    return { source: chart.source, tracks: result, limited: limited || signal.aborted }
  }
}
