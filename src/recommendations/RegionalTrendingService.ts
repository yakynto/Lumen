import { setTimeout as delay } from 'node:timers/promises'
import type { ChartSource } from '../types/recommendations'
import { normalized } from './recordings'
import { appleMusicCharts } from './AppleMusicCharts'

export const day = 86_400_000
const countries = ['RU', 'KZ', 'BY', 'UZ', 'AM', 'AZ', 'KG', 'TJ', 'TM']

export interface ChartTrack { title: string; artist: string }
export interface ChartSelection { source: ChartSource; entries: ChartTrack[] }
export type ChartRequest = (url: string, options: RequestInit) => Promise<Response>

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function chartTrack(title: unknown, artist: unknown): ChartTrack | undefined {
  return typeof title === 'string' && typeof artist === 'string' && title.trim() && artist.trim() &&
    title.length <= 180 && artist.length <= 160 ? { title: title.trim(), artist: artist.trim() } : undefined
}

async function boundedJson(response: Response) {
  if (!response.body) throw new Error('Empty chart response')
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let length = 0, body = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return JSON.parse(body + decoder.decode()) as unknown
      length += value.byteLength
      if (length > 850_000) throw new Error('Chart response too large')
      body += decoder.decode(value, { stream: true })
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}

function entryKey(entry: ChartTrack) { return JSON.stringify([normalized(entry.artist), normalized(entry.title)]) }

export class RegionalTrendingService {
  private backoffUntil = 0

  constructor(private readonly request: ChartRequest) {}

  appleCharts(signal: AbortSignal) { return appleMusicCharts(this.request, signal) }

  private async radio(country: string | null, days: 7 | 30, signal: AbortSignal) {
    if (Date.now() < this.backoffUntil) return null
    const url = new URL('https://api.tuneping.com/v1/charts/tracks')
    url.searchParams.set('limit', '65')
    url.searchParams.set('days', String(days))
    if (country) url.searchParams.set('country', country)
    const response = await this.request(url.href, { credentials: 'omit', redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]) }).catch(() => null)
    if (!response?.ok) {
      if (response) void response.body?.cancel().catch(() => {})
      if (response?.status === 429 || response?.status === 503) {
        const header = response.headers.get('retry-after')
        const retry = header && /^\d+$/.test(header) ? Date.now() + Number(header) * 1000 : Date.parse(header ?? '')
        this.backoffUntil = Math.max(this.backoffUntil, Date.now() + 60_000, Number.isFinite(retry) ? retry : 0)
      }
      return null
    }
    const payload = asRecord(await boundedJson(response).catch(() => null))
    const through = asRecord(payload.window).to
    if (!Array.isArray(payload.data) || typeof through !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(through) ||
        !(Date.parse(through) >= Date.now() - 7 * day)) return null
    const entries = payload.data.flatMap(item => {
      const row = asRecord(item), track = asRecord(row.track)
      const entry = chartTrack(track.title, track.artist_credit ?? asRecord(track.artist).name)
      const rank = row.rank
      return entry && typeof rank === 'number' && Number.isInteger(rank) && rank > 0 && rank <= 65
        ? [{ entry, rank }] : []
    })
    return { country, through, entries }
  }

  async radioCharts(regional: boolean, signal: AbortSignal): Promise<ChartSelection | null> {
    const feeds: (string | null)[] = regional ? countries : [null]
    const charts = []
    for (let i = 0; i < feeds.length; i += 2) {
      if (i > 0) await delay(1050, undefined, { signal })
      const pair = await Promise.all(feeds.slice(i, i + 2).map(async country => ({ country, weekly: await this.radio(country, 7, signal) })))
      charts.push(...pair.flatMap(({ weekly }) => weekly?.entries.length ? [weekly] : []))
    }
    if (!charts.length) return null

    if (regional) await delay(1050, undefined, { signal })
    const baselines = await Promise.all(charts.slice(0, 2).map(chart => this.radio(chart.country, 30, signal)))
    const scores = new Map<string, { entry: ChartTrack; weight: number }>()
    for (const [index, chart] of charts.entries()) {
      const monthly = baselines[index]
      const pastRanks = new Map(monthly?.entries.map(item => [entryKey(item.entry), item.rank]))
      const seen = new Set<string>()
      for (const { entry, rank } of chart.entries) {
        const key = entryKey(entry)
        if (seen.has(key)) continue
        seen.add(key)
        const rise = pastRanks.size ? Math.max(0, (pastRanks.get(key) ?? 66) - rank) / 65 : 0
        const weight = (1 + 0.25 * rise) / (10 + rank)
        scores.set(key, { entry, weight: (scores.get(key)?.weight ?? 0) + weight })
      }
    }
    return { source: { provider: 'tuneping', countries: charts.flatMap(chart => chart.country ? [chart.country] : []),
      through: charts.map(chart => chart.through).sort()[0]! },
    entries: [...scores.values()].sort((a, b) => b.weight - a.weight).slice(0, 100).map(value => value.entry) }
  }

  async communityChart(signal: AbortSignal): Promise<ChartSelection | null> {
    for (const range of ['this_week', 'week']) {
      const response = await this.request('https://api.listenbrainz.org/1/stats/sitewide/recordings?count=100&range=' + range,
        { credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]) }).catch(() => null)
      if (!response?.ok) { void response?.body?.cancel().catch(() => {}); return null }
      if (response.status === 204) continue
      const payload = asRecord(asRecord(await boundedJson(response).catch(() => null)).payload)
      const entries = Array.isArray(payload.recordings) ? payload.recordings.flatMap(item => {
        const raw = asRecord(item), entry = chartTrack(raw.track_name, raw.artist_name)
        return entry ? [entry] : []
      }) : []
      const end = typeof payload.to_ts === 'number' ? new Date(payload.to_ts * 1000) : null
      if (entries.length) return { source: { provider: 'listenbrainz', countries: [],
        through: end && Number.isFinite(end.valueOf()) ? end.toISOString().slice(0, 10) : null }, entries: entries.slice(0, 100) }
    }
    return null
  }
}
