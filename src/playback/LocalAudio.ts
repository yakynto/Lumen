import type { TrackKey } from '../types/track'
import type { PlaybackAdapter, PlaybackEvent } from './PlaybackAdapter'

export class LocalAudio implements PlaybackAdapter {
  readonly element = document.createElement('audio')
  private request = 0

  constructor(emit: (event: PlaybackEvent) => void) {
    this.element.hidden = true
    this.element.preload = 'metadata'
    this.element.id = 'lumen-local-audio'
    document.body.append(this.element)
    const audio = this.element
    for (const name of ['timeupdate', 'loadedmetadata', 'durationchange', 'seeked']) {
      audio.addEventListener(name, () => {
        if (Number.isFinite(audio.duration)) emit({ type: 'time', position: audio.currentTime * 1000, duration: audio.duration * 1000 })
      })
    }
    audio.onplaying = () => emit({ type: 'playing' })
    audio.onpause = () => { if (audio.paused && !audio.ended) emit({ type: 'paused' }) }
    audio.onwaiting = () => { if (!audio.paused) emit({ type: 'buffering' }) }
    audio.onended = () => emit({ type: 'ended' })
    audio.onerror = () => emit({ type: 'error', message: 'Не удалось прочитать или декодировать аудио.' })
  }

  async play(track: TrackKey, positionMs = 0): Promise<void> {
    const request = ++this.request
    this.resetElement()
    const source = await window.lumen.audio({ providerId: track.providerId, trackId: track.trackId })
    if (request !== this.request) throw new DOMException('Playback changed', 'AbortError')
    if (!source) throw new Error('Файл недоступен. Проверьте его расположение в медиатеке.')
    if (!this.element.canPlayType(source.mime)) throw new Error('В этой сборке Electron формат или кодек не поддерживается.')
    this.element.src = source.url
    if (positionMs > 0) this.element.currentTime = positionMs / 1000
    await this.resume()
  }

  async resume(): Promise<void> {
    await this.element.play()
  }

  async pause(): Promise<void> { this.element.pause() }

  async seek(positionMs: number): Promise<void> {
    if (Number.isFinite(positionMs) && Number.isFinite(this.element.duration)) {
      this.element.currentTime = Math.min(this.element.duration, Math.max(0, positionMs / 1000))
    }
  }

  async setVolume(level: number): Promise<void> {
    if (Number.isFinite(level)) this.element.volume = Math.min(1, Math.max(0, level))
  }

  setMuted(muted: boolean): void { this.element.muted = muted }

  clear(): void {
    this.request++
    this.resetElement()
  }

  private resetElement(): void {
    this.element.pause()
    this.element.removeAttribute('src')
    this.element.load()
  }

  async dispose(): Promise<void> {
    this.clear()
    this.element.remove()
  }
}
