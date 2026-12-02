import { createHash } from 'node:crypto'
import type { LibraryTrack } from '../types/library'
import type { ChartSource, RecommendationRequest, RecommendationResult } from '../types/recommendations'
import type { SearchResult } from '../types/search'
import { trackKey, type Track, type TrackKey } from '../types/track'
import type { AudioAnalysisService } from './AudioAnalysisService'
import { MusicTasteProfile } from './MusicTasteProfile'
import type { RecommendationCache } from './RecommendationCache'
import { day, type ChartSelection, type RegionalTrendingService } from './RegionalTrendingService'
import { musicFeatures, TrackSimilarityService, type MusicFeatures } from './TrackSimilarityService'
import { artistKey, matchesRecording, recordingKey } from './recordings'

const resultLimit = 36
const retryDelay = 10 * 60_000
const displayKey = 'displayed'
const emptySelection: RecommendationResult = { tracks: [], mode: 'popular', source: null, stale: false, limited: true }

interface Scored { track: Track; score: number; direction: number }
interface PersonalPool { signature: string; tracks: Scored[]; evidence: number; limited: boolean; moreAudio: boolean }
interface PopularPool { source: ChartSource; tracks: Scored[]; limited: boolean }
interface Inputs { saved: LibraryTrack[]; likes: LibraryTrack[]; signature: string; catalogs: string[] }
interface PreparedTaste { profile: MusicTasteProfile; hasAcoustic: boolean; remainingBudget: number; limited: boolean; moreAudio: boolean }

interface Dependencies {
  tracks(): LibraryTrack[]
  providers(): string[]
  catalogs(): string[]
  chartProvider: string
  search(query: string, providers: string[], signal: AbortSignal): Promise<SearchResult>
  available(track: Track, signal?: AbortSignal): Promise<boolean>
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

  private inputs(): Inputs {
    const saved = this.deps.tracks(), providers = this.deps.providers().sort(), catalogs = this.deps.catalogs()
    const likes = saved.filter(track => track.favorite)
    const sources = likes.length ? saved.filter(track => track.favorite || !track.metadata.catalogOnly)
      .map(track => [trackKey(track), track.favorite, track.title, track.artist, track.metadata]).sort() : []
    const signature = createHash('sha256').update(JSON.stringify([providers, sources])).digest('hex')
    return { saved, likes, signature, catalogs }
  }

  async get(request: RecommendationRequest): Promise<RecommendationResult> {
    const displayed = this.cache.read<RecommendationResult>(displayKey)
    if (request === 'cached' || (request === 'normal' && displayed && Date.now() - displayed.at < day)) {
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
    const expiredChart = result.stale && result.mode === 'popular' && displayed?.value.mode === 'popular'
    const failedSelection = result.limited && !result.tracks.length && displayed?.value.tracks.length
    if (displayed && (expiredChart || failedSelection)) {
      const retained = { ...displayed.value, stale: true }
      this.cache.write(displayKey, retained, displayed.at)
      return this.present(retained)
    }
    if (result.tracks.length || !result.limited) this.cache.write(displayKey, result)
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

  close() { clearTimeout(this.tasteTimer); this.lifetime.abort() }

  private exclusions(likes: Track[]) {
    const feedback = this.cache.feedback()
    const excluded = [...likes, ...feedback.map(item => item.track)]
    return { ids: new Set(excluded.map(trackKey)), recordings: new Set([
      ...likes.map(recordingKey), ...feedback.map(item => item.recording),
    ].filter(Boolean)), feedback }
  }

  private async rank(input: Inputs): Promise<RecommendationResult> {
    const personal = input.likes.length ? this.cache.read<PersonalPool>('personal')?.value : undefined
    const current = personal?.signature === input.signature ? personal : undefined
    const popular = this.deps.catalogs().includes(this.deps.chartProvider) ? this.cache.read<PopularPool>('popular') : undefined
    const { ids, recordings, feedback } = this.exclusions(input.likes)
    const recent = new Map(input.saved.map(track => [trackKey(track), track.lastPlayed]))
    const recentRecordings = new Map<string, number>()
    for (const track of input.saved) {
      const key = recordingKey(track)
      if (key && track.lastPlayed !== null) recentRecordings.set(key, Math.max(recentRecordings.get(key) ?? 0, track.lastPlayed))
    }
    const negative = feedback.slice(-40).map(item => musicFeatures(item.track))
    const enabled = new Set(this.deps.providers())
    const now = Date.now()
    const rank = (items: Scored[]) => items.filter(({ track }) => enabled.has(track.providerId) &&
      !ids.has(trackKey(track)) && !recordings.has(recordingKey(track))).map(item => {
      const last = Math.max(recent.get(trackKey(item.track)) ?? 0, recentRecordings.get(recordingKey(item.track)) ?? 0)
      const penalty = last ? 0.26 * Math.exp(-(now - last) / (4 * day)) : 0
      const features = negative.length ? musicFeatures(item.track) : null
      const dislike = features ? Math.max(0, ...negative.map(seed => this.similarity.compare(features, seed) - 0.72)) * 0.45 : 0
      return { ...item, score: item.score - penalty - dislike }
    })
    const personalBudget = current ? current.evidence >= 3 ? resultLimit : current.evidence === 2 ? 8 : 4 : 0
    const personalTracks = await this.select(rank(current?.tracks ?? []), personalBudget)
    const popularTracks = personalBudget < resultLimit ? await this.select(rank(popular?.value.tracks ?? []),
      resultLimit - personalTracks.length, personalTracks) : []
    const tracks = [...personalTracks, ...popularTracks]
    return { tracks, mode: personalTracks.length ? popularTracks.length ? 'mixed' : 'personal' :
      personalBudget === resultLimit ? 'personal' : 'popular', source: popularTracks.length ? popular?.value.source ?? null : null,
    stale: Boolean(popularTracks.length && popular && now - popular.at >= day),
    limited: Boolean(current?.limited || (personalBudget < resultLimit && (!popular || popular.value.limited))) }
  }

  private async select(items: Scored[], limit: number, earlier: Track[] = []) {
    if (!limit) return []
    const byDirection = new Map<number, Scored[]>()
    for (const item of items.sort((a, b) => b.score - a.score)) {
      const group = byDirection.get(item.direction) ?? []
      if (!byDirection.has(item.direction)) byDirection.set(item.direction, group)
      group.push(item)
    }
    const artists = new Map<string, number>()
    const ids = new Set(earlier.map(trackKey)), recordings = new Set(earlier.map(recordingKey).filter(Boolean))
    for (const track of earlier) {
      const artist = artistKey(track)
      if (artist) artists.set(artist, (artists.get(artist) ?? 0) + 1)
    }
    const result: Track[] = []
    for (const cap of [1, 2]) {
      const groups = [...byDirection.values()].map(group => group.slice())
      while (result.length < limit && groups.some(group => group.length)) {
        for (const group of groups) {
          while (group.length && result.length < limit) {
            const { track } = group.shift()!
            const key = trackKey(track), recording = recordingKey(track), artist = artistKey(track)
            if (ids.has(key) || recordings.has(recording) || (artists.get(artist) ?? 0) >= cap) continue
            if (!await this.deps.available(track)) continue
            ids.add(key)
            if (recording) recordings.add(recording)
            if (artist) artists.set(artist, (artists.get(artist) ?? 0) + 1)
            result.push(track)
            break
          }
        }
      }
    }
    return result
  }

  private async update(input: Inputs, force: boolean, signal: AbortSignal) {
    this.cache.pruneChecks(Date.now() - 45 * day)
    const previous = this.cache.read<PersonalPool>('personal')
    const due = previous?.value.signature !== input.signature || force || previous.value.moreAudio ||
      Date.now() - previous.at >= (previous.value.limited ? retryDelay : day)
    let personal = previous?.value.signature === input.signature ? previous.value : undefined
    const earlyTrend = input.likes.length < 3 && input.catalogs.includes(this.deps.chartProvider)
      ? this.updateTrending(force, this.lifetime.signal) : undefined
    try {
      if (input.likes.length && due && (force || this.personalFailure.signature !== input.signature || Date.now() > this.personalFailure.until)) {
        personal = await this.updatePersonal(input, previous?.value.tracks ?? [], signal)
        signal.throwIfAborted()
        this.cache.write('personal', personal)
        this.personalFailure = { signature: input.signature, until: personal.limited && !personal.moreAudio ? Date.now() + retryDelay : 0 }
      }
      signal.throwIfAborted()
      if (earlyTrend) await earlyTrend
      else if ((personal?.evidence ?? 0) < 3 && input.catalogs.includes(this.deps.chartProvider)) {
        await this.updateTrending(force, this.lifetime.signal)
      }
    } finally { await earlyTrend }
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
    const enrich = seeds.filter(track => !track.metadata.genre && !track.metadata.tags && input.catalogs.includes(track.providerId)).slice(0, 12)
    await batches(enrich, 3, async track => {
      const key = trackKey(track)
      const cached = this.cache.read<Track | null>('check:metadata:' + key)
      if (cached && Date.now() - cached.at < day) {
        if (cached.value) seedTags.set(key, cached.value)
        return
      }
      const page = await this.deps.search([track.artist, track.title].filter(Boolean).join(' ').slice(0, 200), [track.providerId], signalForSearch)
        .catch(() => null)
      if (!page || page.failed.includes(track.providerId)) { limited = true; return }
      const exact = page.tracks.find(item => trackKey(item) === key)
      signal.throwIfAborted()
      this.cache.write('check:metadata:' + key, exact ?? null)
      if (exact) seedTags.set(key, exact)
    })
    const inputs = await batches(seeds, 24, track => this.audio.input(track))
    const seedFeatures: MusicFeatures[] = []
    for (const [i, track] of seeds.entries()) {
      signal.throwIfAborted()
      const source = inputs[i]
      const known = source && this.audio.cached(track, source)
      let acoustic = known ? known.features : null
      if (source && !known) {
        if (decodeBudget > 0) { decodeBudget--; acoustic = await this.audio.analyze(track, source, signal) }
        else moreAudio = true
      }
      seedFeatures.push(musicFeatures(seedTags.get(trackKey(track)) ?? track, acoustic))
    }
    return { profile: new MusicTasteProfile(seedFeatures, this.similarity), hasAcoustic: seedFeatures.some(seed => Boolean(seed.acoustic)),
      limited, moreAudio, remainingBudget: decodeBudget }
  }

  private async updatePersonal(input: Inputs, old: Scored[], signal: AbortSignal): Promise<PersonalPool> {
    const { profile, hasAcoustic, limited: tasteLimited, moreAudio: tasteMoreAudio, remainingBudget } = await this.prepareTaste(input)
    signal.throwIfAborted()
    let limited = tasteLimited, moreAudio = tasteMoreAudio, decodeBudget = remainingBudget
    const providerIds = new Set(this.deps.providers())
    const localCandidates = input.saved.filter(track => providerIds.has(track.providerId) &&
      (track.providerId === 'local' || !track.metadata.catalogOnly))
    const prior = new Map(old.map(({ track }) => [trackKey(track), track]))
    const { ids, recordings } = this.exclusions(input.likes)
    const features = new Map<string, MusicFeatures>()
    const signalForSearch = AbortSignal.any([signal, AbortSignal.timeout(45_000)])
    const queryTask = batches(profile.queries(), 3, async query => {
      if (!input.catalogs.length || signalForSearch.aborted) return []
      const page = await this.deps.search(query, input.catalogs, signalForSearch).catch(() => null)
      if (!page || page.failed.length) limited = true
      return page?.tracks ?? []
    })
    let catalog: Track[][] = []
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
        features.set(trackKey(track), musicFeatures(track, acoustic))
      }
    } finally { catalog = await queryTask }
    signal.throwIfAborted()
    const artists = new Set(input.likes.map(artistKey).filter(Boolean))
    const candidates = new Map([...prior.values(), ...localCandidates, ...catalog.flat()]
      .map(track => [trackKey(track), track]))
    const scored: Scored[] = []
    for (const [key, track] of candidates) {
      if (ids.has(key) || recordings.has(recordingKey(track)) || !providerIds.has(track.providerId) || track.metadata.recommendationPlayable === false) continue
      const { score, direction } = profile.match(features.get(key) ?? musicFeatures(track))
      if (score >= 0.59) scored.push({ track, direction, score: score - (artists.has(artistKey(track)) ? 0.11 : 0) })
    }
    // Round-robin before availability checks so a single genre cannot exhaust the request budget.
    const candidatesByDirection = profile.directions.map((_, direction) => scored.filter(item => item.direction === direction)
      .sort((a, b) => b.score - a.score).slice(0, 52))
    const selected: Scored[] = []
    const pending: Scored[] = []
    for (let index = 0; index < 52; index++) for (const group of candidatesByDirection) if (group[index]) pending.push(group[index]!)
    const budget = pending.filter(item => item.track.providerId !== 'local').slice(0, 75)
    const checks = await batches(budget, 4, async item => {
      signal.throwIfAborted()
      return await this.deps.available(item.track, signal) ? item : null
    })
    selected.push(...pending.filter(item => item.track.providerId === 'local'), ...checks.filter(item => item !== null))
    return { signature: input.signature, tracks: selected.slice(0, 375), evidence: profile.evidence, limited, moreAudio }
  }

  private trendFlight: Promise<void> | undefined

  private async updateTrending(force: boolean, signal: AbortSignal) {
    if (this.trendFlight) return this.trendFlight
    const cached = this.cache.read<PopularPool>('popular')
    const now = Date.now()
    if (!force && (now < this.trendRetry || (cached && now - cached.at < (cached.value.limited ? retryDelay : day)))) return
    const task = this.findTrending(cached, signal)
    this.trendFlight = task
    try { await task } finally { this.trendFlight = undefined }
  }

  private async findTrending(cached: { value: PopularPool; at: number } | undefined, lifetime: AbortSignal) {
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(105_000)])
    this.trendRetry = Date.now() + retryDelay
    // Preserve a regional result on network failure. Global fallbacks are labeled separately when used.
    for (const fetchChart of [() => this.charts.radioCharts(true, signal), () => this.charts.radioCharts(false, signal),
      () => this.charts.communityChart(signal)]) {
      const chart = await fetchChart().catch(() => null)
      if (!chart || signal.aborted) continue
      const pool = await this.resolveChart(chart, cached, signal)
      if (pool.limited && cached && pool.tracks.length < cached.value.tracks.length) return
      if (pool.tracks.length && !lifetime.aborted && (!cached?.value.source.countries.length || chart.source.countries.length ||
          Date.now() - cached.at > 7 * day)) {
        this.cache.write('popular', pool)
        return
      }
      if (pool.limited && !pool.tracks.length) return
      if (cached?.value.source.countries.length && Date.now() - cached.at <= 7 * day) return
    }
  }

  private async resolveChart(chart: ChartSelection, cached: { value: PopularPool; at: number } | undefined,
    signal: AbortSignal): Promise<PopularPool> {
    const result: Scored[] = []
    const known = cached?.value.tracks ?? []
    const provider = this.deps.chartProvider
    const genres = new Map<string, number>()
    let limited = false
    for (let i = 0; i < chart.entries.length && i < 76 && result.length < 37 && !signal.aborted; i += 4) {
      const rows = await Promise.all(chart.entries.slice(i, i + 4).map(async (item, index) => {
        const matching = (track: Track) => track.metadata.recommendationPlayable !== false &&
          matchesRecording(track, item.title, item.artist)
        const local = known.find(({ track }) => matching(track))?.track
        const page = await this.deps.search((item.artist + ' ' + item.title).slice(0, 200), [provider], signal).catch(() => null)
        const failed = !page || page.failed.includes(provider)
        const candidates = (page?.tracks ?? []).filter(matching).sort((a, b) =>
          matchesRecording(b, item.title, item.artist) - matchesRecording(a, item.title, item.artist))
        if (local && !candidates.some(candidate => trackKey(candidate) === trackKey(local))) candidates.unshift(local)
        for (const candidate of candidates.slice(0, 3)) {
          if (await this.deps.available(candidate, signal)) {
            // Preserve the verified chart credit on uploads whose account is a label or distributor.
            const track = { ...candidate, artist: item.artist, metadata: { ...candidate.metadata, artistCredit: item.artist } }
            return { value: { track, direction: 0, score: 1 - (i + index) / 115 }, failed }
          }
        }
        return { value: null, failed }
      }))
      for (const { value } of rows) {
        if (!value || result.some(item => trackKey(item.track) === trackKey(value.track))) continue
        const music = musicFeatures(value.track)
        const genre = music.families[0] ?? music.genres[0] ?? ''
        if (!genres.has(genre)) genres.set(genre, genres.size)
        result.push({ ...value, direction: genres.get(genre)! })
      }
      if (rows.some(row => row.failed)) limited = true
      if (rows.every(row => row.failed)) break
    }
    return { source: chart.source, tracks: result, limited: limited || signal.aborted }
  }
}
