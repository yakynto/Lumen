import { defaultMotion, motionGroups, overlayMotionTiming, resolveMotion, type MotionGroup, type MotionSettings } from '../types/motion'
import { WheelScroll } from './WheelScroll'

const timings = {
  control: 140, overlay: 175, page: 230, panel: 260, cover: 360, 'artwork-color': 380, theme: 250,
  fullscreen: 255, item: 195, carousel: 400, skeleton: 1100, spin: 950,
  equalizer: 1050,
  'wave-1': 12000, 'wave-2': 14000, 'wave-3': 17000, 'wave-4': 19000, 'wave-5': 16000,
} as const
type Timing = keyof typeof timings

const reducedTimings: Partial<Record<Timing, number>> = {
  control: 105, page: 145, panel: 145, cover: 150, 'artwork-color': 180, theme: 120, fullscreen: 155, item: 130,
}
const performanceTimings: Partial<Record<Timing, number>> = {
  control: 100, page: 145, panel: 200, fullscreen: 150, 'artwork-color': 185, theme: 120, item: 140,
  carousel: 350,
}
const ultraTimings: Partial<Record<Timing, number>> = {
  page: 245, panel: 280, cover: 380, 'artwork-color': 405, theme: 400, fullscreen: 275, item: 205,
  carousel: 450,
}
const ease = 'cubic-bezier(.22, .58, .36, 1)'
const ultraEase = 'cubic-bezier(.22, .64, .35, 1)'
const panelEase = 'cubic-bezier(.35, 0, .65, 1)'

const entrances = {
  cards: '.track-card-item, .playlist-card-item',
  search: '.search-track-row:not(.search-track-skeleton)',
  statistics: '.statistics-chart, .statistics-number',
} as const
const loaders = '.search-track-skeleton, .playlist-import-status'

class MotionController {
  private readonly wheelScroll = new WheelScroll()
  private saved = defaultMotion
  private draft: MotionSettings | undefined
  private media?: MediaQueryList
  private profile = resolveMotion(defaultMotion)
  private nativeVisible = true
  private signature = ''
  private watchSelector = ''
  private intersections?: IntersectionObserver
  private mutations?: MutationObserver
  private observed = new Set<Element>()
  private entered = new WeakSet<Element>()

  apply(settings: MotionSettings) {
    this.saved = settings
    this.refresh()
  }

  preview(settings?: MotionSettings) {
    this.draft = settings
    this.refresh()
  }

  allows(group: MotionGroup) {
    return this.profile.groups[group] && this.visible
  }

  allowsSmoothScroll() {
    return this.allows('cards') && !this.profile.reduce
  }

  lyricsScrollDuration() {
    return this.allows('panels') && !this.profile.reduce ? this.duration('panel') : 0
  }

  carouselDuration() {
    return this.allowsSmoothScroll() || (this.profile.performance && !this.profile.reduce && this.allows('controls'))
      ? this.duration('carousel') : 0
  }

  systemReducesMotion = () => this.media?.matches ?? false

  subscribeSystemMotion = (listener: () => void) => {
    const media = this.media
    media?.addEventListener('change', listener)
    return () => media?.removeEventListener('change', listener)
  }

  duration(timing: Timing) {
    if (timing === 'overlay') return overlayMotionTiming(this.profile)
    const overrides = this.profile.reduce ? reducedTimings :
      this.profile.performance ? performanceTimings : this.profile.ultra ? ultraTimings : undefined
    return Math.round((overrides?.[timing] ?? timings[timing]) * 100 / this.profile.speed)
  }

  themeTiming() {
    return { duration: this.allows('themes') ? this.duration('theme') : 0, easing: this.profile.ultra ? ultraEase : ease }
  }

  closeDialog(dialog: HTMLDialogElement | null, dismiss: () => void) {
    if (!dialog?.open) return
    dialog.close()
    const fade = this.finishOpacity(dialog, 'overlays')
    if (!fade) { dismiss(); return }
    void fade.then(() => { if (dialog.isConnected && !dialog.open) dismiss() })
  }

  finishOpacity(element: HTMLElement | null, group: MotionGroup) {
    if (!this.allows(group)) return
    const fade = element?.getAnimations().find(animation =>
      animation instanceof CSSTransition && animation.transitionProperty === 'opacity')
    return fade?.finished.then(() => {}, () => {})
  }

  private get visible() {
    return this.nativeVisible && document.visibilityState === 'visible'
  }

  private visibility = () => {
    document.documentElement.toggleAttribute('data-motion-hidden', !this.visible)
    this.wheelScroll.configure(this.visible ? this.profile.wheelScroll : null)
  }

  private refresh = () => {
    if (!this.media) {
      this.media = matchMedia('(prefers-reduced-motion: reduce)')
      this.media.addEventListener('change', this.refresh)
      document.addEventListener('visibilitychange', this.visibility)
      window.lumen.onWindowVisibility(visible => {
        this.nativeVisible = visible
        this.visibility()
      })
      this.visibility()
    }
    const settings = this.draft ?? this.saved
    const next = resolveMotion(settings, this.media.matches)
    const signature = JSON.stringify([settings.mode, next])
    if (signature === this.signature) return
    this.profile = next
    this.wheelScroll.configure(this.visible ? next.wheelScroll : null)
    this.signature = signature
    const root = document.documentElement
    root.dataset.animations = String(settings.mode !== 'off')
    root.dataset.motionMode = settings.mode
    root.toggleAttribute('data-motion-reduced', next.reduce)
    root.toggleAttribute('data-motion-soft', next.reduce || next.performance || !next.intensity)
    for (const group of motionGroups) root.toggleAttribute('data-motion-' + group, next.groups[group])
    for (const name of Object.keys(timings) as Timing[]) {
      const duration = this.duration(name)
      root.style.setProperty('--motion-' + name, duration + 'ms')
      if (name.startsWith('wave-') || name === 'skeleton' || name === 'spin' || name === 'equalizer') {
        const curve = name === 'spin' ? 'linear' : 'cubic-bezier(.45, 0, .55, 1)'
        root.style.setProperty('--motion-' + name + '-curve', next.fps === 'auto' ? curve :
          `steps(${Math.max(1, Math.floor(duration * next.fps / 1000))}, end)`)
      }
    }
    root.style.setProperty('--motion-easing', next.ultra ? ultraEase : ease)
    root.style.setProperty('--motion-panel-easing', panelEase)
    root.style.setProperty('--motion-strength', String(next.intensity / 100))
    this.watchEntries()
  }

  private watchEntries() {
    const selectors: string[] = Object.entries(entrances).filter(([group]) => this.profile.groups[group as keyof typeof entrances])
      .map(([, selector]) => selector)
    if (this.profile.groups.loading) selectors.push(loaders)
    const selector = selectors.join(', ')
    if (selector === this.watchSelector) return
    this.watchSelector = selector
    this.mutations?.disconnect()
    this.intersections?.disconnect()
    for (const element of this.observed) element.removeAttribute('data-motion-visible')
    this.observed.clear()
    if (!selector) return

    this.intersections = new IntersectionObserver(entries => {
      let order = 0
      const resizingPanels = this.profile.groups.panels && document.querySelector('.workspace')?.getAnimations().some(animation =>
        animation instanceof CSSTransition && /^--(?:left|right|drawer)-panel-open$/.test(animation.transitionProperty))
      for (const { target, isIntersecting } of entries) {
        if (!this.observed.has(target)) continue
        if (target.matches(loaders)) {
          target.toggleAttribute('data-motion-visible', isIntersecting)
        } else if (isIntersecting) {
          this.intersections?.unobserve(target)
          this.observed.delete(target)
          this.entered.add(target)
          if (!this.visible || resizingPanels || order >= 24) continue
          order++
          target.setAttribute('data-motion-entered', '')
        }
      }
    })
    const watch = (node: Node) => {
      if (!(node instanceof Element) || !node.isConnected) return
      const elements = node.matches(selector) ? [node, ...node.querySelectorAll(selector)] : node.querySelectorAll(selector)
      for (const element of elements) {
        if (this.entered.has(element) || this.observed.has(element)) continue
        this.observed.add(element)
        this.intersections?.observe(element)
      }
    }
    this.mutations = new MutationObserver(records => {
      for (const { addedNodes, removedNodes } of records) {
        for (const node of removedNodes) {
          if (!(node instanceof Element) || node.isConnected) continue
          const elements = node.matches(selector) ? [node, ...node.querySelectorAll(selector)] : node.querySelectorAll(selector)
          for (const element of elements) if (this.observed.delete(element)) this.intersections?.unobserve(element)
        }
        addedNodes.forEach(watch)
      }
    })
    this.mutations.observe(document.body, { childList: true, subtree: true })
    watch(document.body)
  }
}

export const motion = new MotionController()
