export interface ProgressSample {
  active: number | null
  position: number
  duration: number
  playing: boolean
  rate: number
  revision: number
}

const correctionTime = 180
const projectionLimit = 950

export class PlaybackProgress {
  private sample?: ProgressSample
  private received = 0
  private correction = 0
  private shown = 0

  update(sample: ProgressSample, now: number) {
    const previous = this.sample
    if (previous && sample.active === previous.active && sample.position === previous.position &&
        sample.duration === previous.duration && sample.playing === previous.playing &&
        sample.rate === previous.rate && sample.revision === previous.revision) return

    const before = this.position(now)
    const continuous = previous?.active === sample.active && previous.playing && sample.playing &&
      previous.revision === sample.revision && Math.abs(before - sample.position) <= projectionLimit
    this.sample = sample
    this.received = now
    this.correction = continuous ? before - sample.position : 0
    this.shown = continuous ? before : sample.position
  }

  position(now: number) {
    const sample = this.sample
    if (!sample || sample.active === null) return 0
    const elapsed = Math.max(0, now - this.received)
    const settle = Math.max(correctionTime, this.correction / (sample.rate / 2))
    const projected = sample.position + Math.min(elapsed, projectionLimit) * sample.rate +
      this.correction * Math.max(0, 1 - elapsed / settle)
    const position = sample.playing ? Math.max(this.shown, projected) : sample.position
    return this.shown = Math.min(sample.duration, Math.max(0, position))
  }

  moving(now: number) {
    const sample = this.sample
    return !!sample?.playing && sample.active !== null && this.shown < sample.duration &&
      now - this.received < projectionLimit
  }
}
