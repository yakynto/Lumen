import { randomUUID } from 'node:crypto'
import type { TrackLibrary } from '../library/TrackLibrary'
import { artworkUrl, playlistLink } from '../providers/soundcloud/links'
import { fromPlaylistSound, playlistSkip, playlistTrackLimit, readPlaylistSkip } from '../providers/soundcloud/metadata'
import { canRetryPlaylistTrack, type PlaylistImportResult, type PlaylistPreparation,
  type PlaylistRetryPreparation, type PlaylistRetryResult, type PlaylistSkip } from '../types/soundcloudImport'
import type { Track } from '../types/track'

type Request = (url: string, init: RequestInit) => Promise<Response>
const close = (response: Response) => { void response.body?.cancel().catch(() => {}) }

async function resolveLink(raw: unknown, request: Request) {
  let link = playlistLink(raw)
  const signal = AbortSignal.timeout(6000)
  for (let i = 0; i < 4 && link.status === 'short'; i++) {
    try {
      const response = await request(link.url, { signal, redirect: 'manual', credentials: 'omit' })
      close(response)
      const location = response.headers.get('location')
      if (response.status < 300 || response.status >= 400 || !location) return { status: 'unavailable' } as const
      link = playlistLink(new URL(location, link.url).href)
    } catch { return { status: 'network' } as const }
  }
  return link
}

export async function playlistDetails(url: string, request: Request): Promise<{ name: string; artwork: string | null } | null> {
  const [, author, , slug] = new URL(url).pathname.split('/')
  const fallback = { name: (author + ' / ' + slug?.replace(/-/g, ' ')).slice(0, 80), artwork: null }
  const embed = new URL('https://soundcloud.com/oembed')
  embed.searchParams.set('format', 'json')
  embed.searchParams.set('url', url)
  try {
    const response = await request(embed.href, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(4500) })
    if (!response.ok) {
      close(response)
      return [401, 404, 410].includes(response.status) ? null : fallback
    }
    const reader = response.body?.getReader()
    if (!reader) return fallback
    let text = '', size = 0
    const decoder = new TextDecoder()
    try {
      while (true) {
        const part = await reader.read()
        if (part.done) break
        size += part.value.byteLength
        if (size > 64 * 1024) return fallback
        text += decoder.decode(part.value, { stream: true })
      }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
    const data = JSON.parse(text + decoder.decode()) as { title?: unknown; author_name?: unknown; thumbnail_url?: unknown }
    let title = typeof data.title === 'string' ? data.title.trim() : ''
    const suffix = typeof data.author_name === 'string' && data.author_name.trim() ? ' by ' + data.author_name.trim() : ''
    if (suffix && title.endsWith(suffix)) title = title.slice(0, -suffix.length).trim()
    return { name: title.slice(0, 80) || fallback.name, artwork: artworkUrl(data.thumbnail_url) }
  } catch { return fallback }
}

type ImportTarget = { url: string } & (
  { name: string; artwork: string | null } | { playlistId: number; importId: string; ids: number[] }
)

function readBatch(raw: unknown) {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid playlist batch')
  const { total, sounds, skipped = [] } = raw as { total?: unknown; sounds?: unknown; skipped?: unknown }
  if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0 || total > playlistTrackLimit ||
      !Array.isArray(sounds) || !Array.isArray(skipped) || sounds.length + skipped.length > total) {
    throw new Error('Invalid playlist batch')
  }
  const tracks = new Map<string, Track>()
  const rejected = skipped.map(readPlaylistSkip)
  for (const sound of sounds) {
    const track = fromPlaylistSound(sound)
    if (!track) rejected.push(playlistSkip(sound))
    else if (tracks.has(track.trackId)) rejected.push({ ...playlistSkip(sound), reason: 'duplicate' })
    else tracks.set(track.trackId, track)
  }
  while (tracks.size + rejected.length < total) rejected.push(playlistSkip(null))
  return { tracks, rejected }
}

export class SoundCloudPlaylistImport {
  private pending = new Map<string, ImportTarget & { expires: number }>()

  constructor(private readonly library: TrackLibrary, private readonly request: Request, private readonly enabled: () => boolean) {}

  async prepare(raw: unknown): Promise<PlaylistPreparation> {
    if (!this.enabled()) return { status: 'disabled' }
    const link = await resolveLink(raw, this.request)
    if (link.status === 'short') return { status: 'unavailable' }
    if (link.status !== 'public') return { status: link.status }
    const existing = this.library.sourcePlaylist(link.url)
    if (existing) return { status: 'existing', ...existing }
    const details = await playlistDetails(link.url, this.request)
    if (!this.enabled()) return { status: 'disabled' }
    if (!details) return { status: 'unavailable' }
    return this.issue({ url: link.url, ...details })
  }

  prepareRetry(playlistId: number, entryId: number | null): PlaylistRetryPreparation {
    if (!this.enabled()) return { status: 'disabled' }
    const source = this.library.playlistImportReport(playlistId)
    const link = playlistLink(source?.url)
    if (!source || link.status !== 'public') return { status: 'invalid' }
    const ids = source.report.skipped.filter(track => (entryId === null || entryId === track.id) && canRetryPlaylistTrack(track))
      .map(track => track.id)
    if (!ids.length) return { status: 'invalid' }
    return this.issue({ url: link.url, playlistId, importId: source.report.importId, ids })
  }

  private issue(target: ImportTarget): { status: 'ready'; url: string; token: string } {
    const token = randomUUID()
    const now = Date.now()
    for (const [id, record] of this.pending) if (record.expires <= now) this.pending.delete(id)
    if (this.pending.size >= 8) this.pending.delete(this.pending.keys().next().value!)
    this.pending.set(token, { ...target, expires: now + 180_000 })
    return { status: 'ready', url: target.url, token }
  }

  private take(token: unknown) {
    if (typeof token !== 'string' || !/^[a-f\d-]{36}$/.test(token)) throw new Error('Invalid playlist token')
    const prepared = this.pending.get(token)
    this.pending.delete(token)
    return prepared && prepared.expires > Date.now() ? prepared : undefined
  }

  private withKnownMetadata(track: Track): Track {
    const known = this.library.find(track.providerId, track.trackId)
    return known ? { ...track, artist: track.artist ?? known.artist,
      artwork: track.artwork ?? known.artwork, durationMs: track.durationMs ?? known.durationMs } : track
  }

  save(token: unknown, raw: unknown): PlaylistImportResult {
    if (!this.enabled()) return { status: 'disabled' }
    const prepared = this.take(token)
    if (!prepared || 'playlistId' in prepared) return { status: 'save-failed' }
    const { tracks, rejected } = readBatch(raw)
    if (!tracks.size && !rejected.length) return { status: 'empty' }
    const report = { importId: randomUUID(), count: tracks.size, skipped: rejected.map((track, i) => ({ ...track, id: i + 1 })) }
    const result = this.library.saveCollection([...tracks.values()].map(track => this.withKnownMetadata(track)), { ...prepared, report })!
    return result.existing ? { status: 'existing', playlistId: result.playlistId, count: result.count } :
      { status: 'imported', playlistId: result.playlistId, count: result.count, skipped: rejected.length }
  }

  saveRetry(token: unknown, raw: unknown): PlaylistRetryResult {
    if (!this.enabled()) return { status: 'disabled' }
    const prepared = this.take(token)
    if (!prepared || !('playlistId' in prepared)) return { status: 'save-failed' }
    const source = this.library.playlistImportReport(prepared.playlistId)
    if (!source || source.url !== prepared.url || source.report.importId !== prepared.importId) return { status: 'save-failed' }
    const { tracks, rejected } = readBatch(raw)
    if (!tracks.size && !rejected.length) return { status: 'empty' }
    const byUrl = new Map([...tracks.values()].map(track => [track.metadata.permalink, track]))
    const failures = new Map<string, PlaylistSkip>()
    for (const track of rejected) {
      if (track.trackId) failures.set(track.trackId, track)
      if (track.url) failures.set(track.url, track)
    }
    const selected = new Set(prepared.ids)
    const recovered = new Map<string, Track>()
    const skipped = source.report.skipped.flatMap(entry => {
      if (!selected.has(entry.id) || !canRetryPlaylistTrack(entry)) return [entry]
      const track = entry.trackId ? tracks.get(entry.trackId) : byUrl.get(entry.url)
      if (track) {
        recovered.set(track.trackId, this.withKnownMetadata(track))
        return []
      }
      const latest = failures.get(entry.trackId ?? entry.url!)
      return latest ? [{ ...entry, reason: latest.reason, trackId: latest.trackId ?? entry.trackId,
        title: latest.title ?? entry.title, artist: latest.artist ?? entry.artist,
        artwork: latest.artwork ?? entry.artwork, url: latest.url ?? entry.url }] : [entry]
    })
    const report = this.library.savePlaylistRetry(prepared.playlistId, [...recovered.values()], { ...source.report, skipped })
    return { status: 'retried', report }
  }

  reset() { this.pending.clear() }
}
