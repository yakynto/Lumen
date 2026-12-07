import type { Phase } from './PlaybackEngine'

interface Sample {
  active: number | null
  position: number
  duration: number
  phase: Phase
}

export class ListeningHistory {
  private listened = 0
  private counted = false
  private sampledAt = 0

  reset(now: number) {
    this.listened = 0
    this.counted = false
    this.sampledAt = now
  }

  observe(previous: Sample, next: Sample, now: number, enabled: boolean, rate = 1): boolean {
    if (!enabled || previous.active !== next.active || next.active === null ||
        (next.phase === 'Loading' && (previous.phase === 'Ended' || previous.phase === 'Error' ||
          (next.position === 0 && previous.position > 0)))) {
      this.reset(now)
      return false
    }
    if (previous.phase !== next.phase && next.phase !== 'Ended') {
      this.sampledAt = now
      return false
    }
    if (this.counted || previous.phase !== 'Playing' || previous.position === next.position) return false
    const elapsed = Math.max(0, now - this.sampledAt)
    const progress = (next.position - previous.position) / rate
    this.sampledAt = now
    if (progress <= 0 || progress > Math.min(2500, elapsed + 250)) return false
    this.listened += Math.min(elapsed, progress) * rate
    const threshold = next.duration > 0 ? Math.min(30_000, Math.max(1000, next.duration / 2)) : 30_000
    if (this.listened < threshold) return false
    this.counted = true
    return true
  }
}
