import { Readable } from 'node:stream'
import type { TrackLibrary } from '../library/TrackLibrary'
import { openLocalFile } from '../services/localFile'

export function audioTrackId(rawUrl: string): string | undefined {
  const url = new URL(rawUrl)
  if (url.protocol !== 'lumen:' || url.host !== 'app' || url.username || url.password || url.search || url.hash) return
  return /^\/audio\/([a-f0-9]{64})$/.exec(url.pathname)?.[1]
}

export function parseRange(range: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range)
  if (!match || size <= 0) return null
  const [, first, last] = match
  if (!first && !last) return null
  const start = first ? Number(first) : Math.max(0, size - Number(last))
  const end = first && last ? Math.min(size - 1, Number(last)) : size - 1
  if (!Number.isSafeInteger(start) || start >= size || start > end || (!first && Number(last) === 0)) return null
  return { start, end }
}

export async function serveAudio(request: Request, id: string, library: TrackLibrary): Promise<Response> {
  const origin = (request as Request & { initiatorOrigin?: string }).initiatorOrigin
  if (origin && origin !== 'lumen://app') return new Response(null, { status: 403 })
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
  const source = library.localSource(id)
  if (!source?.mime || !source.identity) return new Response(null, { status: 404 })
  let file
  try {
    file = await openLocalFile(source.path, source.identity)
  } catch {
    return new Response(null, { status: 404 })
  }
  const { handle, size } = file
  if (library.localSource(id)?.identity !== source.identity) {
    await handle.close()
    return new Response(null, { status: 404 })
  }
  const headers = new Headers({
    'Content-Type': source.mime, 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  })
  const requested = request.method === 'GET' ? request.headers.get('range') : null
  const range = requested !== null ? parseRange(requested, size) : null
  if (requested !== null && !range) {
    await handle.close()
    headers.set('Content-Range', 'bytes */' + size)
    return new Response(null, { status: 416, headers })
  }
  if (range) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
  headers.set('Content-Length', String(range ? range.end - range.start + 1 : size))
  if (request.method === 'HEAD' || size === 0) {
    await handle.close()
    return new Response(null, { headers })
  }
  const stream = handle.createReadStream({ ...range, signal: request.signal, highWaterMark: 128 * 1024 })
  const body = Readable.toWeb(stream, {
    strategy: { highWaterMark: 128 * 1024, size: (chunk: Uint8Array) => chunk.byteLength },
  }) as ReadableStream<Uint8Array>
  return new Response(body, { status: range ? 206 : 200, headers })
}
