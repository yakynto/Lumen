import { session, WebContentsView } from 'electron'
import { readFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import type { LocalSource } from '../library/TrackLibrary'
import { openLocalFile } from '../services/localFile'
import { isAcousticFeatures } from '../recommendations/acousticFeatures'

const entry = 'lumen://analysis/index.html'
export const audioAnalysisMaxBytes = 40 * 1024 * 1024

export class LocalAudioDecoder {
  private view: WebContentsView | undefined
  private job: { source: LocalSource; identity: string } | undefined

  constructor(private readonly purpose: 'analysis' | 'lyrics' = 'analysis') {
    const isolated = session.fromPartition(`lumen-audio-${purpose}`)
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    isolated.setPermissionCheckHandler(() => false)
    isolated.protocol.handle('lumen', async request => {
      const blocked = () => new Response(null, { status: 404 })
      const headers = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }
      if (request.method !== 'GET') return blocked()
      if (request.url === entry) {
        return new Response('<!doctype html><meta charset="utf-8"><script defer src="/decode.js"></script>', { headers: {
          ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy':
            "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        } })
      }
      if (request.url === 'lumen://analysis/decode.js') {
        const bytes = await readFile(new URL('./decode-audio.js', import.meta.url))
        return new Response(new Uint8Array(bytes), { headers: { ...headers, 'Content-Type': 'text/javascript' } })
      }
      const job = this.job
      if (request.url !== 'lumen://analysis/audio' || !job) return blocked()
      const { handle, size } = await openLocalFile(job.source.path, job.identity)
      const limit = this.purpose === 'lyrics' ? 160 * 1024 * 1024 : audioAnalysisMaxBytes
      if (size > limit || job !== this.job) { await handle.close(); return blocked() }
      const stream = handle.createReadStream({ signal: request.signal })
      return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { headers: {
        ...headers, 'Content-Type': 'application/octet-stream', 'Content-Length': String(size),
      } })
    })
    this.createView = () => {
      const view = new WebContentsView({ webPreferences: { session: isolated, sandbox: true,
        contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false, backgroundThrottling: false } })
      view.webContents.on('will-navigate', event => event.preventDefault())
      view.webContents.on('will-frame-navigate', event => event.preventDefault())
      view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      return view
    }
  }

  private readonly createView: () => WebContentsView

  async decode(source: LocalSource, identity: string) {
    if (this.job) throw new Error('Audio analysis already running')
    this.job = { source, identity }
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      const result: unknown = await Promise.race([this.run(), new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('Audio analysis timed out')), 15_000)
      })])
      if (result !== null && !isAcousticFeatures(result)) throw new Error('Invalid acoustic features')
      return result
    } catch (error) {
      console.warn('Local acoustic analysis:', error instanceof Error ? error.message : 'Decoder unavailable')
      this.close()
      throw error
    }
    finally { clearTimeout(timeout); this.job = undefined }
  }

  async lyricsAudio(source: LocalSource, identity: string, isolate: boolean, signal: AbortSignal) {
    signal.throwIfAborted()
    if (this.purpose !== 'lyrics' || this.job) throw new Error('Lyrics audio decoder unavailable')
    this.job = { source, identity }
    const stop = () => this.close()
    signal.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(stop, 45_000)
    try {
      const result = await this.run(`window.prepareLyricsAudio(${isolate})`) as { mix: Uint8Array; isolated: Uint8Array | null }
      if (!(result?.mix instanceof Uint8Array) || (result.isolated !== null && !(result.isolated instanceof Uint8Array))) {
        throw new Error('Unsupported or overly long audio')
      }
      return result
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      this.job = undefined
      this.close()
    }
  }

  private async run(expression = 'window.analyzeLocalAudio()'): Promise<unknown> {
    if (!this.view || this.view.webContents.isDestroyed()) {
      const view = this.view = this.createView()
      await view.webContents.loadURL(entry)
    }
    return this.view.webContents.executeJavaScript(expression)
  }

  close() {
    if (this.view && !this.view.webContents.isDestroyed()) this.view.webContents.close()
    this.view = undefined
  }
}
