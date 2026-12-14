import { createHash, randomUUID } from 'node:crypto'
import { appendFile, mkdir, open, rename, unlink, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { parseRange } from './audioProtocol'
import { animationLimit, chunkSize, mediaLimit, mediaTypes, type MediaKind, type ThemeMedia } from '../types/themeMedia'

function identify(b: Buffer): MediaKind {
  const tag = (start: number, length: number) => b.toString('latin1', start, start + length)
  if (b.length >= 12) {
    if (['GIF87a', 'GIF89a'].includes(tag(0, 6))) return 'gif'
    if (tag(0, 4) === 'RIFF' && tag(8, 4) === 'WEBP' && tag(12, 4) === 'VP8X' && (b[20]! & 2)) return 'webp'
    if (b.readUInt32BE() === 0x1a45dfa3 && b.includes('webm')) return 'webm'
    if (tag(4, 4) === 'ftyp') return tag(8, 4) === 'qt  ' ? 'mov' : 'mp4'
    if (['moov', 'mdat', 'wide'].includes(tag(4, 4))) return 'mov'
  }
  throw new Error('Unsupported wallpaper container')
}

// One bounded upload at a time. Only committed and currently staged hashes are addressable.
export class ThemeMediaStore {
  private upload: { path: string; size: number; digest: ReturnType<typeof createHash>; kind: MediaKind } | undefined
  private busy = false
  private staged = new Map<string, ThemeMedia>()
  constructor(private directory: string, private saved: () => ThemeMedia[]) {}

  private path(hash: string) { return join(this.directory, hash + '.media') }
  private find(hash: unknown) {
    if (typeof hash !== 'string') return
    return this.staged.get(hash) ?? this.saved().find(v => v.hash === hash)
  }

  verify(media: ThemeMedia) {
    const found = this.find(media.hash)
    if (!found || found.size !== media.size || found.kind !== media.kind) throw new Error('Unknown theme media')
  }

  commit(hash: string) { this.staged.delete(hash) }
  discard(hash: unknown) {
    if (typeof hash !== 'string' || !this.staged.delete(hash)) return
    this.removeUnused(hash)
  }
  removeUnused(hash: string) {
    if (!this.find(hash)) void unlink(this.path(hash)).catch(() => {})
  }

  async chunk(offset: unknown, raw: unknown, last: unknown): Promise<ThemeMedia | null> {
    if (this.busy || !(raw instanceof Uint8Array) || !raw.length || raw.length > chunkSize ||
        typeof last !== 'boolean' || typeof offset !== 'number' || !Number.isSafeInteger(offset)) throw new Error('Invalid media chunk')
    this.busy = true
    try {
      if (offset === 0) {
        if (this.upload) await unlink(this.upload.path).catch(() => {})
        await mkdir(this.directory, { recursive: true })
        this.upload = { path: join(this.directory, randomUUID() + '.part'), size: 0, digest: createHash('sha256'),
          kind: identify(Buffer.from(raw.subarray(0, 4096))) }
      }
      const upload = this.upload
      if (!upload || upload.size !== offset || offset + raw.length >
        (mediaTypes[upload.kind].startsWith('image') ? animationLimit : mediaLimit)) throw new Error('Invalid upload length')
      await appendFile(upload.path, raw, { flag: offset ? 'a' : 'wx' })
      upload.digest.update(raw)
      upload.size += raw.length
      if (!last) return null
      const media = { hash: upload.digest.digest('hex'), kind: upload.kind, size: upload.size }
      await rename(upload.path, this.path(media.hash))
      this.upload = undefined
      this.staged.set(media.hash, media)
      if (this.staged.size > 3) this.discard(this.staged.keys().next().value)
      return media
    } catch (error) {
      if (this.upload) await unlink(this.upload.path).catch(() => {})
      this.upload = undefined
      throw error
    } finally { this.busy = false }
  }

  async animation(hash: unknown) {
    const media = this.find(hash)
    if (!media || !mediaTypes[media.kind].startsWith('image')) throw new Error('Unknown animation')
    const file = await open(this.path(media.hash), 'r')
    try {
      if ((await file.stat()).size !== media.size) throw new Error('Invalid animation')
      return await file.readFile()
    } finally { await file.close() }
  }

  async serve(request: Request) {
    const media = this.find(/^lumen:\/\/app\/theme-video\/([a-f0-9]{64})\?load=\d+$/.exec(request.url)?.[1])
    if (!media || !mediaTypes[media.kind].startsWith('video')) return new Response(null, { status: 404 })
    const file = await open(this.path(media.hash), 'r').catch(() => null)
    if (!file) return new Response(null, { status: 404 })
    const size = media.size
    if ((await file.stat()).size !== size) {
      await file.close()
      return new Response(null, { status: 404 })
    }
    const requested = request.headers.get('range')
    const range = requested === null ? null : parseRange(requested, size)
    const headers = new Headers({ 'Content-Type': mediaTypes[media.kind], 'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' })
    if (requested !== null && !range) {
      await file.close()
      headers.set('Content-Range', 'bytes */' + size)
      return new Response(null, { status: 416, headers })
    }
    if (range) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
    headers.set('Content-Length', String(range ? range.end - range.start + 1 : size))
    const stream = file.createReadStream({ ...range, signal: request.signal })
    const body = Readable.toWeb(stream, { strategy: { highWaterMark: chunkSize, size: (b: Uint8Array) => b.length } })
    return new Response(body as ReadableStream<Uint8Array>, { headers, status: range ? 206 : 200 })
  }

  // A bounded JSON header preserves the ordinary theme archive. Append raw media without base64 expansion.
  async writeArchive(path: string, json: string, media: ThemeMedia) {
    const source = await open(this.path(media.hash), 'r')
    const temp = path + '.' + randomUUID()
    try {
      if ((await source.stat()).size !== media.size) throw new Error('Missing media')
      const header = Buffer.alloc(8)
      header.write('LUM2')
      header.writeUInt32BE(Buffer.byteLength(json), 4)
      const out = await open(temp, 'wx')
      try {
        await out.writeFile(header)
        await out.writeFile(json)
        for await (const part of source.createReadStream({ autoClose: false, highWaterMark: chunkSize })) await out.writeFile(part)
      } finally { await out.close() }
      await rename(temp, path)
    } finally { await source.close(); await unlink(temp).catch(() => {}) }
  }

  async importPayload(file: FileHandle, start: number, size: number, expected: ThemeMedia) {
    if (size - start !== expected.size) throw new Error('Invalid payload')
    for (let offset = 0; offset < expected.size; offset += chunkSize) {
      const bytes = Buffer.alloc(Math.min(chunkSize, expected.size - offset))
      if ((await file.read(bytes, 0, bytes.length, offset + start)).bytesRead !== bytes.length) throw new Error('Truncated payload')
      const media = await this.chunk(offset, bytes, offset + bytes.length === expected.size)
      if (media && (media.hash !== expected.hash || media.kind !== expected.kind)) {
        this.discard(media.hash)
        throw new Error('Media checksum mismatch')
      }
    }
  }
}
