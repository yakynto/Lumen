import { analyzePhoto } from '../themes/photoAnalysis'
import { chunkSize, mediaLimit, mediaTypes, type ThemeMedia, type ThemeVideo } from '../types/themeMedia'
import { uploadThemeImage } from './themeImage'
import { motion } from './MotionController'

// A fresh URL per activation avoids Chromium replaying a deleted file from its in-memory media cache.
let activation = 0
type Surface = HTMLVideoElement | HTMLCanvasElement
type Player = { surface: Surface; run: (playing: boolean, rate: number) => void; close: () => void }

async function openMedia(media: ThemeMedia): Promise<Player> {
  const mime = mediaTypes[media.kind]
  if (mime.startsWith('video')) {
    const video = document.createElement('video')
    video.muted = video.defaultMuted = video.loop = video.playsInline = true
    video.disablePictureInPicture = video.disableRemotePlayback = true
    video.volume = 0
    const close = () => { video.pause(); video.removeAttribute('src'); video.load() }
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(reject, 15000)
        video.onloadeddata = () => { clearTimeout(timer); resolve() }
        video.onerror = () => { clearTimeout(timer); reject() }
        video.src = 'lumen://app/theme-video/' + media.hash + '?load=' + ++activation
      })
      if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration) || video.duration <= 0) throw new Error('Invalid video')
      return { surface: video, close, run(playing, rate) {
        if (video.playbackRate !== rate) video.playbackRate = rate
        if (!playing) video.pause()
        else if (video.paused) void video.play().catch(() => {})
      } }
    } catch (error) { close(); throw error }
  }
  const bytes = await window.lumen.readThemeAnimation(media.hash)
  const decoder = new ImageDecoder({ data: new Uint8Array(bytes), type: mime, preferAnimation: true })
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  let index = 0, count = 0, timer = 0, playing = false, rate = 1, interval = 100
  let decoding = false, closed = false
  async function draw() {
    decoding = true
    const { image } = await decoder.decode({ frameIndex: index })
    try {
      if (!index && (image.displayWidth !== canvas.width || image.displayHeight !== canvas.height)) {
        if (image.displayWidth * image.displayHeight > 16_777_216) throw new Error('Animation is too large')
        canvas.width = image.displayWidth
        canvas.height = image.displayHeight
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(image, 0, 0)
      interval = (image.duration || 100000) / 1000
      index = (index + 1) % count
    } finally { image.close(); decoding = false }
  }
  function schedule() {
    if (!playing || decoding || closed) return
    timer = window.setTimeout(() => {
      timer = 0
      void draw().then(schedule, () => { if (!closed) canvas.remove() })
    }, Math.max(16, interval / rate))
  }
  function close() { closed = true; clearTimeout(timer); decoder.close() }
  try {
    await decoder.tracks.ready
    count = decoder.tracks.selectedTrack?.frameCount ?? 0
    if (!count) throw new Error('Invalid animation')
    await draw()
    return { surface: canvas, close, run(active, speed) {
      rate = speed
      if (playing === active) return
      playing = active
      clearTimeout(timer)
      schedule()
    } }
  } catch (error) { close(); throw error }
}

export async function poster(source: Surface) {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height
  const scale = Math.min(1, 1920 / Math.max(width, height))
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)))
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height)
  return uploadThemeImage(new File([await canvas.convertToBlob({ type: 'image/jpeg', quality: .94 })], 'frame.jpg'))
}

export async function inspectMedia(media: ThemeMedia, capture: boolean) {
  try {
    const player = await openMedia(media)
    try { return capture ? await poster(player.surface) : null } finally { player.close() }
  } catch (error) {
    await window.lumen.discardThemeMedia(media.hash)
    throw error
  }
}

export async function uploadMedia(file: File) {
  if (file.size < 12 || file.size > mediaLimit) throw new Error('Invalid size')
  for (let offset = 0; offset < file.size; offset += chunkSize) {
    const bytes = new Uint8Array(await file.slice(offset, offset + chunkSize).arrayBuffer())
    const media = await window.lumen.stageThemeChunk(offset, bytes, offset + bytes.length === file.size)
    if (media) {
      const image = await inspectMedia(media, true)
      if (image) return { video: media, image }
    }
  }
  throw new Error('Incomplete file')
}

class VideoWallpaper {
  private player: Player | undefined
  private media: ThemeVideo | undefined
  private observer: MutationObserver | undefined
  private onColor: ((color: string) => void) | undefined
  private preview = false
  private sampleTimer = 0
  private revision = 0
  private loading = false
  private failed = false
  private sample = new OffscreenCanvas(48, 48)

  configure(media: ThemeVideo | undefined, preview: boolean, onColor?: (color: string) => void) {
    if (!media && !this.media) return
    if (media?.hash !== this.media?.hash) {
      this.release()
      this.failed = false
    }
    this.preview = preview
    this.media = media
    this.onColor = onColor
    const root = document.documentElement
    this.observer?.disconnect()
    document.removeEventListener('visibilitychange', this.sync)
    if (!media) {
      delete root.dataset.videoPlacement
      delete root.dataset.videoQuality
      return
    }
    root.dataset.videoPlacement = media.placement
    this.observer ??= new MutationObserver(this.sync)
    this.observer.observe(root, { attributes: true, attributeFilter: ['data-motion-mode', 'data-motion-reduced', 'data-motion-hidden'] })
    const host = document.getElementById('lumen-wallpaper')?.parentElement
    if (host) this.observer.observe(host, { childList: true })
    document.addEventListener('visibilitychange', this.sync)
    this.sync()
  }

  private release() {
    ++this.revision
    this.loading = false
    this.player?.surface.remove()
    this.player?.close()
    this.player = undefined
    clearInterval(this.sampleTimer)
    this.sampleTimer = 0
  }

  private sync = () => {
    const media = this.media
    if (!media) return
    const root = document.documentElement
    const preview = this.preview ? document.querySelector<HTMLElement>('.theme-editor-dialog[open] .theme-wallpaper-image') : null
    const host = preview ?? document.querySelector<HTMLElement>('#lumen-wallpaper .theme-wallpaper-image')
    const full = !!document.querySelector('.full-player')
    const visible = !!preview || media.placement === 'both' || media.placement === (full ? 'fullscreen' : 'main')
    const mode = media.quality === 'motion' ? root.dataset.motionMode : media.quality
    const still = root.hasAttribute('data-motion-reduced') || mode === 'performance' || mode === 'off'
    root.dataset.videoQuality = still ? 'performance' : mode === 'ultra' ? 'ultra' : 'standard'
    if (still || !host || (media.paused && !this.player)) { this.release(); return }
    const playing = visible && !media.paused && !((document.hidden || root.hasAttribute('data-motion-hidden')) && media.pauseHidden)
    if (!this.player && visible && !this.loading && !this.failed) {
      this.loading = true
      const version = ++this.revision
      void openMedia(media).then(player => {
        if (version !== this.revision) { player.close(); return }
        this.player = player
        this.loading = false
        player.surface.className = 'theme-video'
        player.surface.onerror = () => { if (this.player === player) { this.failed = true; this.release() } }
        this.sync()
      }, () => { if (version === this.revision) { this.failed = true; this.loading = false } })
    }
    if (!this.player) return
    const surface = this.player.surface
    if (surface.parentElement !== host) {
      if (surface.isConnected && 'moveBefore' in host && typeof host.moveBefore === 'function') host.moveBefore(surface, null)
      else host.append(surface)
    }
    this.player.run(playing, media.rate)
    if (!playing || !this.onColor) {
      clearInterval(this.sampleTimer)
      this.sampleTimer = 0
    } else if (!this.sampleTimer) {
      this.sampleTimer = window.setInterval(() => {
        if (document.hidden || !motion.allows('themes')) return
        const ctx = this.sample.getContext('2d', { willReadFrequently: true })!
        try {
          ctx.drawImage(surface, 0, 0, 48, 48)
          const pixels = new Uint8Array(ctx.getImageData(0, 0, 48, 48).data)
          this.onColor?.(analyzePhoto(pixels).dominant)
        } catch { /* A transparent frame has no dominant color. */ }
      }, 2000)
    }
  }

  capture() {
    if (!this.player) throw new Error('No current frame')
    return poster(this.player.surface)
  }
}

export const videoWallpaper = new VideoWallpaper()
