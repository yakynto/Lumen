import { useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { PlaybackProgress, type ProgressSample } from './PlaybackProgress'

interface ProgressState extends ProgressSample { enabled: boolean }
interface Options<T> {
  store: { getState(): T; subscribe(listener: (state: T) => void): () => void }
  read(state: T): ProgressState
  fill: string
  format(ms: number): string
  unknownDuration: string
}

export function usePlaybackProgress<T, Label extends HTMLElement = HTMLSpanElement>(
  { store, read, fill, format, unknownDuration }: Options<T>, animate = true,
) {
  const inputRef = useRef<HTMLInputElement>(null)
  const elapsedRef = useRef<Label>(null)
  const durationRef = useRef<Label>(null)
  const gesture = useRef<(mode: 'drag' | 'seek' | 'cancel', value?: number) => void>(() => {})

  useLayoutEffect(() => {
    const input = inputRef.current!, elapsed = elapsedRef.current!, duration = durationRef.current!
    const visual = new PlaybackProgress()
    let state: ProgressState
    let frame = 0
    let draft: number | undefined
    let pending: ReturnType<typeof setTimeout> | undefined
    let lastSecond = -1

    function render(value: number) {
      input.value = String(Math.min(state.duration, Math.max(0, value)))
      const position = input.valueAsNumber
      input.style.setProperty(fill, (state.duration ? position / state.duration * 100 : 0) + '%')
      const second = Math.floor(position / 1000)
      if (second !== lastSecond) {
        lastSecond = second
        const label = format(position)
        elapsed.textContent = label
        input.setAttribute('aria-valuetext', label)
      }
    }

    function draw(now: number) {
      cancelAnimationFrame(frame)
      render(draft ?? visual.position(now))
      if (animate && !document.hidden && draft === undefined && visual.moving(now)) {
        frame = requestAnimationFrame(draw)
      }
    }

    function update(source: T) {
      const next = read(source)
      if (state && next.active === state.active && next.position === state.position && next.duration === state.duration &&
          next.playing === state.playing && next.rate === state.rate && next.revision === state.revision &&
          next.enabled === state.enabled) return
      if (!state || next.duration !== state.duration) {
        input.max = String(Math.max(1, next.duration))
        duration.textContent = next.duration ? format(next.duration) : unknownDuration
      }
      if (state && (next.active !== state.active || !next.enabled || (pending && next.revision !== state.revision))) {
        clearTimeout(pending)
        pending = undefined
        draft = undefined
      }
      input.disabled = !next.enabled
      state = next
      const now = performance.now()
      visual.update(animate ? state : { ...state, playing: false }, now)
      draw(now)
    }

    gesture.current = (mode, value) => {
      clearTimeout(pending)
      pending = undefined
      draft = mode === 'cancel' ? undefined : value
      if (mode === 'seek') {
        // Keep the new position visible while the Overlay command crosses IPC.
        pending = setTimeout(() => {
          pending = undefined
          draft = undefined
          draw(performance.now())
        }, 500)
      }
      draw(performance.now())
    }

    const visibility = () => draw(performance.now())
    const unsubscribe = store.subscribe(update)
    update(store.getState())
    document.addEventListener('visibilitychange', visibility)
    return () => {
      unsubscribe()
      cancelAnimationFrame(frame)
      clearTimeout(pending)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [store, read, fill, format, unknownDuration, animate])

  return { inputRef, elapsedRef, durationRef, gesture }
}

// Keep the range's existing 100 ms arrow-key increment while painting fractional positions.
export function progressKey(event: KeyboardEvent<HTMLInputElement>, seek: (ms: number) => void) {
  const { valueAsNumber, max } = event.currentTarget
  const limit = Number(max)
  const step = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -100 :
    event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 100 :
    event.key === 'PageDown' ? -limit / 10 : event.key === 'PageUp' ? limit / 10 : 0
  if (!step && event.key !== 'Home' && event.key !== 'End') return
  event.preventDefault()
  seek(event.key === 'Home' ? 0 : event.key === 'End' ? limit : Math.max(0, Math.min(limit, valueAsNumber + step)))
}
