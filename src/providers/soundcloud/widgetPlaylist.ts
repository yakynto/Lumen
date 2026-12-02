import type { PlaylistImportProgress, PlaylistSoundBatch } from '../../types/soundcloudImport'
import { playlistSound, type WidgetPlaylistSound } from './metadata'

export interface PlaylistWidget {
  getSounds(callback: (sounds: unknown[]) => void): void
  getCurrentSound(callback: (sound: unknown) => void): void
  load(url: string, options: { auto_play: false; start_track?: number; callback(): void }): void
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

function reply<T>(request: (callback: (value: T) => void) => void, timeout: number): Promise<T | null> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), timeout)
    try { request(value => { clearTimeout(timer); resolve(value) }) }
    catch { clearTimeout(timer); resolve(null) }
  })
}

function incompleteTrack(entry: unknown): string | null {
  if (!entry || typeof entry !== 'object') return null
  const { id, title, permalink_url } = entry as Record<string, unknown>
  if ((typeof id !== 'string' && (typeof id !== 'number' || !Number.isSafeInteger(id))) || !/^\d{1,24}$/.test(String(id))) return null
  return title == null || permalink_url == null ? String(id) : null
}

export async function collectPlaylist(widget: PlaylistWidget, url: string, entries: unknown[], active: () => boolean,
  progress: (value: PlaylistImportProgress) => void): Promise<PlaylistSoundBatch> {
  const total = entries.length
  const sounds: WidgetPlaylistSound[] = []
  const loaded = new Map<number, WidgetPlaylistSound>()
  const hydrateUntil = performance.now() + 105_000
  progress({ processed: 0, total })
  for (const [index, entry] of entries.entries()) {
    if (!active()) break
    let track = loaded.get(index) ?? playlistSound(entry)
    const partialId = !track && incompleteTrack(entry)
    let attempted = false
    if (partialId && performance.now() < hydrateUntil) {
      attempted = true
      // skip() can start playing in the widget. Reload with the desired index and autoplay disabled instead.
      const ready = await reply<boolean>(done => widget.load(url, { auto_play: false, start_track: index, callback: () => done(true) }), 4500)
      if (!active()) break
      if (ready) {
        const refreshed = await reply<unknown[]>(done => widget.getSounds(done), 700)
        if (Array.isArray(refreshed) && refreshed.length === total) {
          for (let i = index; i < total; i++) {
            const next = playlistSound(refreshed[i])
            if (next && next.id === incompleteTrack(entries[i])) loaded.set(i, next)
          }
          track = loaded.get(index) ?? null
        }
        for (let attempt = 0; !track && attempt < 3 && active(); attempt++) {
          const current = playlistSound(await reply<unknown>(done => widget.getCurrentSound(done), 500))
          if (current?.id === partialId) track = current
          else if (attempt < 2) await wait(160)
        }
      }
    }
    if (!active()) break
    if (track) sounds.push(track)
    const processed = index + 1
    if (attempted || processed % 64 === 0 || processed === total) {
      progress({ processed, total })
      if (processed < total) await wait(0)
    }
  }
  return { total, sounds }
}
