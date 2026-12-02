import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { openDatabase } from '../src/database/database'
import { TrackLibrary } from '../src/library/TrackLibrary'
import { audioTrackId, parseRange, serveAudio } from '../src/main/audioProtocol'
import { LocalProvider } from '../src/providers/LocalProvider'
import { importAudio } from '../src/services/importAudio'

const fixture = fileURLToPath(new URL('./fixtures/codecs/tone.wav', import.meta.url))

it('handles ordinary, open-ended and suffix byte ranges', () => {
  expect(parseRange('bytes=0-7', 100)).toEqual({ start: 0, end: 7 })
  expect(parseRange('bytes=50-', 100)).toEqual({ start: 50, end: 99 })
  expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
  expect(parseRange('bytes=10-800', 100)).toEqual({ start: 10, end: 99 })
  for (const range of ['byte=1-2', 'bytes=-0', 'bytes=100-', 'bytes=10-0', 'bytes=0-1,4-6', 'bytes=-']) {
    expect(parseRange(range, 100)).toBeNull()
  }
  expect(audioTrackId('file:///C:/Music/song.wav')).toBeUndefined()
  expect(audioTrackId('lumen://app/audio/..%2f..%2fMusic')).toBeUndefined()
})

it('streams only the authorized file, persists identity across restart and retains originals after removing tracks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lumen-stream-'))
  const dbPath = join(dir, 'library.sqlite')
  const source = join(dir, 'track.wav')
  const duplicate = join(dir, 'duplicate.wav')
  const moved = join(dir, 'new-location.wav')
  try {
    const content = await readFile(fixture)
    await copyFile(fixture, source)
    await copyFile(fixture, duplicate)
    const db = openDatabase(dbPath)
    let id: string
    try {
      const library = new TrackLibrary(db)
      const local = new LocalProvider(library)
      const { track } = await local.import(source)
      id = track.trackId
      expect((await local.import(duplicate)).duplicate).toBe(true)
      expect(library.count()).toBe(1)
      library.apply({ kind: 'favorite', track, value: true })
    } finally { db.close() }
    const reopened = openDatabase(dbPath)
    try {
      const library = new TrackLibrary(reopened)
      const local = new LocalProvider(library)
      const key = { providerId: 'local', trackId: id }
      const media = await local.mediaSource.resolve(key)
      expect(media).toEqual({ url: 'lumen://app/audio/' + id, mime: 'audio/wav' })
      const { url } = media!
      const partial = await serveAudio(new Request(url, { headers: { Range: 'bytes=3-14' } }), id, library)
      expect(partial.status).toBe(206)
      expect(partial.headers.get('content-range')).toBe(`bytes 3-14/${content.length}`)
      expect(Buffer.from(await partial.arrayBuffer())).toEqual(content.subarray(3, 15))
      const head = await serveAudio(new Request(url, { method: 'HEAD' }), id, library)
      expect(head.headers.get('content-length')).toBe(String(content.length))
      expect(head.body).toBeNull()
      const invalid = await serveAudio(new Request(url, { headers: { Range: 'bytes=90000000-' } }), id, library)
      expect(invalid.status).toBe(416)
      expect(invalid.headers.get('content-range')).toBe('bytes */' + content.length)
      expect((await serveAudio(new Request(url), 'f'.repeat(64), library)).status).toBe(404)
      const foreign = Object.assign(new Request(url), { initiatorOrigin: 'https://example.test' })
      expect((await serveAudio(foreign, id, library)).status).toBe(403)
      await rename(source, moved)
      await writeFile(source, 'replacement content must never be streamed')
      expect(await local.mediaSource.resolve(key)).toBeNull()
      expect((await serveAudio(new Request(url), id, library)).status).toBe(404)
      await expect(local.import(source, undefined, id)).rejects.toThrow()
      await local.import(moved, undefined, id)
      expect(library.snapshot().tracks[0]).toMatchObject({ trackId: id, favorite: true })
      library.apply({ kind: 'removeLocal', track: key })
      expect((await serveAudio(new Request(url), id, library)).status).toBe(404)
      expect(await readFile(moved)).toEqual(content)
    } finally { reopened.close() }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

it('reports corrupt files, scans subfolders and cancels with completed tracks intact', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lumen-import-'))
  const db = openDatabase(':memory:')
  try {
    const library = new TrackLibrary(db)
    const local = new LocalProvider(library)
    const nested = join(dir, 'nested')
    await mkdir(nested)
    await copyFile(fixture, join(nested, 'good.wav'))
    await writeFile(join(nested, 'bad.mp3'), 'bad MPEG')
    const result = await importAudio(local, [dir], true, new AbortController().signal, () => {})
    expect(result).toMatchObject({ status: 'complete', imported: 1, failed: 1 })
    const controller = new AbortController()
    const other = fileURLToPath(new URL('./fixtures/codecs/tone.flac', import.meta.url))
    const never = fileURLToPath(new URL('./fixtures/codecs/tone.mp3', import.meta.url))
    const cancelled = await importAudio(local, [other, never], false, controller.signal, progress => {
      if (progress.processed === 1) controller.abort()
    })
    expect(cancelled).toMatchObject({ status: 'cancelled', imported: 1, failed: 0 })
    expect(library.count()).toBe(2)
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})
