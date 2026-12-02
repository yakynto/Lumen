import { randomUUID } from 'node:crypto'
import type { TrackLibrary } from '../library/TrackLibrary'
import { artworkUrl, playlistLink } from '../providers/soundcloud/links'
import { fromPlaylistSound, playlistTrackLimit } from '../providers/soundcloud/metadata'
import type { PlaylistImportResult, PlaylistPreparation } from '../types/soundcloudImport'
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

export class SoundCloudPlaylistImport {
  private pending = new Map<string, { url: string; name: string; artwork: string | null; expires: number }>()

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
    const token = randomUUID()
    const now = Date.now()
    for (const [id, record] of this.pending) if (record.expires <= now) this.pending.delete(id)
    if (this.pending.size >= 8) this.pending.delete(this.pending.keys().next().value!)
    this.pending.set(token, { url: link.url, ...details, expires: now + 180_000 })
    return { status: 'ready', url: link.url, token }
  }

  save(token: unknown, raw: unknown): PlaylistImportResult {
    if (typeof token !== 'string' || !/^[a-f\d-]{36}$/.test(token)) throw new Error('Invalid playlist token')
    if (!this.enabled()) return { status: 'disabled' }
    const prepared = this.pending.get(token)
    this.pending.delete(token)
    if (!prepared || prepared.expires <= Date.now()) return { status: 'save-failed' }
    if (!raw || typeof raw !== 'object') throw new Error('Invalid playlist batch')
    const { total, sounds } = raw as { total?: unknown; sounds?: unknown }
    if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0 || total > playlistTrackLimit ||
        !Array.isArray(sounds) || sounds.length > total) throw new Error('Invalid playlist batch')
    if (!total) return { status: 'empty' }
    const tracks = new Map<string, Track>()
    for (const sound of sounds) {
      const track = fromPlaylistSound(sound)
      if (!track || tracks.has(track.trackId)) continue
      const known = this.library.find(track.providerId, track.trackId)
      tracks.set(track.trackId, known ? { ...track, artist: track.artist ?? known.artist,
        artwork: track.artwork ?? known.artwork, durationMs: track.durationMs ?? known.durationMs } : track)
    }
    if (!tracks.size) return { status: 'no-tracks' }
    const result = this.library.saveCollection([...tracks.values()], prepared)!
    return result.existing ? { status: 'existing', playlistId: result.playlistId, count: result.count } :
      { status: 'imported', playlistId: result.playlistId, count: result.count, skipped: total - result.count }
  }

  reset() { this.pending.clear() }
}
