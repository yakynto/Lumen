import type { PlaylistImportProblem, PlaylistImportProgress, PlaylistSoundBatch } from '../../types/soundcloudImport'
import { playlistTrackLimit } from './metadata'
import type { WidgetTransport } from './WidgetFrame'

type ReadResult = { status: 'ready'; batch: PlaylistSoundBatch } | { status: PlaylistImportProblem }

function counts(value: unknown): PlaylistImportProgress | undefined {
  if (!value || typeof value !== 'object') return
  const { processed, total } = value as Partial<PlaylistImportProgress>
  if (typeof processed === 'number' && typeof total === 'number' && Number.isSafeInteger(processed) &&
      Number.isSafeInteger(total) && processed >= 0 && processed <= total && total <= playlistTrackLimit) return { processed, total }
}

export function readPlaylist(frame: WidgetTransport, url: string, signal: AbortSignal,
  progress: (value: PlaylistImportProgress) => void): Promise<ReadResult> {
  if (signal.aborted) return Promise.resolve({ status: 'cancelled' })
  return new Promise(resolve => {
    const cancel = () => finish({ status: 'cancelled' })
    const deadline = () => finish({ status: 'timeout' })
    const overall = setTimeout(deadline, 155_000)
    let idle = setTimeout(deadline, 35_000)
    let processed = -1
    let finished = false
    function finish(result: ReadResult) {
      if (finished) return
      finished = true
      clearTimeout(overall)
      clearTimeout(idle)
      signal.removeEventListener('abort', cancel)
      frame.close(true)
      resolve(result)
    }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      frame.open(url, null, (type, value) => {
        if (finished) return
        if (type === 'offline') finish({ status: 'network' })
        if (type === 'error') finish({ status: 'unavailable' })
        if (type === 'playlist-too-large') finish({ status: 'too-large' })
        if (type === 'playlist-progress') {
          const next = counts(value)
          if (next && next.processed > processed) {
            processed = next.processed
            clearTimeout(idle)
            idle = setTimeout(deadline, 35_000)
            progress(next)
          }
        }
        if (type === 'playlist-ready') {
          const raw = value as PlaylistSoundBatch | null
          const valid = raw && Array.isArray(raw.sounds) && counts({ processed: raw.sounds.length, total: raw.total })
          finish(valid ? { status: 'ready', batch: raw } : { status: 'unavailable' })
        }
      }, true)
    } catch { finish({ status: navigator.onLine ? 'unavailable' : 'network' }) }
  })
}
