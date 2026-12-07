import { Worker } from 'node:worker_threads'
import { parseTrackKey } from './libraryRequests'
import { statisticsPeriods, type ListeningCheckpoint, type StatisticsPeriod, type StatisticsReport } from '../types/statistics'

export function parseStatisticsPeriod(value: unknown): StatisticsPeriod {
  for (const period of statisticsPeriods) if (value === period) return period
  throw new Error('Invalid statistics period')
}

function record(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid statistics checkpoint')
  return value as Record<string, unknown>
}

const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max

export function parseListeningCheckpoint(value: unknown, now = Date.now()): ListeningCheckpoint {
  const { id, seq, track, duration, spans, end, wave } = record(value)
  if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) ||
      !integer(seq, 1, Number.MAX_SAFE_INTEGER) || !(duration === null || integer(duration, 1, Number.MAX_SAFE_INTEGER)) ||
      !Array.isArray(spans) || spans.length > 100 ||
      !(end === null || end === 'ended' || end === 'switched' || end === 'interrupted')) {
    throw new Error('Invalid statistics checkpoint')
  }
  const intervals = spans.map(raw => {
    const { end, ms, mediaMs } = record(raw)
    if (!integer(end, now - 86_400_000, now + 60_000) || !integer(ms, 1, 120_000)) throw new Error('Invalid listening interval')
    if (mediaMs === undefined) return { end, ms }
    if (!integer(mediaMs, Math.ceil(ms / 2), 2 * ms)) throw new Error('Invalid listening coverage')
    return { end, ms, mediaMs }
  })
  const checkpoint: ListeningCheckpoint = { id, seq, track: parseTrackKey(track), duration, spans: intervals, end }
  if (wave === undefined) return checkpoint
  const { skip } = record(wave)
  if (!end || typeof skip !== 'boolean' || (skip && end !== 'switched')) throw new Error('Invalid Wave listening outcome')
  return { ...checkpoint, wave: { skip } }
}

export class StatisticsReader {
  private worker: Worker | undefined
  private serial = 0
  private pending = new Map<number, (report?: StatisticsReport) => void>()

  constructor(private readonly path: string) {}

  query(period: StatisticsPeriod) {
    if (this.pending.size >= 8) return Promise.reject(new Error('Statistics reader is busy'))
    const worker = this.worker ??= this.open()
    return new Promise<StatisticsReport>((resolve, reject) => {
      const id = ++this.serial
      this.pending.set(id, report => report ? resolve(report) : reject(new Error('Could not read statistics')))
      worker.postMessage({ id, period })
    })
  }

  private open() {
    const worker = new Worker(new URL('./statistics-worker.mjs', import.meta.url), { workerData: this.path })
    worker.on('message', ({ id, report }: { id: number; report?: StatisticsReport }) => {
      if (worker !== this.worker) return
      this.pending.get(id)?.(report)
      this.pending.delete(id)
    })
    worker.on('error', error => console.error(error))
    worker.on('exit', () => { if (worker === this.worker) this.close() })
    return worker
  }

  close() {
    void this.worker?.terminate()
    this.worker = undefined
    for (const finish of this.pending.values()) finish()
    this.pending.clear()
  }
}
