import { access, mkdir, mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises'
import { availableParallelism, totalmem } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { TrackLibrary } from '../library/TrackLibrary'
import type { LyricsService } from '../lyrics/LyricsService'
import { parseRecognitionEdits, preferredTranscription, type Transcription } from '../lyrics/recognitionOutput'
import { currentIdentity } from '../services/localFile'
import { maxRecognitionDurationMs, recognitionDefaults, recognitionModes, type RecognitionAsset, type RecognitionError,
  type RecognitionJob, type RecognitionSettings, type RecognitionState } from '../types/lyricsRecognition'
import type { Track, TrackKey } from '../types/track'
import { LyricsModels } from './LyricsModels'
import { LocalAudioDecoder } from './LocalAudioDecoder'
import { WhisperLyricsProvider } from './WhisperLyricsProvider'

const maxThreads = Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2)))
const settingsDefaults = { ...recognitionDefaults, threads: Math.min(maxThreads, recognitionDefaults.threads) }
const minAccurateRam = 6 * 1024 ** 3

function parseSettings(raw: unknown): RecognitionSettings {
  const value = raw as Partial<RecognitionSettings> | null
  if (!value || typeof value.enabled !== 'boolean' || !recognitionModes.includes(value.mode!) ||
      (value.device !== 'cpu' && value.device !== 'gpu') || typeof value.isolate !== 'boolean' ||
      (value.language !== 'auto' && value.language !== 'ru' && value.language !== 'en') ||
      typeof value.threads !== 'number' || !Number.isInteger(value.threads) || value.threads < 1 || value.threads > maxThreads) {
    throw new Error('Invalid recognition settings')
  }
  return { enabled: value.enabled, mode: value.mode!, device: value.device, threads: value.threads,
    isolate: value.isolate, language: value.language }
}

export class LyricsRecognition {
  private readonly models: LyricsModels
  private readonly decoder = new LocalAudioDecoder('lyrics')
  private readonly provider = new WhisperLyricsProvider()
  private settings = settingsDefaults
  private job: RecognitionJob | null = null
  private controller: AbortController | undefined
  private serial = 0
  private available = false
  private gpuAvailable = false
  private closed = false

  constructor(private readonly db: DatabaseSync, private readonly library: TrackLibrary, private readonly lyrics: LyricsService,
    private readonly root: string, private readonly cpu: string, private readonly notify: (state: RecognitionState) => void) {
    this.models = new LyricsModels(join(root, 'models'), () => this.publish())
    const saved = this.db.prepare('SELECT value FROM lyrics_recognition_settings WHERE id=1').get()?.value
    if (typeof saved === 'string') {
      try {
        const value = JSON.parse(saved)
        if (typeof value?.threads === 'number') value.threads = Math.min(value.threads, maxThreads)
        this.settings = parseSettings({ ...settingsDefaults, ...value })
      } catch { /* Use defaults if the saved settings cannot be read. */ }
    }
  }

  async initialize(nvidia: boolean) {
    await this.models.initialize()
    this.available = process.platform === 'win32' && process.arch === 'x64' && await access(this.cpu).then(() => true, () => false)
    this.gpuAvailable = this.available && nvidia
  }

  state(): RecognitionState {
    return { settings: this.settings, available: this.available, gpuAvailable: this.gpuAvailable, job: this.job,
      models: this.models.list(), maxThreads, download: this.models.download }
  }

  private publish() { if (!this.closed) this.notify(this.state()) }

  configure(raw: unknown) {
    const settings = parseSettings(raw)
    if (settings.device === 'gpu' && !this.gpuAvailable) throw new Error('GPU unavailable')
    this.db.prepare(`INSERT INTO lyrics_recognition_settings(id,value) VALUES (1,?)
      ON CONFLICT(id) DO UPDATE SET value=excluded.value`).run(JSON.stringify(settings))
    this.settings = settings
    if (!settings.enabled) this.cancel()
    this.publish()
    return this.state()
  }

  async asset(id: RecognitionAsset, action: 'download' | 'delete') {
    if (!this.available || (id === 'cuda' && action === 'download' && !this.gpuAvailable)) throw new Error('Model unavailable')
    if (action === 'download') await this.models.install(id)
    else {
      if (this.controller) throw new Error('Stop recognition before deleting models')
      try { await this.models.remove(id) } finally { this.publish() }
    }
  }

  cancelDownload() { this.models.cancel() }

  start(track: Track, authorized: boolean): RecognitionError | null {
    if (!authorized || !this.settings.enabled) return 'disabled'
    if (this.controller) return 'busy'
    if (!this.available) return 'engine'
    if (track.providerId !== 'local' || !track.durationMs || track.durationMs > maxRecognitionDurationMs ||
        this.lyrics.hasImport(track) || !this.library.localSource(track.trackId)?.identity) return 'source'
    if (!this.models.has(this.settings.mode) || !this.models.has('vad') ||
      (this.settings.device === 'gpu' && !this.models.has('cuda'))) return 'models'
    if (this.settings.device === 'gpu' && !this.gpuAvailable) return 'gpu'
    if (this.settings.mode === 'accurate' && totalmem() < minAccurateRam) return 'models'
    const controller = this.controller = new AbortController()
    const key = { providerId: track.providerId, trackId: track.trackId }
    this.job = { track: key, id: ++this.serial, mode: this.settings.mode, phase: 'preparing', progress: null }
    this.publish()
    void this.run(key, this.settings, controller.signal)
    return null
  }

  cancel() {
    if (this.controller) {
      this.controller.abort()
      this.update('cancelling')
    }
  }

  close() { this.closed = true; this.cancel(); this.cancelDownload(); this.decoder.close() }

  private update(phase: RecognitionJob['phase'], progress: number | null = null, error?: RecognitionError) {
    if (!this.job || (this.job.phase === phase && this.job.progress === progress && this.job.error === error)) return
    this.job = { track: this.job.track, id: this.job.id, mode: this.job.mode, phase, progress, ...(error ? { error } : {}) }
    this.publish()
  }

  private async run(track: TrackKey, settings: RecognitionSettings, signal: AbortSignal) {
    let task: string | undefined, error: RecognitionError = 'source'
    let phase: RecognitionJob['phase'] = 'failed'
    try {
      const source = this.library.localSource(track.trackId)
      if (!source?.identity || await currentIdentity(source.path) !== source.identity) throw new Error('Audio changed')
      error = 'decode'
      const audio = await this.decoder.lyricsAudio(source, source.identity, settings.mode === 'accurate' && settings.isolate, signal)
      signal.throwIfAborted()
      error = 'engine'
      await mkdir(this.root, { recursive: true })
      const folder = task = await mkdtemp(join(this.root, 'transcription-'))
      const gpu = settings.device === 'gpu'
      const executable = gpu ? join(this.models.gpuDirectory, 'whisper-cli.exe') : this.cpu
      this.update('recognizing', 0)
      const run = async (name: string, bytes: Uint8Array, start: number, span: number) => {
        const wav = join(folder, name + '.wav')
        await writeFile(wav, bytes, { signal })
        return this.provider.find({ executable, model: this.models.path(settings.mode), vad: this.models.path('vad'),
          wav, output: join(folder, name), gpu, fast: settings.mode === 'fast',
          language: settings.language,
          threads: settings.mode === 'fast' ? Math.min(2, settings.threads) : settings.threads,
          durationMs: Math.floor((bytes.byteLength - 44) / 32), signal,
          progress: percent => { if (!signal.aborted) this.update('recognizing', Math.floor(start + percent * span / 100)) } })
      }
      let result: Transcription = await run('mix', audio.mix, 0, audio.isolated ? 50 : 100)
      if (audio.isolated) result = preferredTranscription(result, await run('center', audio.isolated, 50, 50))
      error = 'changed'
      const identity = await currentIdentity(source.path)
      signal.throwIfAborted()
      if (identity !== source.identity || this.library.localSource(track.trackId)?.identity !== identity || this.lyrics.hasImport(track)) {
        throw new Error('Audio or lyrics changed')
      }
      if (result.lines.some(line => line.text)) {
        this.lyrics.saveRecognition(track, identity, parseRecognitionEdits(result.lines), result.language)
        phase = 'complete'
      } else phase = 'empty'
    } catch (reason) {
      if (reason instanceof Error && reason.message === 'GPU unavailable') error = 'gpu'
      if (!signal.aborted) console.warn('Local lyrics recognition:', error)
    } finally {
      if (task) {
        const folder = task
        await Promise.all(['mix.wav', 'center.wav', 'mix.json', 'center.json'].map(file => rm(join(folder, file), { force: true }).catch(() => {})))
        await rmdir(folder).catch(() => {})
      }
      this.controller = undefined
      if (signal.aborted && phase !== 'complete') this.update('cancelled')
      else if (phase === 'failed') this.update('failed', null, error)
      else this.update(phase, phase === 'complete' ? 100 : null)
    }
  }

  async save(track: Track, raw: unknown) {
    const lines = parseRecognitionEdits(raw)
    const source = this.library.localSource(track.trackId)
    if (!source?.identity || track.providerId !== 'local' || await currentIdentity(source.path) !== source.identity ||
        this.library.localSource(track.trackId)?.identity !== source.identity || this.lyrics.hasImport(track) ||
        (this.controller && this.job?.track.trackId === track.trackId)) throw new Error('Track unavailable for editing')
    const result = this.lyrics.recognition(track)
    if (!result?.recognition || !track.durationMs || lines.at(-1)!.timeMs > track.durationMs + 1000) throw new Error('Invalid lyrics timestamps')
    this.lyrics.saveRecognition(track, source.identity, lines, result.recognition.language)
    return this.lyrics.recognition(track)!
  }
}
