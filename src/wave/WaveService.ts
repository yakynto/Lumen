import { compositionKey } from '../recommendations/recordings'
import { randomUUID } from 'node:crypto'
import type { LibraryTrack } from '../types/library'
import { defaultWaveSettings, waveGenres, waveQueueSize, type WaveBatch, type WaveRequest, type WaveSettings } from '../types/wave'
import { trackKey } from '../types/track'
import { WaveCandidates, type WaveSources } from './WaveCandidates'
import { topAffinity, waveMusic, type WaveProfile, type WaveProfileStore } from './WaveProfile'
import { waveQueue } from './WaveQueue'
import { rankWaveTracks, type WaveChoice } from './WaveRanking'
import { adaptiveScore, WaveMix } from './WaveAdaptation'
import type { WaveFeedback, WaveEvidence } from './WaveFeedback'
import { matchesWaveSettings, waveBalance, waveSearchTerms, type WaveDirection } from './WaveDirection'

const emptyBatch: WaveBatch = { tracks: [], retryMs: 1000 }

class WaveSession {
  private readonly controller = new AbortController()
  private readonly candidates: WaveCandidates
  private readonly checks = new Map<string, { ok: boolean; expires: number }>()
  private originals = new Map<string, LibraryTrack>()
  private snapshot: { tracks: LibraryTrack[]; profile: WaveProfile; evidence: WaveEvidence[]; revision: number; expires: number } | undefined
  private readonly known = new Map<string, WaveChoice>()
  private readonly mix = new WaveMix()
  private ranked: WaveChoice[] = []
  private flight: Promise<WaveBatch> | undefined
  private checking: Promise<void> | undefined

  constructor(readonly id: number, private readonly sources: WaveSources, private readonly profiles: WaveProfileStore,
    private readonly feedback: WaveFeedback, private settings: WaveSettings, readonly direction?: WaveDirection) {
    this.candidates = new WaveCandidates(sources, this.controller.signal)
  }

  close() { this.controller.abort() }
  invalidate() { this.snapshot = undefined }
  configure(settings: WaveSettings) {
    this.settings = settings
    this.candidates.redirect()
    this.invalidate()
  }

  next(request: WaveRequest) {
    return this.flight ??= this.fill(request).catch(error => {
      if (this.controller.signal.aborted) return emptyBatch
      throw error
    }).finally(() => { this.flight = undefined })
  }

  private async fill(request: WaveRequest): Promise<WaveBatch> {
    const signal = this.controller.signal
    const settings = this.settings
    const now = Date.now()
    signal.throwIfAborted()
    if (!this.snapshot || this.snapshot.expires <= now) {
      const { tracks, historyEnabled } = this.sources.library()
      this.snapshot = { tracks, profile: this.profiles.build(this.sources.refine ? tracks.map(this.sources.refine) : tracks, historyEnabled, now, this.feedback.resetAt),
        evidence: this.feedback.evidence(historyEnabled), revision: -1, expires: now + 15_000 }
    }
    const snapshot = this.snapshot
    if (snapshot.revision !== this.candidates.revision) {
      snapshot.revision = this.candidates.revision
      const candidates = this.candidates.collect(snapshot.tracks, snapshot.profile)
      this.originals = new Map(candidates)
      if (this.sources.refine) for (const [id, track] of candidates) candidates.set(id, this.sources.refine(track))
      const evidenceTracks = new Map(snapshot.tracks.map(track => [trackKey(track), track]))
      for (const [id, track] of candidates) evidenceTracks.set(id, track)
      const adjust = adaptiveScore(snapshot.evidence, evidenceTracks, now, request.recent, settings.timeOfDay)
      const affinity = new Map<string, number>()
      this.ranked = await rankWaveTracks(candidates.values(), snapshot.profile, signal,
        track => adjust(track) + 0.55 * (affinity.get(trackKey(track)) ?? 0), track => {
          if (!matchesWaveSettings(track, settings)) return false
          if (!this.direction) return true
          const value = this.direction.affinity(track)
          affinity.set(trackKey(track), value)
          return value >= 0.43
        })
      const context = [...request.recent.map(play => play.track), ...request.upcoming]
      if (request.current) context.push(request.current)
      const retained = context.map(trackKey).flatMap(id => this.known.get(id) ?? [])
      this.known.clear()
      for (const choice of retained) this.known.set(choice.id, choice)
      for (const choice of this.ranked) this.known.set(choice.id, choice)
      for (const [id, check] of this.checks) {
        if (check.expires <= now && !this.known.has(id)) this.checks.delete(id)
      }
    }
    this.candidates.expand(snapshot.profile, now, waveSearchTerms(settings, this.direction), settings.source)
    const category = (id: string) => this.known.get(id)?.category
    this.mix.observe(request.recent, category)
    const upcoming = request.replan ? [] : request.upcoming
    const mix = this.mix.plan(upcoming.map(track => category(trackKey(track))), waveBalance(settings))
    const queue = waveQueue({ ...request, upcoming }, this.known, now, settings.diversity)
    const disliked = this.feedback.dislikes()
    const previous = new Set(request.rotate ? request.upcoming.map(trackKey) : [])
    const compositions = [...request.recent.slice(-4).map(play => play.track), ...(request.current ? [request.current] : []),
      ...upcoming].flatMap(key => {
      const item = this.known.get(trackKey(key))
      return item ? [compositionKey(item.track)] : []
    })
    const score = (choice: WaveChoice) => queue.score(choice) -
      (compositions.slice(-4).includes(compositionKey(choice.track)) ? 0.38 : 0) - (previous.has(choice.id) ? 0.32 : 0) +
      (settings.familiarity === 'favorites' && choice.track.favorite ? 0.15 : 0)
    const eligible = this.ranked.filter(choice => (settings.familiarity !== 'similar' || choice.category === 'similar') &&
      !disliked.ids.has(choice.id) && !disliked.recordings.has(choice.recording) &&
      this.sources.playable(choice.track.providerId) && !choice.track.missing &&
      choice.track.metadata.recommendationPlayable !== false && choice.track.durationMs !== 0 && queue.eligible(choice))
      .sort((a, b) => score(b) - score(a))
    const unknown = (choice: WaveChoice) => (this.checks.get(choice.id)?.expires ?? 0) <= now
    const remote = eligible.filter(choice => choice.track.providerId !== 'local' && unknown(choice))
    const probes = queue.needsDiscovery() ? [
      ...remote.filter(queue.discovery).slice(0, 2), ...remote.filter(choice => !queue.discovery(choice)),
      ...remote.filter(queue.discovery).slice(2),
    ].slice(0, 4) : remote.slice(0, 4)
    if (!this.checking && probes.length) {
      this.checking = Promise.all(probes.map(choice => this.check(choice, signal))).then(() => {}).finally(() => {
        this.checking = undefined
      })
    }

    // Let local files start while remote search and widget checks are in progress.
    const local = new Set(eligible.filter(choice => choice.track.providerId === 'local' &&
      (unknown(choice) || this.checks.get(choice.id)?.ok)).slice(0, 40))
    const result: LibraryTrack[] = []
    const size = waveQueueSize - upcoming.length
    const pending = new Set(eligible)
    while (result.length < size && pending.size) {
      const usable = [...pending].filter(choice => queue.allowed(choice) && this.sources.playable(choice.track.providerId) &&
        (choice.track.providerId === 'local' ? local.has(choice) :
          !unknown(choice) && this.checks.get(choice.id)?.ok))
      usable.sort((a, b) => score(b) - score(a))
      const unheard = settings.familiarity === 'new' ? usable.filter(queue.unheard) : []
      const best = mix.pick(unheard.length ? unheard : usable)
      if (!best) break
      pending.delete(best)
      if (best.track.providerId === 'local' && !await this.check(best, signal)) continue
      signal.throwIfAborted()
      if (!this.sources.playable(best.track.providerId)) continue
      queue.add(best)
      mix.add(best.category)
      this.mix.offered(best.id, best.category)
      compositions.push(compositionKey(best.track))
      result.push(this.originals.get(best.id) ?? best.track)
    }
    signal.throwIfAborted()
    if (snapshot !== this.snapshot) return emptyBatch
    this.sources.retain(result.filter(track => track.providerId !== 'local' && track.metadata.catalogOnly))
    return { tracks: result, retryMs: this.checking || this.candidates.searching ? 1000 : result.length ? 3000 : 15_000,
      ...(request.replan ? { replace: true } : {}) }
  }

  private async check(choice: WaveChoice, signal: AbortSignal) {
    const ok = await this.sources.available(choice.track, signal).catch(() => false)
    if (!signal.aborted) this.checks.set(choice.id, { ok, expires: Date.now() + (ok ? 10 * 60_000 : 60_000) })
    return ok
  }
}

export class WaveService {
  private session: WaveSession | undefined
  private readonly feedbackId = randomUUID()

  constructor(private readonly sources: WaveSources, private readonly profiles: WaveProfileStore,
    private readonly feedback: WaveFeedback, private settings = defaultWaveSettings) {}

  get feedbackScope() { return this.session && this.feedbackId + ':' + this.session.id }

  start(id: number, direction?: WaveDirection) {
    if (this.session?.id === id) return
    this.stop()
    this.session = new WaveSession(id, this.sources, this.profiles, this.feedback, this.settings, direction)
  }

  configure(settings: WaveSettings) {
    this.settings = settings
    this.session?.configure(settings)
  }

  preferences() {
    const { tracks, historyEnabled } = this.sources.library()
    const profile = this.profiles.build(this.sources.refine ? tracks.map(this.sources.refine) : tracks, historyEnabled, Date.now(), this.feedback.resetAt)
    const genres = topAffinity(profile.genres, 6).map(([name]) => name)
    const artists = topAffinity(profile.artists, 5).map(([, item]) => item.name)
    const catalogGenres = new Map(tracks.filter(track => typeof track.metadata.genre === 'string').map(track => [track.metadata.genre, track]))
    const choices = [...catalogGenres.values()].slice(0, 120).flatMap(track => waveMusic(track).genres)
    return { settings: this.settings, genreOptions: [...new Set([...waveGenres, ...genres, ...this.settings.genres, ...choices])].slice(0, 100),
      profile: { genres, artists } }
  }

  next(request: WaveRequest) {
    return this.session?.id === request.session ? this.session.next(request) : emptyBatch
  }

  stop(id = this.session?.id) {
    if (this.session?.id !== id) return
    this.session?.close()
    this.session = undefined
  }

  invalidate(clear = false) {
    if (clear) {
      this.profiles.clear()
      this.resetSources()
    }
    this.session?.invalidate()
  }

  resetSources() {
    const id = this.session?.id
    if (id === undefined) return
    const direction = this.session?.direction
    this.stop(id)
    this.start(id, direction)
  }
}
