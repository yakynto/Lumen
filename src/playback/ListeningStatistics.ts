import type { ListeningCheckpoint, ListeningEnd } from '../types/statistics'
import type { TrackKey } from '../types/track'

export interface ListeningObserver {
  begin(track: TrackKey, duration: number, wave?: boolean): void
  anchor(position?: number): void
  progress(position: number, duration: number, rate?: number): void
  finish(end: ListeningEnd, skip?: boolean): void
}

const checkpointMs = 1000

// Only adapter progress is evidence of playback. The monotonic clock bounds it;
// the wall clock assigns the resulting intervals to the listener's calendar.
export class ListeningStatistics implements ListeningObserver {
  private track: TrackKey | undefined
  private id = ''
  private seq = 0
  private duration: number | null = null
  private previous: { position: number; at: number } | undefined
  private lastProgressAt: number | undefined
  private spans: ListeningCheckpoint['spans'] = []
  private lastRate = 1
  private timer: ReturnType<typeof setTimeout> | undefined
  private write = Promise.resolve()
  private suspended = false
  private wave = false

  constructor(private readonly save: (value: ListeningCheckpoint) => Promise<void>,
    private readonly monotonic = () => performance.now(), private readonly wall = () => Date.now(),
    private readonly makeId: () => string = () => crypto.randomUUID()) {}

  begin({ providerId, trackId }: TrackKey, duration: number, wave = false) {
    this.track = { providerId, trackId }
    this.wave = wave
    this.duration = duration > 0 ? Math.round(duration) : null
    this.startSession()
  }

  private startSession() {
    this.seq = 0
    this.id = this.makeId()
    this.anchor()
  }

  anchor(position?: number) {
    if (position === undefined && this.spans.length) this.checkpoint()
    this.previous = position === undefined ? undefined : { position, at: this.monotonic() }
    this.lastProgressAt = undefined
  }

  progress(position: number, duration: number, rate = 1) {
    if (!this.track || this.suspended) return
    if (duration > 0) this.duration = Math.round(duration)
    const previous = this.previous
    if (position === previous?.position) return
    const at = this.monotonic()
    this.previous = { position, at }
    if (!previous) return
    const elapsed = at - previous.at
    const advance = (position - previous.position) / rate
    if (advance <= 0 || advance > elapsed + 250 || elapsed > 60_000) return
    const ms = Math.round(Math.min(elapsed, advance))
    if (!ms) return
    this.lastProgressAt = at
    const end = this.wall()
    const mediaMs = Math.max(1, Math.round(ms * rate))
    const last = this.spans.at(-1)
    if (last && this.lastRate === rate && last.ms + ms <= 120_000 && Math.abs(last.end - (end - ms)) <= 2) {
      last.ms += ms
      last.end = end
      if (last.mediaMs !== undefined) last.mediaMs += mediaMs
    } else this.spans.push({ end, ms, ...(rate === 1 ? {} : { mediaMs }) })
    this.lastRate = rate
    if (!this.seq || this.spans.length >= 100) this.checkpoint()
    else if (!this.timer) this.timer = setTimeout(() => this.checkpoint(), checkpointMs)
  }

  private checkpoint(end: ListeningEnd | null = null, skip = false) {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.track || (!this.spans.length && !(end && this.seq))) return
    const value = { id: this.id, seq: ++this.seq, track: this.track, duration: this.duration, spans: this.spans, end,
      ...(this.wave && end ? { wave: { skip } } : {}) }
    this.spans = []
    this.write = this.write.then(() => this.save(value).catch(() => this.save(value))).catch(error =>
      console.error('Could not save listening statistics', error))
  }

  finish(end: ListeningEnd, skip = false) {
    this.checkpoint(end, skip && this.lastProgressAt !== undefined && this.monotonic() - this.lastProgressAt <= 2000)
    this.track = undefined
    this.anchor()
  }

  async flush() {
    this.checkpoint()
    await this.write
  }

  setSuspended(value: boolean) {
    if (this.suspended === value) return
    this.suspended = value
    if (value) this.checkpoint('interrupted')
    this.startSession()
  }
}
