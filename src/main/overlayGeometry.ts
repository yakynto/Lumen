import type { Rectangle } from 'electron'
import type { OverlayLocation, OverlayPosition } from '../types/overlaySettings'

const margin = 12

export function overlayBounds(area: Rectangle, size: { width: number; height: number }, scale: number,
  position: OverlayPosition, location: OverlayLocation | null = null) {
  const zoom = Math.min(scale / 100, Math.max(1, area.width - 2 * margin) / size.width,
    Math.max(1, area.height - 2 * margin) / size.height)
  const width = Math.max(1, Math.round(size.width * zoom))
  const height = Math.max(1, Math.round(size.height * zoom))
  const edge = (length: number, windowLength: number, end: boolean) => {
    const gap = Math.min(margin, (length - windowLength) / 2)
    return end ? length - windowLength - gap : gap
  }
  const x = location?.x ?? (position === 'center' ? (area.width - width) / 2 :
    edge(area.width, width, position.endsWith('right')))
  const y = location?.y ?? (position === 'center' ? (area.height - height) / 2 :
    edge(area.height, height, position.startsWith('bottom')))
  return { zoom, bounds: {
    x: area.x + Math.round(Math.max(0, Math.min(area.width - width, x))),
    y: area.y + Math.round(Math.max(0, Math.min(area.height - height, y))), width, height,
  } }
}
