import { createHash, randomBytes } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { parseFromTokenizer, selectCover } from 'music-metadata'
import { FileTokenizer } from 'strtok3'
import type { MediaSourceProvider, MusicProvider, SearchProvider } from '../core/providers'
import { librarySearch } from '../services/librarySearch'
import type { StoredArtwork, TrackLibrary } from '../library/TrackLibrary'
import type { Track } from '../types/track'
import { audioExtensions, audioMime } from '../services/audioFormats'
import { currentIdentity, openLocalFile } from '../services/localFile'

export { audioExtensions }

type OpenAudio = Awaited<ReturnType<typeof openLocalFile>>

class AudioTokenizer extends FileTokenizer {
  constructor(file: OpenAudio, path: string, signal?: AbortSignal) {
    super(file.handle, {
      fileInfo: { path, size: file.size }, maxBufferSize: 24 * 1024 * 1024,
      ...(signal ? { abortSignal: signal } : {}),
    })
  }
}

async function fingerprintFile(file: OpenAudio, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  const buffer = Buffer.alloc(128 * 1024)
  for (let offset = 0; offset < file.size;) {
    signal?.throwIfAborted()
    const { bytesRead } = await file.handle.read(buffer, 0, Math.min(file.size - offset, buffer.length), offset)
    if (!bytesRead) throw new Error('Audio file truncated during import')
    hash.update(buffer.subarray(0, bytesRead))
    offset += bytesRead
  }
  return hash.digest('hex')
}

export async function readTags(path: string, identity: string, signal?: AbortSignal, lyricsOnly = false) {
  const file = await openLocalFile(path, identity)
  let tokenizer: AudioTokenizer | undefined
  try {
    tokenizer = new AudioTokenizer(file, path, signal)
    return await parseFromTokenizer(tokenizer, lyricsOnly ? { skipCovers: true } : { duration: true })
  } finally {
    if (tokenizer) await tokenizer.close()
    else await file.handle.close()
  }
}

function readArtwork(bytes: Uint8Array): StoredArtwork | undefined {
  if (bytes.length < 12 || bytes.length > 8 * 1024 * 1024) return
  const header = Buffer.from(bytes.subarray(0, 12))
  let mime: string
  if (header.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) mime = 'image/jpeg'
  else if (header.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) mime = 'image/png'
  else if (header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP') mime = 'image/webp'
  else return
  return { hash: createHash('sha256').update(bytes).digest('hex'), mime, bytes }
}

export class LocalProvider implements MusicProvider {
  readonly id = 'local'
  readonly name = 'Локальные файлы'
  readonly capabilities = {
    playback: true, search: true, auth: false, offline: true, seek: true, volume: true, metadata: true,
  }
  readonly search: SearchProvider & { search(query: string, limit: number): Promise<Track[]> }
  readonly mediaSource: MediaSourceProvider = {
    seek: true, volume: true,
    resolve: async track => {
      if (track.providerId !== this.id) return null
      let source = this.library.localSource(track.trackId)
      if (!source || !await this.isAvailable(source.path, source.identity)) return null
      if (!source.mime) {
        await this.import(source.path, undefined, source.trackId)
        source = this.library.localSource(track.trackId)
      }
      return source?.mime ? { url: 'lumen://app/audio/' + source.trackId, mime: source.mime } : null
    },
  }

  constructor(private readonly library: TrackLibrary) {
    this.search = { ...librarySearch(library, this.id), search: async (query, limit) => library.search(this.id, query, limit) }
  }

  // Main calls this with a file selected in a dialog or received from a native drop.
  async importSelectedFile(selectedPath: string): Promise<Track> {
    return (await this.import(selectedPath)).track
  }

  async isAvailable(path: string, identity: string | null): Promise<boolean> {
    try {
      const actual = await currentIdentity(path)
      return identity === null || actual === identity
    } catch { return false }
  }

  async import(selectedPath: string, signal?: AbortSignal, replaceId?: string): Promise<{ track: Track; duplicate: boolean }> {
    signal?.throwIfAborted()
    const path = await realpath(selectedPath)
    const identity = await currentIdentity(path)
    const extension = extname(path)
    const file = await openLocalFile(path, identity)
    let fingerprint: string
    try { fingerprint = await fingerprintFile(file, signal) }
    finally { await file.handle.close() }
    const original = replaceId ? this.library.localSource(replaceId) : null
    const selected = this.library.sourceAtPath(path)
    if (replaceId && (!original || (selected && selected.trackId !== replaceId)
      || (original.fingerprint && original.fingerprint !== fingerprint))) throw new Error('Wrong replacement file')
    const existing = this.library.duplicate(fingerprint)
    if (existing && !replaceId && existing.trackId !== selected?.trackId) {
      signal?.throwIfAborted()
      return { track: existing, duplicate: true }
    }
    const { common, format } = await readTags(path, identity, signal)
    const mime = audioMime(format)
    if (!mime || format.hasAudio === false || format.duration === 0 || !format.sampleRate) {
      throw new Error('Unrecognized audio content')
    }
    if (await currentIdentity(path) !== identity) throw new Error('Audio file changed during import')
    signal?.throwIfAborted()
    if (replaceId && this.library.localSource(replaceId)?.path !== original?.path) {
      throw new Error('Local track changed during replacement')
    }
    const cover = selectCover(common.picture)
    const artwork = cover ? readArtwork(cover.data) : undefined
    const track: Track = {
      providerId: this.id, trackId: replaceId ?? selected?.trackId ?? randomBytes(32).toString('hex'),
      title: common.title?.trim() || basename(path, extension), artist: common.artist ?? null,
      album: common.album ?? null, artwork: artwork ? 'lumen://app/artwork/' + artwork.hash : null,
      durationMs: typeof format.duration === 'number' && Number.isFinite(format.duration)
        ? Math.round(format.duration * 1000) : null,
      metadata: { codec: format.codec ?? null, sampleRate: format.sampleRate ?? null,
        channels: format.numberOfChannels ?? null, year: common.year ?? null,
        genre: common.genre?.join(', ') || null, bpm: common.bpm ?? null, mood: common.mood ?? null, bitrate: format.bitrate ?? null,
        ...(common.language ? { language: common.language } : {}), ...(common.isrc?.[0] ? { isrc: common.isrc[0] } : {}),
        ...(common.musicbrainz_recordingid ? { musicbrainzRecording: common.musicbrainz_recordingid } : {}),
        extension: extension.slice(1).toLowerCase() },
    }
    this.library.save(track, path, artwork, { fingerprint, identity, mime })
    return { track, duplicate: selected?.fingerprint === fingerprint }
  }
}
