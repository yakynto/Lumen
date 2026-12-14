import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { motion } from '../renderer/MotionController'
import type { Entry } from '../playback/PlaybackEngine'

const scrollKeys = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

export function useQueueNavigation(open: boolean, active: number | null, queue: readonly Entry<unknown>[]) {
  const list = useRef<HTMLDivElement>(null)
  const current = useRef<HTMLDivElement>(null)
  const [outside, setOutside] = useState(false)
  const reveal = useRef(() => {})
  const pausedUntil = useRef(0)
  // Appending recommendations or refreshing metadata must not interrupt browsing.
  const index = useMemo(() => queue.findIndex(entry => entry.id === active), [queue, active])
  const populated = queue.length > 0

  useLayoutEffect(() => {
    pausedUntil.current = 0
  }, [open, populated])

  useLayoutEffect(() => {
    const box = list.current
    const row = current.current
    if (!open || !box || !row) {
      setOutside(false)
      return
    }

    let frame = 0
    let written = box.scrollTop
    const visible = () => {
      const top = row.offsetTop - box.scrollTop
      return top >= -0.5 && top + row.offsetHeight <= box.clientHeight + 0.5
    }
    const update = () => setOutside(!visible())
    const pause = () => {
      cancelAnimationFrame(frame)
      pausedUntil.current = performance.now() + 2000
    }
    const scroll = () => {
      if (Math.abs(box.scrollTop - written) > 0.5) pause()
      update()
    }
    const pointer = (event: PointerEvent) => {
      if (event.target === box || event.pointerType === 'touch' || event.button === 1) pause()
    }
    const key = (event: KeyboardEvent) => { if (scrollKeys.has(event.key)) pause() }

    const center = () => {
      cancelAnimationFrame(frame)
      pausedUntil.current = 0
      const start = box.scrollTop
      const target = row.offsetTop + (row.offsetHeight - box.clientHeight) / 2
      const end = Math.max(0, Math.min(target, box.scrollHeight - box.clientHeight))
      const duration = motion.allowsSmoothScroll() && motion.allows('panels') ? motion.duration('panel') : 0
      const begin = performance.now()
      const step = () => {
        const progress = duration ? Math.min(1, (performance.now() - begin) / duration) : 1
        box.scrollTop = start + (end - start) * (1 - (1 - progress) ** 3)
        written = box.scrollTop
        if (progress < 1) frame = requestAnimationFrame(step)
        else update()
      }
      step()
    }
    reveal.current = center
    // Only reconsider following when the active entry or its position changes. Idle time alone never moves the list.
    if (!visible() && performance.now() >= pausedUntil.current && !box.querySelector('.is-dragging')) center()
    else update()

    const resize = new ResizeObserver(update)
    resize.observe(box)
    resize.observe(row)
    const listeners = new AbortController()
    const { signal } = listeners
    box.addEventListener('scroll', scroll, { signal })
    box.addEventListener('wheel', pause, { signal, passive: true })
    box.addEventListener('pointerdown', pointer, { signal })
    box.addEventListener('keydown', key, { signal })
    box.addEventListener('dragstart', pause, { signal })
    box.addEventListener('dragend', pause, { signal })
    box.addEventListener('drop', pause, { signal, capture: true })
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      listeners.abort()
    }
  }, [open, active, index])

  return { list, current, outside, reveal: () => reveal.current() }
}
