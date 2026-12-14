import { extname } from 'node:path'
import type { TrackLibrary } from '../library/TrackLibrary'
import { parseLyricsFormat, timedLyrics, lyricsTextLimit } from '../lyrics/LyricsFormats'
import type { LyricsCandidate } from '../lyrics/LyricsCandidates'
import type { LocalLyricsCatalog } from '../lyrics/LyricsProviderManager'
import { readTags } from '../providers/LocalProvider'
import { lyricsFormats } from '../types/lyrics'
import type { Track } from '../types/track'
import { readLyricsFile } from './lyricsFiles'
import { currentIdentity } from '../services/localFile'

function localCandidate(track: Track, key: string, match: LyricsCandidate['match']): LyricsCandidate {
  return { key, title: track.title, artist: track.artist ?? '', album: track.album, match,
    durationSeconds: track.durationMs === null ? null : track.durationMs / 1000 }
}

export function localLyrics(library: TrackLibrary): LocalLyricsCatalog[] {
  return [{
    id: 'embedded', name: 'Audio tags',
    async find(track, signal) {
      const source = library.localSource(track.trackId)
      if (!source?.identity) return []
      const { common } = await readTags(source.path, source.identity, signal, true)
      return (common.lyrics ?? []).slice(0, 8).flatMap((tag, index) => {
        const sync = tag.timeStampFormat === 2 ? timedLyrics(tag.syncText.filter(item =>
          Number.isSafeInteger(item.timestamp) && item.timestamp! >= 0 && item.timestamp! <= (track.durationMs ?? 3_600_000) + 2000 &&
          item.text.length <= lyricsTextLimit).map(item => ({ text: item.text, timeMs: item.timestamp! }))) : null
        const value = tag.text ?? ''
        const match = sync ?? parseLyricsFormat('lrc', value) ?? parseLyricsFormat('txt', value)
        const key = `${source.identity}:${tag.language ?? ''}:${tag.descriptor ?? ''}:${index}`
        return match ? [localCandidate(track, key, match)] : []
      })
    },
  }, {
    id: 'sidecar', name: 'Sidecar file',
    async find(track, signal) {
      const source = library.localSource(track.trackId)
      if (!source?.identity || await currentIdentity(source.path) !== source.identity) return []
      const base = source.path.slice(0, -extname(source.path).length)
      const found: LyricsCandidate[] = []
      for (const format of lyricsFormats) {
        signal?.throwIfAborted()
        const file = await readLyricsFile(`${base}.${format}`, true).catch(() => null)
        const match = file && parseLyricsFormat(file.format, file.content)
        if (match) found.push(localCandidate(track, `${source.identity}:${format}`, match))
      }
      return found
    },
  }]
}
