import { createStore } from 'zustand/vanilla'
import type { PlaybackEngine, PlayerState } from '../playback/PlaybackEngine'
import type { DesktopAPI } from '../types/desktop'
import type { LibraryTrack } from '../types/library'
import type { TrackKey } from '../types/track'
import { waveRecentLimit, waveRefillThreshold, type WavePlay, type WaveRequest, type WaveSeed } from '../types/wave'

export type WaveStatus = 'idle' | 'searching' | 'playing' | 'waiting'
type WaveAPI = Pick<DesktopAPI, 'startWave' | 'fillWave' | 'stopWave'>

interface Session {
  id: number
  recent: WavePlay[]
  failed: TrackKey[]
  started: boolean
  loading: boolean
  revision: number
  replan: boolean
  rotate: boolean
  sequence: number
  timer?: ReturnType<typeof setTimeout>
}

const key = ({ providerId, trackId }: TrackKey) => ({ providerId, trackId })

export class WavePlayback {
  readonly store = createStore<{ status: WaveStatus; direction: string }>(() => ({ status: 'idle', direction: '' }))
  private session: Session | undefined
  private serial = 0
  get intent() { return this.serial }

  constructor(private readonly playback: PlaybackEngine<LibraryTrack>, private readonly api: WaveAPI,
    private readonly canPlay: (track: LibraryTrack) => boolean) {
    playback.store.subscribe((next, previous) => {
      const session = this.session
      if (!session) return
      if (next.mode !== 'wave') {
        this.end(session)
        return
      }
      if (next.active === previous.active && next.phase === previous.phase && next.queue === previous.queue) return
      const track = next.queue.find(entry => entry.id === next.active)?.track
      if (track && next.phase === 'Loading' && (next.active !== previous.active || previous.phase === 'Ended')) {
        session.recent.push({ track: key(track), at: Date.now(), sequence: ++session.sequence })
        if (session.recent.length > waveRecentLimit) session.recent.shift()
      }
      if (track && next.phase === 'Error' && previous.phase !== 'Error') {
        session.failed.push(key(track))
        if (session.failed.length > waveRecentLimit) session.failed.shift()
      }
      queueMicrotask(() => this.advance(session))
    })
  }

  start = async (seed?: WaveSeed, direction = '') => {
    if (this.session && !seed) return
    this.playback.beginWave()
    const session: Session = { id: ++this.serial, recent: [], failed: [], started: false, loading: false,
      revision: 0, replan: false, rotate: false, sequence: 0 }
    this.session = session
    this.store.setState({ status: 'searching', direction })
    try {
      await this.api.startWave(session.id, seed)
      if (this.session !== session) return
      session.started = true
      await this.fill(session)
    } catch (error) {
      if (this.session === session) {
        this.playback.clear()
        throw error
      }
    }
  }

  stop = () => { if (this.session) this.playback.clear() }

  refresh = () => this.replan(false)
  rebuild = () => this.replan(true)

  private replan(rotate: boolean) {
    const session = this.session
    if (!session) return
    session.revision++
    session.replan = true
    session.rotate ||= rotate
    clearTimeout(session.timer)
    delete session.timer
    this.advance(session)
  }

  private end(session: Session) {
    this.session = undefined
    clearTimeout(session.timer)
    this.store.setState({ status: 'idle', direction: '' })
    void this.api.stopWave(session.id).catch(() => {})
  }

  private context(session: Session, state: PlayerState<LibraryTrack>): WaveRequest {
    const index = state.queue.findIndex(entry => entry.id === state.active)
    return { session: session.id, current: index < 0 ? null : key(state.queue[index]!.track),
      upcoming: state.queue.slice(index + 1).map(entry => key(entry.track)),
      recent: session.recent.slice(), failed: session.failed.slice(), ...(session.replan ? { replan: true, rotate: session.rotate } : {}) }
  }

  private advance(session: Session) {
    if (this.session !== session || !session.started) return
    const state = this.playback.state()
    const { upcoming } = this.context(session, state)
    const waiting = state.active === null || state.phase === 'Ended' || state.phase === 'Error'
    if (waiting && upcoming.length) {
      void this.playback.step(1)
      return
    }
    if (waiting) this.playback.waitForWave()
    if (!waiting) this.store.setState({ status: 'playing' })
    if (!session.loading && !session.timer && (session.replan || upcoming.length <= waveRefillThreshold)) void this.fill(session)
  }

  private async fill(session: Session) {
    if (session.loading) return
    session.loading = true
    const revision = session.revision
    const requested = this.playback.state()
    let retry = 15_000
    try {
      const batch = await this.api.fillWave(this.context(session, requested))
      if (this.session !== session || revision !== session.revision) return
      retry = batch.retryMs
      if (batch.replace) {
        if (requested.active !== this.playback.state().active) {
          retry = 0
          return
        }
        this.playback.replaceWaveUpcoming(batch.tracks.filter(this.canPlay))
        session.replan = false
        session.rotate = false
      } else if (!session.replan) this.playback.appendWave(batch.tracks.filter(this.canPlay))
    } catch { /* Retry a transient IPC or source failure. */ }
    finally {
      session.loading = false
      if (this.session === session) {
        const state = this.playback.state()
        const { upcoming } = this.context(session, state)
        const waiting = state.active === null || state.phase === 'Ended' || state.phase === 'Error'
        if (waiting && !upcoming.length) this.store.setState({ status: retry <= 1000 ? 'searching' : 'waiting' })
        if (revision === session.revision && (session.replan || upcoming.length <= waveRefillThreshold)) {
          session.timer = setTimeout(() => {
            delete session.timer
            this.advance(session)
          }, retry)
        }
        this.advance(session)
      }
    }
  }
}
