import type { ChartRequest } from './RegionalTrendingService'
import { normalized } from './recordings'

const markets = { ru: 1.4, by: 1.15, kz: 1.15, uz: 1, am: 0.8, az: 0.8, kg: 0.8, tj: 0.8, tm: 0.8 }
const day = 86_400_000

interface Song { id: string; title: string; artist: string }
export interface RankedSong extends Song { durationMs: number; score: number; rank: number }

async function json(request: ChartRequest, url: string, signal: AbortSignal) {
  try {
    const response = await request(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(8500)]),
      credentials: 'omit', redirect: 'error' })
    if (!response.ok) { void response.body?.cancel().catch(() => {}); return null }
    const reader = response.body?.getReader()
    if (!reader) return null
    try {
      const decoder = new TextDecoder()
      let size = 0, body = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return JSON.parse(body + decoder.decode())
        size += value.byteLength
        if (size > 1_500_000) return null
        body += decoder.decode(value, { stream: true })
      }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
  } catch { return null }
}

export async function appleMusicCharts(request: ChartRequest, signal: AbortSignal) {
  const feeds = await Promise.all(Object.entries(markets).map(async ([market, weight]) => {
    const feed = (await json(request, 'https://rss.marketingtools.apple.com/api/v2/' + market +
      '/music/most-played/100/songs.json', signal))?.feed
    const updated = typeof feed?.updated === 'string' ? Date.parse(feed.updated) : NaN
    if (!(updated >= Date.now() - 3 * day && updated <= Date.now() + day) || !Array.isArray(feed.results)) return null
    const songs: { song: Song; rank: number }[] = []
    for (const [index, row] of feed.results.slice(0, 100).entries()) {
      if (typeof row?.id !== 'string' || !/^\d{1,15}$/.test(row.id) || typeof row.name !== 'string' ||
          !row.name.trim() || row.name.length > 200 || typeof row.artistName !== 'string' ||
          !row.artistName.trim() || row.artistName.length > 200) continue
      songs.push({ song: { id: row.id, title: row.name.trim(), artist: row.artistName.trim() }, rank: index + 1 })
    }
    return songs.length ? { songs, updated, market, weight } : null
  }))
  const current = feeds.filter(feed => feed !== null)
  if (!current.length) return null
  const scores = new Map<string, { song: Song; market: string; score: number }>()
  for (const { market, weight, songs } of current) {
    const seen = new Set<string>()
    for (const { song, rank } of songs) {
      const key = JSON.stringify([normalized(song.artist), normalized(song.title)])
      if (seen.has(key)) continue
      seen.add(key)
      const row = scores.get(key) ?? { song, market, score: 0 }
      row.score += weight / (15 + rank)
      scores.set(key, row)
    }
  }
  const ranked = [...scores.values()].sort((a, b) => b.score - a.score).slice(0, 100)
  const byMarket = new Map<string, Set<string>>()
  for (const { song, market } of ranked) {
    const ids = byMarket.get(market) ?? new Set<string>()
    ids.add(song.id)
    byMarket.set(market, ids)
  }
  const durations = new Map<string, number>()
  let limited = false
  await Promise.all([...byMarket].flatMap(([market, values]) => {
    const ids = [...values]
    return Array.from({ length: Math.ceil(ids.length / 25) }, async (_, index) => {
      const batch = ids.slice(index * 25, (index + 1) * 25)
      const results = (await json(request, 'https://itunes.apple.com/lookup?entity=song&country=' + market +
        '&id=' + batch.join(','), signal))?.results
      if (!Array.isArray(results)) { limited = true; return }
      for (const track of results) {
        if (track?.kind !== 'song' || !batch.includes(String(track.trackId)) || !Number.isSafeInteger(track.trackTimeMillis) ||
            track.trackTimeMillis <= 0) continue
        durations.set(String(track.trackId), track.trackTimeMillis)
      }
    })
  }))
  const entries: RankedSong[] = ranked.flatMap(({ song, score }, index) => {
    const durationMs = durations.get(song.id)
    return durationMs ? [{ ...song, durationMs, rank: index + 1, score: score / ranked[0]!.score }] : []
  })
  return { entries, limited, source: { provider: 'appleMusic' as const, countries: current.map(feed => feed.market.toUpperCase()),
    through: new Date(Math.min(...current.map(feed => feed.updated))).toISOString().slice(0, 10) } }
}
