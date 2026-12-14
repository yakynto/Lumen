import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import { promisify } from 'node:util'
import { recognitionAssets } from '../lyrics/recognitionAssets'
import type { RecognitionAsset, RecognitionState } from '../types/lyricsRecognition'

const gpuFiles = ['whisper-cli.exe', 'ggml-base.dll', 'ggml.dll', 'ggml-cpu.dll', 'whisper.dll', 'ggml-cuda.dll',
  'cublas64_12.dll', 'cublasLt64_12.dll', 'cudart64_12.dll', 'nvblas64_12.dll', 'nvrtc-builtins64_124.dll', 'nvrtc64_120_0.dll']
const assetIds = Object.keys(recognitionAssets) as RecognitionAsset[]
const execute = promisify(execFile)

export class LyricsModels {
  private readonly ready = new Set<RecognitionAsset>()
  private controller: AbortController | undefined
  download: RecognitionState['download'] = null

  constructor(private readonly root: string, private readonly changed: () => void) {}

  path(id: RecognitionAsset) { return join(this.root, recognitionAssets[id].file) }
  get gpuDirectory() { return join(this.root, 'cuda', 'Release') }
  private get gpuMarker() { return join(this.gpuDirectory, 'ready-v1.8.6') }

  async initialize() {
    await Promise.all(assetIds.map(async id => {
      const file = await stat(id === 'cuda' ? this.gpuMarker : this.path(id)).catch(() => null)
      if (!file?.isFile()) return
      if (id === 'cuda') {
        const files = await Promise.all(gpuFiles.map(name => stat(join(this.gpuDirectory, name)).catch(() => null)))
        if (!files.every(item => item?.isFile())) return
      } else if (file.size !== recognitionAssets[id].bytes) return
      this.ready.add(id)
    }))
  }

  has(id: RecognitionAsset) { return this.ready.has(id) }

  list() { return assetIds.map(id => ({ id, bytes: recognitionAssets[id].bytes, ready: this.has(id) })) }

  cancel() { this.controller?.abort() }

  async remove(id: RecognitionAsset) {
    if (this.download) throw new Error('Model download in progress')
    this.ready.delete(id)
    if (id === 'cuda') {
      await rm(this.gpuMarker, { force: true })
      await Promise.all(gpuFiles.map(file => rm(join(this.gpuDirectory, file), { force: true })))
    } else await rm(this.path(id), { force: true })
    this.changed()
  }

  async install(id: RecognitionAsset) {
    if (this.download) throw new Error('Model download in progress')
    if (this.has(id)) return
    const asset = recognitionAssets[id]
    const controller = this.controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45 * 60_000)])
    const partial = this.path(id) + '.part'
    this.download = { asset: id, received: 0 }
    this.changed()
    try {
      await mkdir(this.root, { recursive: true })
      const response = await fetch(asset.url, { signal, credentials: 'omit', cache: 'no-store' })
      if (!response.ok || !response.body) throw new Error('Model download unavailable')
      const hash = createHash('sha256')
      let received = 0, percent = 0
      const track = new Transform({ transform: (chunk: Buffer, _encoding, callback) => {
        received += chunk.length
        if (received > asset.bytes) { callback(new Error('Model download too large')); return }
        hash.update(chunk)
        const next = Math.floor(received / asset.bytes * 100)
        if (next !== percent) {
          percent = next
          this.download = { asset: id, received }
          this.changed()
        }
        callback(null, chunk)
      } })
      await pipeline(Readable.fromWeb(response.body as unknown as ReadableStream<Uint8Array>), track, createWriteStream(partial), { signal })
      if (received !== asset.bytes || hash.digest('hex') !== asset.sha256) throw new Error('Invalid model checksum')
      signal.throwIfAborted()
      if (id === 'cuda') {
        const destination = join(this.root, 'cuda')
        await mkdir(destination, { recursive: true })
        await execute(join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe'),
          ['-xf', partial, '-C', destination, ...gpuFiles.map(file => `Release/${file}`)], { windowsHide: true, signal })
        signal.throwIfAborted()
        await writeFile(this.gpuMarker, 'v1.8.6')
      } else await rename(partial, this.path(id))
      this.ready.add(id)
    } catch (error) {
      if (id === 'cuda') await Promise.all(gpuFiles.map(file => rm(join(this.gpuDirectory, file), { force: true }).catch(() => {})))
      if (!controller.signal.aborted) throw error
    } finally {
      await rm(partial, { force: true }).catch(() => {})
      this.controller = undefined
      this.download = null
      this.changed()
    }
  }
}
