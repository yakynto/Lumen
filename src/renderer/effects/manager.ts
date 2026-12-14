import { profile, type Mix, type Kind } from '../../types/effects'
import type { MotionSettings } from '../../types/motion'
import { activeKinds, allocation, Field, type Pointer } from './field'

type CaptureAudio = HTMLAudioElement & { captureStream?: () => MediaStream }

// Read an independent, silent copy. Never route the player through an AudioContext.
class Spectrum {
  private context?: AudioContext
  private stream?: MediaStream
  private analyser?: AnalyserNode
  private input?: MediaStreamAudioSourceNode
  private samples = new Uint8Array(128)
  private element: CaptureAudio | null = null
  private url = ''
  private nextCheck = 0
  energy = 0
  read(now: number, dt: number) {
    if (now >= this.nextCheck) {
      this.nextCheck = now + 500
      const el = document.querySelector<CaptureAudio>('#lumen-local-audio')
      const audio = el && !el.paused && el.readyState >= 2 ? el : null
      if (audio !== this.element || (audio && audio.currentSrc !== this.url)) {
        this.close()
        if (audio?.captureStream) {
          this.element = audio
          this.url = audio.currentSrc
          try {
            this.stream = audio.captureStream()
            if (!this.stream.getAudioTracks().length) return 0
            this.context = new AudioContext()
            this.input = this.context.createMediaStreamSource(this.stream)
            this.analyser = this.context.createAnalyser()
            this.analyser.fftSize = 256
            this.input.connect(this.analyser)
            void this.context.resume().catch(() => {})
          } catch { this.release() }
        }
      }
    }
    if (!this.analyser || this.context?.state !== 'running') return 0
    this.analyser.getByteFrequencyData(this.samples)
    let sum = 0
    for (let i = 0; i < 32; i++) sum += this.samples[i]!
    this.energy += (sum / (32 * 255) - this.energy) * (1 - Math.exp(-dt * 5))
    return this.energy
  }
  private release() {
    this.input?.disconnect()
    this.stream?.getTracks().forEach(track => track.stop())
    if (this.context) void this.context.close().catch(() => {})
    delete this.analyser; delete this.input; delete this.stream; delete this.context
    this.energy = 0
  }
  close() {
    this.release()
    this.element = null
    this.url = ''
  }
}

interface Options {
  mix: Mix; motion: MotionSettings; full: boolean; accent: string; artwork: string; track: number; local: boolean
}
interface Surface {
  canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; field: Field; preview?: Kind
  visible: boolean; width: number; height: number; ids: Kind[]; counts: number[]
  pointer?: Pointer
}
class EffectsManager {
  private options?: Options
  private surfaces = new Set<Surface>()
  private running: Surface[] = []
  private spectrum = new Spectrum()
  private raf = 0
  private last = 0
  private due = 0
  private seasonTimer = 0
  private system = matchMedia('(prefers-reduced-motion: reduce)')
  private visibility = new MutationObserver(() => this.refresh())
  private listening = false
  private quality = 1
  private fps = 60
  private pressure = 1
  private cost = 0
  private frames = 0

  configure(options: Options) {
    this.options = options
    this.refresh()
  }
  attach(canvas: HTMLCanvasElement, preview?: Kind) {
    const surface: Surface = { canvas, ctx: canvas.getContext('2d')!, field: new Field(),
      ...(preview ? { preview } : {}), visible: false, width: 0, height: 0, ids: [], counts: [] }
    this.surfaces.add(surface)
    const resize = new ResizeObserver(([entry]) => {
      if (!entry) return
      surface.width = entry.contentRect.width; surface.height = entry.contentRect.height
      this.refresh()
    })
    const observer = new IntersectionObserver(([entry]) => {
      surface.visible = !!entry?.isIntersecting
      this.refresh()
    })
    resize.observe(canvas); observer.observe(canvas)
    if (this.surfaces.size === 1) {
      this.visibility.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion-hidden', 'data-motion-reduced'] })
      this.system.addEventListener('change', this.refresh)
      document.addEventListener('visibilitychange', this.refresh)
    }
    return () => {
      resize.disconnect(); observer.disconnect()
      this.surfaces.delete(surface)
      surface.field.clear()
      if (!this.surfaces.size) {
        this.visibility.disconnect()
        this.system.removeEventListener('change', this.refresh)
        document.removeEventListener('visibilitychange', this.refresh)
      }
      this.refresh()
    }
  }

  private move = (event: PointerEvent) => {
    for (const s of this.running) {
      const r = s.canvas.getBoundingClientRect()
      const x = (event.clientX - r.left) * s.width / r.width
      const y = (event.clientY - r.top) * s.height / r.height
      if (x < 0 || y < 0 || x > s.width || y > s.height) { delete s.pointer; continue }
      const prev = s.pointer
      const clamp = (n: number) => Math.max(-65, Math.min(65, n))
      s.pointer = { x, y, vx: prev ? clamp(prev.vx * .83 + (x - prev.x) * .74) : 0,
        vy: prev ? clamp(prev.vy * .83 + (y - prev.y) * .74) : 0 }
    }
  }
  private leave = () => { for (const s of this.running) delete s.pointer }

  private refresh = () => {
    if (!this.options) return
    const { mix, motion, full, local } = this.options
    const limits = profile(motion, mix)
    this.quality = limits.quality
    this.fps = limits.fps
    const hidden = document.hidden || document.documentElement.hasAttribute('data-motion-hidden')
    const off = !limits.fps || (motion.followSystem && this.system.matches) || document.documentElement.hasAttribute('data-motion-reduced')
    this.running = []
    const ids = activeKinds(mix, motion.mode === 'performance')
    for (const s of this.surfaces) {
      s.ids = s.preview ? [s.preview] : ids
      if (off || (s.preview && !mix.layers[s.preview].opacity) || !s.ids.length || !s.width || !s.height || !s.visible || (s.preview && full)) {
        if (s.canvas.width) s.canvas.width = 0
        s.field.clear()
        continue
      }
      if (hidden) continue
      const maxPixels = (s.preview ? 180000 : 1750000) * limits.quality ** 2
      const scale = Math.min(devicePixelRatio, Math.sqrt(maxPixels / (s.width * s.height)))
      const w = Math.max(1, Math.round(s.width * scale)), h = Math.max(1, Math.round(s.height * scale))
      if (s.canvas.width !== w || s.canvas.height !== h) { s.canvas.width = w; s.canvas.height = h }
      s.ctx.setTransform(scale, 0, 0, scale, 0, 0)
      this.running.push(s)
    }
    const split = this.running.length > 1
    for (const s of this.running) {
      const share = s.preview ? .24 : split ? .76 : 1
      s.counts = allocation(s.ids, mix, limits.budget * this.pressure * share, limits.quality * (s.preview ? .38 : 1))
    }
    const needed = !!this.running.length
    if (!needed || !local || !mix.music) this.spectrum.close()
    const listen = needed && (mix.repel || mix.cursor)
    if (listen !== this.listening) {
      this.listening = listen
      if (listen) {
        window.addEventListener('pointermove', this.move, { passive: true, capture: true })
        document.addEventListener('pointerleave', this.leave)
      } else {
        window.removeEventListener('pointermove', this.move, true)
        document.removeEventListener('pointerleave', this.leave)
        this.leave()
      }
    }
    clearTimeout(this.seasonTimer)
    if (mix.seasons && this.surfaces.size && !hidden && !off) {
      const now = new Date()
      this.seasonTimer = window.setTimeout(this.refresh, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime())
    }
    if (needed && !this.raf) this.raf = requestAnimationFrame(this.tick)
    if (!needed) {
      cancelAnimationFrame(this.raf)
      this.last = this.raf = this.due = this.frames = this.cost = 0
      this.pressure = 1
    }
  }

  private tick = (time: number) => {
    this.raf = requestAnimationFrame(this.tick)
    if (time + .75 < this.due) return
    const interval = 1000 / this.fps
    this.due = this.due && time - this.due < interval ? this.due + interval : time + interval
    const { mix, motion, accent, artwork, track, local } = this.options!
    const dt = this.last ? Math.min(.06, Math.max(0, time - this.last) / 1000) : .016
    this.last = time
    const start = performance.now()
    const energy = mix.music && local ? this.spectrum.read(time, dt) : 0
    const speed = motion.mode === 'custom' ? motion.speed / 100 : 1
    for (const s of this.running) {
      if (s.pointer) { s.pointer.vx *= Math.exp(-dt * 4); s.pointer.vy *= Math.exp(-dt * 4) }
      s.field.render(s.ctx, s.width, s.height, dt * speed, mix, s.ids, s.counts, this.quality,
        { accent, artwork, track, energy }, s.pointer, !!s.preview, motion.mode === 'performance')
    }
    this.cost += performance.now() - start
    if (++this.frames === 90) {
      const avg = this.cost / this.frames
      const next = avg > interval * .31 ? Math.max(.3, this.pressure * .78) :
        avg < interval * .16 ? Math.min(1, this.pressure + .05) : this.pressure
      this.frames = this.cost = 0
      if (next !== this.pressure) { this.pressure = next; this.refresh() }
    }
  }
}
export const effectsManager = new EffectsManager()
