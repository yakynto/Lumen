import { useLayoutEffect, useState, type RefObject } from 'react'
import { clamp, itemWidthZoom, itemZoom, resolvedItem } from '../renderer/layoutGeometry'
import { layoutParts, type LayoutDesign, type LayoutItem, type LayoutPart } from '../types/fullscreenLayout'
import type { FullscreenAppearance } from '../types/settings'

export const classicLayout: LayoutDesign = { base: 'Classic', classicReference: true, items: {} }
export interface ClassicReference {
  design: LayoutDesign
  elements: Partial<Record<LayoutPart, HTMLElement>>
  volumeZoom: number
}
const selectors: Partial<Record<LayoutPart, string>> = {
  cover: '.full-stage .feature-cover', title: '.full-stage .full-track-title', artist: '.full-stage .full-controls > p:not(.full-track-title, .playback-status)',
  favorite: '.full-stage .full-favorite', progress: '.full-stage .progress input', elapsed: '.full-stage .progress > span:first-child',
  duration: '.full-stage .progress > span:last-child', play: '.full-stage .play-key', previous: '.full-stage .transport button:nth-child(2)',
  next: '.full-stage .transport button:nth-child(4)', shuffle: '.full-stage .transport button:first-child',
  repeat: '.full-stage .transport button:last-child', volume: '.full-stage .volume', speed: '.full-stage .speed-trigger',
  queue: '.full-classic-footer .full-queue-toggle', logo: '.full-header .brand-theme',
  'wave-badge': '.full-header .wave-badge', 'wave-dislike': '.full-header .wave-player-actions button:has(.lucide-thumbs-down)',
  'wave-rebuild': '.full-header .wave-player-actions button:has(.lucide-refresh-cw)',
  'wave-settings': '.full-header .wave-player-actions button:has(.lucide-sliders-horizontal)',
}

export function useClassicReference(root: RefObject<HTMLElement | null>, enabled: boolean, appearance: FullscreenAppearance,
  track: string | undefined, wave: boolean) {
  const [reference, setReference] = useState<ClassicReference>()
  const { fullscreenScale, fullscreenCover, fullscreenText, fullscreenProgress, fullscreenControls } = appearance
  useLayoutEffect(() => {
    if (!enabled || !root.current) { setReference(undefined); return }
    const node = root.current
    const elements: ClassicReference['elements'] = {}
    for (const part of layoutParts) {
      const selector = selectors[part]
      if (!selector) continue
      const element = node.querySelector<HTMLElement>(':scope > ' + selector)
      if (element) elements[part] = element
    }

    function measure() {
      const area = node.getBoundingClientRect()
      if (!area.width || !area.height) return
      const items: LayoutDesign['items'] = {}
      let volumeZoom = 1
      for (const part of layoutParts) {
        const element = elements[part]
        if (!element) continue
        const bounds = element.getBoundingClientRect()
        if (!bounds.width || !bounds.height) continue
        const item = resolvedItem(classicLayout, part)
        const metrics: Partial<LayoutItem> = {}
        const scale = itemZoom(part, item, appearance)
        if (part === 'volume' && element.offsetWidth) volumeZoom = bounds.width / element.offsetWidth
        if (part === 'progress') metrics.thickness = bounds.height
        if (part === 'cover') metrics.radius = parseFloat(getComputedStyle(element).borderTopLeftRadius) * bounds.width / element.offsetWidth
        if (['title', 'artist', 'elapsed', 'duration', 'speed'].includes(part)) {
          const style = getComputedStyle(element)
          metrics.fontSize = parseFloat(style.fontSize) * bounds.height / element.offsetHeight
          metrics.weight = Number(style.fontWeight)
        }
        const icon = element.querySelector<SVGElement>(':scope > svg')
        if (icon && part !== 'cover') metrics.iconSize = icon.getBoundingClientRect().width
        items[part] = {
          x: (bounds.left + bounds.width / 2 - area.left) / area.width * 100,
          y: (bounds.top + bounds.height / 2 - area.top) / area.height * 100,
          width: clamp(bounds.width / area.width * 100 / itemWidthZoom(part, item, appearance), .1, 100),
          height: clamp(bounds.height / area.height * 100 / scale, .1, 100),
          ...metrics,
        }
      }
      setReference(previous => previous?.elements === elements && previous.volumeZoom === volumeZoom &&
        JSON.stringify(previous.design.items) === JSON.stringify(items) ? previous : { elements, volumeZoom, design: { ...classicLayout, items } })
    }

    const observer = new ResizeObserver(measure)
    observer.observe(node)
    const content = node.querySelector(':scope > .full-stage .full-content')
    if (content) observer.observe(content)
    for (const element of Object.values(elements)) observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [root, enabled, fullscreenScale, fullscreenCover, fullscreenText, fullscreenProgress, fullscreenControls, track, wave])
  return reference
}

export function withClassicReference(design: LayoutDesign, reference: ClassicReference | undefined, appearance: FullscreenAppearance): LayoutDesign {
  if (!design.classicReference || !reference) return design
  const items = { ...design.items }
  for (const part of layoutParts) {
    const measurement = reference.design.items[part]
    if (!measurement) continue
    const { thickness, radius, iconSize, fontSize, ...box } = measurement
    const scale = itemZoom(part, resolvedItem(classicLayout, part), appearance)
    items[part] = {
      ...box,
      ...(thickness ? { thickness: thickness / scale } : {}),
      ...(radius ? { radius: radius / scale } : {}),
      ...(iconSize ? { iconSize: iconSize / scale } : {}),
      ...(fontSize ? { fontSize: fontSize / scale } : {}),
      ...items[part],
    }
  }
  return { ...design, items }
}

export function followsClassic(design: LayoutDesign, part: LayoutPart, reference: ClassicReference | undefined) {
  if (!design.classicReference || !reference?.design.items[part]) return false
  const item = design.items[part]
  return !item || Object.keys(item).every(key => key === 'locked' || key === 'group')
}
