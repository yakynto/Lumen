import type { WheelScrollSettings } from '../types/motion'

interface ScrollMotion {
  element: Element
  position: number
  written: number
  target: number
  velocity: number
  direction: number
  wheelAt: number
  frameAt: number
}

function wheelDistance(event: WheelEvent & { wheelDeltaY?: number }) {
  const { deltaMode, deltaY, wheelDeltaY } = event
  if (!Number.isFinite(deltaY) || !deltaY || event.deltaX || event.deltaZ || event.shiftKey ||
      event.ctrlKey || event.altKey || event.metaKey) return 0
  if (deltaMode === WheelEvent.DOM_DELTA_LINE) return deltaY * 40
  // Chromium exposes 120 legacy units per wheel detent. Precision devices
  // normally send small/fractional pixel deltas, with their own native momentum.
  return deltaMode === WheelEvent.DOM_DELTA_PIXEL && wheelDeltaY && wheelDeltaY % 120 === 0 &&
    Math.abs(deltaY) >= 48 ? deltaY : 0
}

function scrollTarget(path: EventTarget[], direction: number) {
  for (const node of path) {
    if (!(node instanceof Element)) continue
    const root = node === document.scrollingElement
    const max = node.scrollHeight - node.clientHeight
    const style = getComputedStyle(node)
    if (!root && !/^(auto|scroll|overlay)$/.test(style.overflowY)) continue
    if (max > 0) {
      if (direction > 0 ? node.scrollTop < max - 0.75 : node.scrollTop > 0.75) return node
      if (style.overscrollBehaviorY !== 'auto') return
    }
    if (node.matches('dialog:modal, :popover-open')) return
  }
}

const scrollKeys = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])
function handlesOwnWheel(node: EventTarget) {
  if (node instanceof HTMLSelectElement) return node.multiple || node.size > 1 || node.matches(':open')
  if (node instanceof HTMLInputElement) return node.type !== 'range'
  return node instanceof Element && node.matches('textarea, [contenteditable]:not([contenteditable=false]), [role=spinbutton], [role=scrollbar]')
}

export class WheelScroll {
  private config: WheelScrollSettings | null = null
  private active: ScrollMotion | undefined
  private frame = 0

  configure(config: WheelScrollSettings | null) {
    if (config === this.config) return
    this.cancel()
    if (config && !this.config) {
      // Bubble after local wheel handlers have had a chance to claim the event.
      window.addEventListener('wheel', this.wheel, { passive: false })
      window.addEventListener('pointerdown', this.cancel, true)
      window.addEventListener('keydown', this.key, true)
      window.addEventListener('blur', this.cancel)
    } else if (!config && this.config) {
      window.removeEventListener('wheel', this.wheel)
      window.removeEventListener('pointerdown', this.cancel, true)
      window.removeEventListener('keydown', this.key, true)
      window.removeEventListener('blur', this.cancel)
    }
    this.config = config
  }

  private key = (event: KeyboardEvent) => { if (scrollKeys.has(event.key)) this.cancel() }

  private cancel = () => {
    if (this.frame) cancelAnimationFrame(this.frame)
    this.frame = 0
    this.active = undefined
  }

  private wheel = (event: WheelEvent) => {
    const config = this.config
    if (!config || !event.isTrusted) return
    const distance = wheelDistance(event)
    const path = event.composedPath()
    if (!distance || event.defaultPrevented || !event.cancelable ||
        path.some(handlesOwnWheel)) {
      this.cancel()
      return
    }
    const direction = Math.sign(distance)
    const element = scrollTarget(path, direction)
    if (!element) { this.cancel(); return }
    event.preventDefault()

    const now = performance.now()
    const actual = element.scrollTop
    let active = this.active
    if (!active || active.element !== element || active.direction !== direction || Math.abs(actual - active.written) > 0.75) {
      active = { element, position: actual, written: actual, target: actual, velocity: 0, direction, wheelAt: -Infinity, frameAt: now }
      this.active = active
    }
    const extra = Math.max(0, 1 - (now - active.wheelAt) / 135) * config.inertia / 100
    const step = distance * config.speed / 100 * (1 + extra)
    const max = element.scrollHeight - element.clientHeight
    const pending = Math.min(Math.abs(active.target - actual), Math.max(180, element.clientHeight * 0.8))
    active.target = Math.max(0, Math.min(max, actual + direction * pending + step))
    active.wheelAt = now
    if (!this.frame) this.frame = requestAnimationFrame(this.advance)
  }

  private advance = (now: number) => {
    const active = this.active
    const config = this.config
    this.frame = 0
    if (!active || !config || !active.element.isConnected ||
        Math.abs(active.element.scrollTop - active.written) > 0.75) { this.cancel(); return }
    const { element } = active
    active.target = Math.min(active.target, Math.max(0, element.scrollHeight - element.clientHeight))
    const dt = Math.max(0, now - active.frameAt)
    active.frameAt = now
    const tau = 15 + config.smoothing * 0.5 + config.inertia * 0.18
    // Closed-form critically damped interpolation uses elapsed time at any refresh rate.
    const offset = active.position - active.target
    const slope = active.velocity + offset / tau
    const falloff = Math.exp(-dt / tau)
    const remaining = (offset + slope * dt) * falloff
    const done = Math.abs(remaining) < 0.45 || Math.sign(remaining) !== Math.sign(offset)
    active.position = done ? active.target : active.target + remaining
    active.velocity = (active.velocity - slope * dt / tau) * falloff
    element.scrollTo({ top: active.position, behavior: 'instant' })
    active.written = element.scrollTop
    if (done) this.active = undefined
    else this.frame = requestAnimationFrame(this.advance)
  }
}
