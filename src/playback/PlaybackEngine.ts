import { createStore } from 'zustand/vanilla'
import { trackKey, type Track } from '../types/track'
import type { PlaybackAdapter, PlaybackEvent } from './PlaybackAdapter'
import type { ListeningObserver } from './ListeningStatistics'
import { waveQueueSize } from '../types/wave'
import { defaultPlaybackRate, type PlaybackRate } from '../types/playbackSpeed'

export type Phase = 'Idle' | 'Loading' | 'Playing' | 'Paused' | 'Buffering' | 'Ended' | 'Error'
export type Repeat = 'off' | 'one' | 'all'
export interface Entry<T> { id: number; rank: number; track: T }
export interface PlayerState<T> {
  mode: 'manual' | 'wave'
  queue: Entry<T>[]
  active: number | null
  phase: Phase
  position: number
  mediaPosition: number | null
  duration: number
  progressRevision: number
  volume: number
  playbackRate: PlaybackRate
  muted: boolean
  shuffle: boolean
  repeat: Repeat
  error: string
}
export const isRunning = (phase: Phase) => ['Loading', 'Playing', 'Buffering'].includes(phase)
export function currentTrack<T>(state: PlayerState<T>): T | undefined {
  return state.queue.find(entry => entry.id === state.active)?.track
}

const restartAfterMs = 3000
export function queueNavigation<T>({ queue, active, mode, position }: PlayerState<T>) {
  const index = queue.findIndex(entry => entry.id === active)
  const cyclic = mode === 'manual'
  return {
    index, cyclic,
    canPrevious: index >= 0 && (cyclic || index > 0 || position > restartAfterMs),
    canNext: queue.length > 0 && (cyclic || index < queue.length - 1),
  }
}

export class PlaybackEngine<T extends Track = Track> {
  readonly store = createStore<PlayerState<T>>(() => ({
    queue: [], active: null, position: 0, mediaPosition: null, duration: 0, phase: 'Idle', progressRevision: 0,
    volume: .7, playbackRate: defaultPlaybackRate, muted: false, repeat: 'off', shuffle: false, error: '', mode: 'manual',
  }))
  private readonly factories = new Map<string, { create: (emit: (event: PlaybackEvent) => void) => PlaybackAdapter; speed: boolean }>()
  private speed: { rate: PlaybackRate; preservePitch: boolean } = { rate: defaultPlaybackRate, preservePitch: true }
  private serial = 0
  private epoch = 0
  private adapter: PlaybackAdapter | undefined
  private stopping: PlaybackAdapter | undefined
  private barrier: Promise<void> = Promise.resolve()
  private readonly set = this.store.setState
  readonly state = this.store.getState

  constructor(private readonly played: (track: T) => void = () => {}, private readonly random = Math.random,
    private readonly listening?: ListeningObserver) {}

  register(id: string, create: (emit: (event: PlaybackEvent) => void) => PlaybackAdapter, speed = false): void {
    if (this.factories.has(id)) throw new Error('Duplicate playback provider')
    this.factories.set(id, { create, speed })
  }
  supports(id: string) { return this.factories.has(id) }
  supportsSpeed(id: string) { return this.factories.get(id)?.speed === true }

  configureSpeed(rate: PlaybackRate, preservePitch: boolean) {
    this.speed = { rate, preservePitch }
    if (this.adapter) this.applySpeed(this.adapter)
  }

  private applySpeed(adapter: PlaybackAdapter) {
    // The adapter publishes a final progress sample at the old rate before changing it.
    adapter.setSpeed?.(this.speed.rate, this.speed.preservePitch)
    const rate = adapter.setSpeed ? this.speed.rate : defaultPlaybackRate
    if (rate !== this.state().playbackRate) this.set({ playbackRate: rate })
  }

  private entry(track: T): Entry<T> { return { id: ++this.serial, rank: this.serial, track } }

  private shuffled(entries: Entry<T>[]): Entry<T>[] {
    const result = entries.slice()
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1))
      const other = result[j]!
      result[j] = result[i]!
      result[i] = other
    }
    return result
  }

  private release(): Promise<void> {
    this.epoch++
    if (this.adapter) this.stopping = this.adapter
    this.adapter = undefined
    const previous = this.stopping
    if (previous) {
      this.barrier = this.barrier.catch(() => {}).then(async () => {
        if (this.stopping !== previous) return
        await previous.dispose()
        this.stopping = undefined
      })
    }
    return this.barrier
  }

  // Serialize controls issued to one session. A superseding source waits for them
  // and for disposal before acquiring an adapter of its own.
  private control(operation: (adapter: PlaybackAdapter) => Promise<void> | void) {
    const epoch = this.epoch
    const adapter = this.adapter
    if (!adapter) return Promise.resolve()
    const result = this.barrier.then(() => epoch === this.epoch ? operation(adapter) : undefined)
    this.barrier = result.catch(() => {})
    return result.catch(error => this.fail(epoch, error))
  }

  private fail(epoch: number, error: unknown) {
    if (epoch !== this.epoch) return
    this.listening?.finish('interrupted')
    this.set({ phase: 'Error', error: error instanceof Error ? error.message : 'Ошибка воспроизведения.' })
    if (this.adapter) void this.release().catch(() => {})
  }

  private event(epoch: number, event: PlaybackEvent) {
    if (epoch !== this.epoch) return
    const state = this.state()
    if (event.type === 'time') {
      if (Number.isFinite(event.position) && Number.isFinite(event.duration)) {
        const position = Math.max(0, event.position), duration = Math.max(0, event.duration)
        if (event.discontinuity) this.listening?.anchor()
        else if (event.sample !== false && state.phase === 'Playing' && !this.seeking) this.listening?.progress(position, duration, state.playbackRate)
        this.set({ position, mediaPosition: position, duration, progressRevision: state.progressRevision + Number(!!event.discontinuity) })
      }
    } else if (event.type === 'error') this.fail(epoch, new Error(event.message))
    else if (event.type === 'externalPlay') this.phase('Playing')
    else if (isRunning(state.phase) || (state.phase === 'Paused' && event.type === 'ended')) {
      if (event.type === 'ended') {
        this.listening?.finish('ended')
        this.set({ phase: 'Ended' })
        if (state.mode === 'manual' && state.repeat === 'one' && state.active !== null) void this.start(state.active)
        else void this.step(1)
      } else if (event.type === 'paused') this.phase('Paused')
      else this.phase(event.type === 'buffering' ? 'Buffering' : 'Playing')
    }
  }

  private phase(phase: Phase) {
    const previous = this.state()
    if (phase !== previous.phase) this.listening?.anchor(phase === 'Playing' ? previous.position : undefined)
    this.set({ phase })
  }

  start = async (id: number, position = 0, skip = false) => {
    const state = this.state()
    const index = state.queue.findIndex(item => item.id === id)
    const entry = state.queue[index]
    if (!entry) return
    if (skip) this.listening?.finish('switched', true)
    else this.listening?.finish('switched')
    if (state.mode === 'wave') this.listening?.begin(entry.track, entry.track.durationMs ?? 0, true)
    else this.listening?.begin(entry.track, entry.track.durationMs ?? 0)
    const stopped = this.release()
    const epoch = this.epoch
    this.set({ active: id, phase: 'Loading', position, mediaPosition: null, duration: entry.track.durationMs ?? 0, error: '', playbackRate: defaultPlaybackRate,
      progressRevision: state.progressRevision + 1,
      ...(state.mode === 'wave' && index > 2 ? { queue: state.queue.slice(index - 2) } : {}) })
    try {
      await stopped
      if (epoch !== this.epoch) return
      const factory = this.factories.get(entry.track.providerId)
      if (!factory) throw new Error('Источник воспроизведения недоступен.')
      const adapter = factory.create(event => this.event(epoch, event))
      this.adapter = adapter
      this.applySpeed(adapter)
      await this.control(adapter => this.applyVolume(adapter))
      if (epoch !== this.epoch) return
      await adapter.play(entry.track, position)
      if (epoch !== this.epoch) return
      if (this.state().phase === 'Loading') this.phase('Playing')
      this.played(entry.track)
    } catch (error) { this.fail(epoch, error) }
  }

  play = (track: T, order?: T[]) => {
    if (this.state().mode === 'wave') this.clear()
    let queue = order ? order.map(item => this.entry(item)) : this.state().queue.slice()
    let selected = queue.find(item => trackKey(item.track) === trackKey(track))
    if (!selected) { selected = this.entry(track); queue.push(selected) }
    if (order && this.state().shuffle) queue = [selected, ...this.shuffled(queue.filter(e => e !== selected))]
    this.set({ queue })
    return this.start(selected.id)
  }

  pause = async () => {
    const state = this.state()
    if (!isRunning(state.phase)) return
    this.phase('Paused')
    if (state.phase === 'Loading' || !this.adapter) {
      const stopped = this.release()
      const epoch = this.epoch
      try { await stopped } catch (error) { this.fail(epoch, error) }
      return
    }
    await this.control(adapter => adapter.pause())
  }

  resume = async () => {
    const s = this.state()
    if (isRunning(s.phase)) return
    const id = s.active ?? s.queue[0]?.id
    if (id === undefined) return
    if (!this.adapter || s.phase !== 'Paused') return this.start(id, s.phase === 'Paused' ? s.position : 0)
    const epoch = this.epoch
    const adapter = this.adapter
    this.phase('Loading')
    try {
      await this.barrier
      if (epoch !== this.epoch) return
      // The preceding pause can report its final state while resume is queued.
      if (this.state().phase === 'Paused') this.phase('Loading')
      await adapter.resume()
      if (epoch === this.epoch && this.state().phase === 'Loading') this.phase('Playing')
    } catch (error) { this.fail(epoch, error) }
  }
  toggle = () => isRunning(this.state().phase) ? this.pause() : this.resume()

  step = async (direction: number) => {
    const s = this.state()
    const { index, cyclic, canNext, canPrevious } = queueNavigation(s)
    if (!direction || (direction > 0 ? !canNext : !canPrevious)) return
    if (direction < 0 && s.position > restartAfterMs) return this.seek(0)
    let queue = s.queue
    const next = index + Math.sign(direction)
    if (cyclic && s.shuffle && next === queue.length && queue.length > 1) {
      const last = trackKey(queue[index]!.track)
      queue = this.shuffled(queue)
      // Multiple occurrences can refer to the same recording.
      const different = queue.findIndex(entry => trackKey(entry.track) !== last)
      if (different > 0) queue.unshift(...queue.splice(different, 1))
      if (queue.length > 2 && queue.every((entry, i) => entry === s.queue[i])) {
        queue.push(...queue.splice(1, 1))
      }
      this.set({ queue })
    }
    const entry = queue[cyclic ? (next + queue.length) % queue.length : next]
    if (entry) await this.start(entry.id, 0, direction > 0 && s.mode === 'wave' && s.phase === 'Playing')
  }

  private seeking: object | undefined
  seek = async (ms: number) => {
    const s = this.state()
    if (!Number.isFinite(ms) || !s.active || s.duration <= 0 || s.phase === 'Loading') return
    const position = Math.max(0, Math.min(ms, s.duration))
    const request = this.seeking = {}
    this.listening?.anchor()
    this.set({ position, progressRevision: s.progressRevision + 1 })
    try { await this.control(adapter => adapter.seek?.(position)) }
    finally { if (this.seeking === request) this.seeking = undefined }
  }

  private async applyVolume(adapter: PlaybackAdapter) {
    const s = this.state()
    await adapter.setMuted?.(s.muted)
    await adapter.setVolume?.(s.muted && !adapter.setMuted ? 0 : s.volume)
  }
  setVolume = (volume: number) => {
    if (!Number.isFinite(volume)) return
    this.set({ volume: Math.max(0, Math.min(1, volume)) })
    void this.control(adapter => this.applyVolume(adapter))
  }
  mute = () => {
    this.set({ muted: !this.state().muted })
    void this.control(adapter => this.applyVolume(adapter))
  }
  toggleRepeat = () => {
    if (this.state().mode === 'wave') return
    const repeat = this.state().repeat
    this.set({ repeat: repeat === 'off' ? 'one' : repeat === 'one' ? 'all' : 'off' })
  }
  toggleShuffle = () => {
    const { queue, active, shuffle, mode } = this.state()
    if (mode === 'wave') { this.set({ shuffle: !shuffle }); return }
    const split = queue.findIndex(item => item.id === active) + 1
    this.set({ shuffle: !shuffle, queue: shuffle ? [...queue].sort((a, b) => a.rank - b.rank)
      : [...queue.slice(0, split), ...this.shuffled(queue.slice(split))] })
  }
  enqueue = (track: T, next = false) => {
    this.leaveWave()
    const { queue, active } = this.state()
    const at = next ? queue.findIndex(item => item.id === active) + 1 : queue.length
    const entry = this.entry(track)
    const normal = [...queue].sort((a, b) => a.rank - b.rank)
    const normalAt = next ? normal.findIndex(item => item.id === active) + 1 : normal.length
    normal.splice(normalAt, 0, entry)
    const ranks = new Map(normal.map((item, rank) => [item.id, rank]))
    this.set({ queue: [...queue.slice(0, at), entry, ...queue.slice(at)].map(item => ({ ...item, rank: ranks.get(item.id)! })) })
  }
  move = (id: number, target: number) => {
    const queue = this.state().queue.slice()
    const from = queue.findIndex(e => e.id === id)
    const to = queue.findIndex(e => e.id === target)
    if (from < 0 || to < 0 || from === to) return
    queue.splice(to, 0, queue.splice(from, 1)[0]!)
    this.set({ mode: 'manual', queue: queue.map((item, rank) => ({ ...item, rank })) })
  }
  remove = (id: number) => {
    if (this.state().active === id) this.stop()
    this.set({ mode: 'manual', queue: this.state().queue.filter(entry => entry.id !== id) })
  }
  beginWave = () => { this.clear(); this.set({ mode: 'wave' }) }
  leaveWave = () => { if (this.state().mode === 'wave') this.set({ mode: 'manual' }) }
  appendWave(tracks: readonly T[]) {
    const { mode, queue, active } = this.state()
    if (mode !== 'wave') return
    const index = queue.findIndex(entry => entry.id === active)
    const remaining = waveQueueSize - (queue.length - index - 1)
    const future = queue.slice(Math.max(0, index))
    const seen = new Set(future.map(entry => trackKey(entry.track)))
    const next: Entry<T>[] = []
    for (const track of tracks) {
      if (next.length >= remaining) break
      const key = trackKey(track)
      if (seen.has(key)) continue
      seen.add(key)
      next.push(this.entry(track))
    }
    if (next.length) this.set({ queue: [...queue.slice(0, Math.max(0, index)).filter(entry => !seen.has(trackKey(entry.track))),
      ...future, ...next] })
  }
  replaceWaveUpcoming(tracks: readonly T[]) {
    const { mode, queue, active } = this.state()
    if (mode !== 'wave') return
    const split = queue.findIndex(entry => entry.id === active) + 1
    const upcoming = queue.slice(split)
    const existing = new Map(upcoming.map(entry => [trackKey(entry.track), entry]))
    const seen = new Set(active === null ? [] : queue.filter(entry => entry.id === active).map(entry => trackKey(entry.track)))
    const next: Entry<T>[] = []
    for (const track of tracks) {
      if (next.length >= waveQueueSize) break
      const key = trackKey(track)
      if (seen.has(key)) continue
      seen.add(key)
      next.push(existing.get(key) ?? this.entry(track))
    }
    if (upcoming.length === next.length && upcoming.every((entry, i) => entry === next[i])) return
    const before = queue.slice(0, split).filter(entry => entry.id === active || !seen.has(trackKey(entry.track)))
    this.set({ queue: [...before, ...next] })
  }
  waitForWave() {
    const { mode, phase } = this.state()
    if (mode !== 'wave' || (phase !== 'Error' && phase !== 'Ended')) return
    void this.release().catch(() => {})
    this.set({ queue: [], active: null, phase: 'Idle', position: 0, mediaPosition: null, duration: 0, error: '', playbackRate: defaultPlaybackRate })
  }
  stop = () => {
    this.listening?.finish('switched')
    const stopped = this.release()
    const epoch = this.epoch
    this.set({ active: null, phase: 'Idle', position: 0, mediaPosition: null, duration: 0, error: '', mode: 'manual', playbackRate: defaultPlaybackRate })
    void stopped.catch(error => this.fail(epoch, error))
  }
  clear = () => { this.stop(); this.set({ queue: [] }) }

  restore(tracks: T[], saved: Pick<PlayerState<T>, 'position' | 'volume' | 'muted' | 'shuffle' | 'repeat'>,
    index: number, ranks: number[]) {
    const queue = tracks.map((track, i) => ({ ...this.entry(track), rank: ranks[i] ?? i }))
    const current = queue[index]
    this.stop()
    this.set({ ...saved, queue, active: current?.id ?? null, phase: current ? 'Paused' : 'Idle',
      duration: current?.track.durationMs ?? 0, position: current ? saved.position : 0 })
  }

  reconcile(tracks: T[], keep?: (track: T) => boolean) {
    const { queue, active } = this.state()
    const library = new Map(tracks.map(track => [trackKey(track), track]))
    const updated = queue.flatMap(entry => {
      const track = library.get(trackKey(entry.track))
      return track ? [{ ...entry, track }] : keep?.(entry.track) ? [entry] : []
    })
    if (active !== null && !updated.some(item => item.id === active)) this.stop()
    this.set({ queue: updated })
  }
}
