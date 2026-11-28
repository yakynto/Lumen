import { createHash } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { parseFile } from 'music-metadata'
import type { MusicProvider, SearchProvider } from '../core/providers'
import type { TrackLibrary } from '../library/TrackLibrary'
import type { Track } from '../types/track'

export const audioExtensions = ['mp3', 'flac', 'wav', 'm4a', 'ogg', 'opus', 'aac', 'aiff']

export class LocalProvider implements MusicProvider {
  readonly id = 'local'
  readonly name = 'Локальные файлы'
  readonly capabilities = {
    playback: false, search: true, auth: false, offline: true, seek: false, volume: false, metadata: true,
  }
  readonly search: SearchProvider

  constructor(private readonly library: TrackLibrary) {
    this.search = { search: async (query, limit) => library.search(this.id, query, limit) }
  }

  // Only main can call this method, using a selection from the native dialog.
  async importSelectedFile(selectedPath: string): Promise<Track> {
    const path = await realpath(selectedPath)
    const extension = extname(path)
    if (!audioExtensions.includes(extension.slice(1).toLowerCase()) || !(await stat(path)).isFile()) {
      throw new Error('Unsupported audio file')
    }
    const { common, format } = await parseFile(path, { skipCovers: true })
    if (!format.codec && !format.container) throw new Error('Unrecognized audio content')
    const track: Track = {
      providerId: this.id, trackId: createHash('sha256').update(path).digest('hex'),
      title: common.title?.trim() || basename(path, extension), artist: common.artist ?? null,
      album: common.album ?? null, artwork: null,
      durationMs: format.duration === undefined ? null : Math.round(format.duration * 1000),
      metadata: { codec: format.codec ?? null, sampleRate: format.sampleRate ?? null,
        channels: format.numberOfChannels ?? null, year: common.year ?? null },
    }
    this.library.save(track, path)
    return track
  }
}
