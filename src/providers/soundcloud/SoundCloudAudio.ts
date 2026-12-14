import type { PlaybackAdapter, PlaybackEvent } from '../../playback/PlaybackAdapter'
import type { TrackKey } from '../../types/track'
import { publicLink } from './links'
import { displaySound, type WidgetSound } from './metadata'
import type { WidgetTransport } from './WidgetFrame'

const unavailable = 'SoundCloud не запустил трек. Проверьте сеть и доступность трека для встраивания в вашем регионе.'
const timeoutMessage = 'SoundCloud не ответил вовремя. Проверьте подключение и повторите попытку.'

// An acknowledgement belongs to exactly one command in one adapter session.
function acknowledgement<T>(timeout: number) {
  let accept!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((resolve, fail) => { accept = resolve; reject = fail })
  const timer = setTimeout(() => reject(new Error(timeoutMessage)), timeout)
  return { promise: promise.finally(() => clearTimeout(timer)), accept, reject }
}

function soundsFromReply(value: unknown) {
  if (!Array.isArray(value) || value.length > 1000) throw new Error('Плейлист слишком велик или недоступен.')
  const tracks = value.map(displaySound).filter(sound => sound !== null)
  if (!tracks.length) throw new Error(unavailable)
  return tracks
}

export async function readCollection(frame: WidgetTransport, link: string) {
  const url = publicLink(link)
  const ready = acknowledgement<WidgetSound[]>(20_000)
  try {
    frame.open(url, null, (type, value) => {
      try {
        if (type === 'ready') ready.accept(soundsFromReply(value))
        if (type === 'offline' || type === 'error') ready.reject(new Error(type === 'offline' ? 'Нет подключения к интернету.' : unavailable))
      } catch (error) { ready.reject(error as Error) }
    })
  } catch (error) { ready.reject(error as Error) }
  try { return await ready.promise } finally { frame.close(true) }
}

export class SoundCloudAudio implements PlaybackAdapter {
  private disposed = false
  private loaded = false
  private volume = 1
  private duration = 0
  private playing = false
  private seekTarget?: { position: number; sent: number } | undefined
  private watchdog: ReturnType<typeof setTimeout> | undefined
  private ready: ReturnType<typeof acknowledgement<WidgetSound[]>> | undefined
  private started: ReturnType<typeof acknowledgement<void>> | undefined
  private paused: ReturnType<typeof acknowledgement<void>> | undefined
  private stopped: ReturnType<typeof acknowledgement<void>> | undefined

  constructor(private readonly frame: WidgetTransport, private readonly emit: (event: PlaybackEvent) => void,
    private readonly resolve: (key: TrackKey) => Promise<string | null>) {}

  private monitor() {
    clearTimeout(this.watchdog)
    this.watchdog = setTimeout(() => {
      this.emit({ type: 'buffering' })
      this.watchdog = setTimeout(() => this.failure(timeoutMessage), 20_000)
    }, 10_000)
  }

  private failure(message: string) {
    clearTimeout(this.watchdog)
    this.loaded = false
    const error = new Error(message)
    this.ready?.reject(error)
    this.started?.reject(error)
    this.paused?.reject(error)
    this.emit({ type: 'error', message })
  }

  private receive = (type: string, value: unknown) => {
    if (type === 'stopped') { this.stopped?.accept(); return }
    if (type === 'pausedAck') { this.paused?.accept(); return }
    if (this.disposed) return
    if (type === 'error' || type === 'offline') {
      this.failure(type === 'offline' ? 'Нет подключения к интернету.' : unavailable)
      return
    }
    if (type === 'ready') {
      try { this.ready?.accept(soundsFromReply(value)) } catch { this.failure(unavailable) }
    }
    if (!this.loaded) return
    if (type === 'PLAY') {
      if (this.paused) return
      const native = !this.started && !this.playing
      this.playing = true
      this.emit({ type: native ? 'externalPlay' : 'playing' })
      this.started?.accept()
      this.monitor()
    } else if (type === 'PAUSE' || type === 'FINISH') {
      this.playing = false
      clearTimeout(this.watchdog)
      if (!this.seekTarget && typeof value === 'number' && Number.isFinite(value)) {
        this.emit({ type: 'time', position: Math.min(this.duration, Math.max(0, value)), duration: this.duration, sample: false })
      }
      this.emit({ type: type === 'PAUSE' ? 'paused' : 'ended' })
    } else if ((type === 'PLAY_PROGRESS' || type === 'SEEK') && typeof value === 'number' && Number.isFinite(value)) {
      if (this.seekTarget) {
        const { position, sent } = this.seekTarget
        const elapsed = performance.now() - sent
        // The widget may deliver progress from before seekTo while the command is in flight.
        if (elapsed < 1200 && (value < position - 250 || value > position + elapsed + 250)) return
        this.seekTarget = undefined
      }
      this.emit({ type: 'time', position: Math.min(this.duration, Math.max(0, value)), duration: this.duration,
        ...(type === 'SEEK' ? { discontinuity: true } : {}), ...(!this.playing ? { sample: false } : {}) })
      if (this.playing) { this.emit({ type: 'playing' }); this.monitor() }
    }
  }

  private async open(link: string, expected: string) {
    const url = publicLink(link)
    this.ready = acknowledgement<WidgetSound[]>(20_000)
    try { this.frame.open(url, expected, this.receive) } catch (error) {
      this.ready.reject(error instanceof Error ? error : new Error(unavailable))
    }
    const tracks = await this.ready.promise
    this.ready = undefined
    if (this.disposed) throw new Error('Загрузка отменена.')
    this.loaded = true
    return tracks
  }

  async play(key: TrackKey, position = 0) {
    const link = await this.resolve(key)
    if (this.disposed) return
    if (!link) throw new Error('Ссылка SoundCloud отсутствует в медиатеке.')
    const [track] = await this.open(link, key.trackId)
    if (this.disposed) return
    if (!track || String(track.id) !== key.trackId) throw new Error(unavailable)
    this.duration = track.duration
    this.frame.command('volume', this.volume * 100)
    if (position > 0) this.frame.command('seek', Math.min(this.duration, position))
    await this.resume()
  }
  async resume() {
    if (!this.loaded || this.disposed) throw new Error(unavailable)
    const started = acknowledgement<void>(15_000)
    this.started = started
    this.frame.command('play')
    try { await started.promise } catch (error) { this.loaded = false; throw error } finally { this.started = undefined }
  }
  async pause() {
    const paused = acknowledgement<void>(2500)
    this.paused = paused
    this.frame.command('pause')
    clearTimeout(this.watchdog)
    try { await paused.promise } catch (error) { this.loaded = false; throw error } finally { this.paused = undefined }
  }
  async seek(ms: number) {
    const position = Math.max(0, Math.min(this.duration, ms))
    this.seekTarget = { position, sent: performance.now() }
    this.frame.command('seek', position)
  }
  async setVolume(level: number) {
    this.volume = Math.max(0, Math.min(1, level))
    if (this.loaded) this.frame.command('volume', this.volume * 100)
  }
  async dispose() {
    if (this.disposed) return
    this.disposed = true
    clearTimeout(this.watchdog)
    const interrupted = !this.loaded || !!this.started
    const cancelled = new Error('Загрузка отменена.')
    this.ready?.reject(cancelled)
    this.started?.reject(cancelled)
    if (!interrupted) {
      this.stopped = acknowledgement<void>(900)
      this.frame.command('stop')
      try { await this.stopped.promise; this.frame.close(false); return } catch { /* Destroy an unresponsive frame. */ }
    }
    this.frame.close(true)
  }
}
