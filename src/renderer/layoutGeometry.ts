import { layoutParts, type LayoutDesign, type LayoutItem, type LayoutPart } from '../types/fullscreenLayout'
import type { FullscreenAppearance } from '../types/settings'
import { builtinLayoutFrames } from './builtinLayoutGeometry'

type Frame = [x: number, y: number, width: number, height: number]
const classic: Record<LayoutPart, Frame> = {
  cover: [50, 37, 39, 61], title: [50, 72, 43, 7], artist: [50, 78, 42, 4], favorite: [74, 72, 4, 6],
  elapsed: [20, 84, 6, 4], progress: [50, 84, 53, 4], duration: [80, 84, 6, 4],
  shuffle: [37, 91, 4, 6], previous: [43, 91, 4, 6], play: [50, 91, 6, 9], next: [57, 91, 4, 6], repeat: [63, 91, 4, 6],
  volume: [49, 97, 16, 5], speed: [61, 97, 4, 5], queue: [92, 96, 12, 6], logo: [4, 4, 4, 6],
  'wave-badge': [67, 5, 10, 5], 'wave-dislike': [75, 5, 4, 5], 'wave-rebuild': [81, 5, 4, 5], 'wave-settings': [87, 5, 4, 5],
  lyrics: [73, 52, 48, 76],
}
const horizontal: Partial<Record<LayoutPart, Frame>> = {
  cover: [27, 49, 45, 80], title: [73, 34, 39, 10], artist: [73, 44, 37, 6], favorite: [88, 52, 4, 6],
  elapsed: [55, 60, 6, 4], progress: [73, 60, 29, 4], duration: [91, 60, 6, 4],
  shuffle: [59, 71, 4, 6], previous: [65, 71, 4, 6], play: [73, 71, 6, 9], next: [81, 71, 4, 6], repeat: [87, 71, 4, 6],
  volume: [71, 82, 17, 5], speed: [84, 82, 4, 5],
}
const cinematic: Partial<Record<LayoutPart, Frame>> = {
  cover: [50, 40, 62, 76], title: [30, 82, 40, 7], artist: [30, 88, 39, 4], favorite: [53, 83, 4, 6],
  elapsed: [8, 95, 6, 5], progress: [50, 95, 76, 4], duration: [92, 95, 6, 5],
  shuffle: [61, 85, 3, 5], previous: [67, 85, 3, 5], play: [73, 85, 5, 7], next: [79, 85, 3, 5], repeat: [85, 85, 3, 5],
  volume: [12, 4, 12, 5], speed: [21, 4, 4, 5], queue: [94, 85, 10, 6],
}
const minimal: Partial<Record<LayoutPart, Frame>> = {
  cover: [50, 41, 46, 70], title: [50, 82, 58, 8], play: [50, 93, 6, 9],
  previous: [42, 93, 4, 6], next: [58, 93, 4, 6],
}
const minimalVisible = new Set<LayoutPart>(['cover', 'title', 'play', 'previous', 'next'])
const buttonSize: Partial<Record<LayoutPart, [number, number]>> = {
  favorite: [32, 32], play: [58, 58], previous: [34, 34], next: [34, 34], shuffle: [34, 34], repeat: [34, 34],
  speed: [42, 30], queue: [124, 32], logo: [36, 36], 'wave-badge': [92, 26],
  'wave-dislike': [32, 32], 'wave-rebuild': [32, 32], 'wave-settings': [32, 32],
}
const waveOffset: Partial<Record<LayoutPart, number>> = {
  'wave-badge': 160, 'wave-dislike': 92, 'wave-rebuild': 54, 'wave-settings': 16,
}

export function resolvedItem(design: LayoutDesign, id: LayoutPart) {
  const variant = { Classic: classic, Horizontal: horizontal, Cinematic: cinematic, Minimal: minimal, Lyrics: classic }[design.base]
  const [x, y, width, height] = variant[id] ?? classic[id]
  const overrides = design.items[id]
  return { x, y, width, height, opacity: 100, scale: 100, hidden: id === 'lyrics' ? design.base !== 'Lyrics' : design.base === 'Minimal' && !minimalVisible.has(id),
    color: 'auto', locked: false, ...overrides, autoWidth: overrides?.width === undefined, autoHeight: overrides?.height === undefined,
    autoX: overrides?.x === undefined, autoY: overrides?.y === undefined }
}

export function changeItems(design: LayoutDesign, changes: LayoutDesign['items']): LayoutDesign {
  const items = { ...design.items }
  for (const id of layoutParts) {
    if (changes[id]) items[id] = { ...items[id], ...changes[id] }
  }
  return { ...design, items }
}

export interface LayoutBox { x: number; y: number; width: number; height: number }
export interface LayoutArea { width: number; height: number }
export const gridSizes = [16, 24, 32, 48] as const
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
export function percentGrid(value: number, span: number, step: number, min = -Infinity, max = Infinity) {
  const cells = span / 100 / step
  const first = Math.ceil(min * cells - 1e-8)
  const last = Math.floor(max * cells + 1e-8)
  return first <= last ? clamp(Math.round(value * cells), first, last) / cells : clamp(value, min, max)
}
const text = new Set<LayoutPart>(['title', 'artist', 'elapsed', 'duration', 'lyrics'])
export function itemZoom(id: LayoutPart, item: LayoutItem, appearance: FullscreenAppearance) {
  const group = id === 'cover' ? appearance.fullscreenCover : id === 'progress' || id === 'elapsed' || id === 'duration' ? 100 :
    text.has(id) ? appearance.fullscreenText : appearance.fullscreenControls
  return item.scale * appearance.fullscreenScale * group / 1_000_000
}

export function itemWidthZoom(id: LayoutPart, item: LayoutItem, appearance: FullscreenAppearance) {
  return itemZoom(id, item, appearance) * (id === 'progress' ? appearance.fullscreenProgress / 100 : 1)
}

export function withBuiltinLayout(design: LayoutDesign, appearance: FullscreenAppearance, area: LayoutArea | undefined): LayoutDesign {
  if (!design.adaptive || design.base === 'Classic' || !area) return design
  const frames = builtinLayoutFrames(design.base, area, appearance, design.presetVersion ?? 1)
  const items = { ...design.items }
  for (const id of layoutParts) {
    const frame = frames[id]
    if (!frame) continue
    const nominal = { ...resolvedItem(design, id), scale: 100 }
    const zoom = itemZoom(id, nominal, appearance)
    const widthZoom = itemWidthZoom(id, nominal, appearance)
    items[id] = {
      x: frame.x / area.width * 100, y: frame.y / area.height * 100,
      width: frame.width / area.width * 100 / widthZoom, height: frame.height / area.height * 100 / zoom,
      hidden: !!frame.hidden,
      ...(frame.fontSize === undefined ? {} : { fontSize: frame.fontSize / zoom }),
      ...(frame.weight === undefined ? {} : { weight: frame.weight }),
      ...(frame.iconSize === undefined ? {} : { iconSize: frame.iconSize / zoom }),
      ...(frame.thickness === undefined ? {} : { thickness: frame.thickness / zoom }),
      ...items[id],
    }
  }
  return { ...design, items }
}

export function layoutBox(id: LayoutPart, item: ReturnType<typeof resolvedItem>, appearance: FullscreenAppearance, area: LayoutArea): LayoutBox {
  const zoom = itemZoom(id, item, appearance)
  const natural = buttonSize[id]
  const naturalHeight = id === 'progress' ? Math.max(12, item.thickness ?? 5) : natural?.[1]
  let width = clamp((item.autoWidth && natural ? natural[0] / area.width * 100 : item.width) *
    itemWidthZoom(id, item, appearance), .1, 100)
  let height = clamp((item.autoHeight && naturalHeight ? naturalHeight / area.height * 100 : item.height) * zoom, .1, 100)
  if (id === 'cover') {
    const ratio = area.width / area.height
    width = Math.min(width, height / ratio)
    height = width * ratio
  }
  const offset = waveOffset[id]
  const waveSpacing = appearance.fullscreenControls * appearance.fullscreenScale / 10_000
  const waveInset = clamp(area.width * .025, 16, 42)
  const x = item.autoX && offset !== undefined ? 100 - (waveInset + offset * waveSpacing) / area.width * 100 : item.x
  const y = item.autoY && offset !== undefined ? (6 + 16 * waveSpacing) / area.height * 100 : item.y
  return { width, height, x: clamp(x, width / 2, 100 - width / 2), y: clamp(y, height / 2, 100 - height / 2) }
}

export function moveBoxes(boxes: LayoutBox[], dx: number, dy: number) {
  return {
    dx: clamp(dx, -Math.min(...boxes.map(box => box.x - box.width / 2)),
      100 - Math.max(...boxes.map(box => box.x + box.width / 2))),
    dy: clamp(dy, -Math.min(...boxes.map(box => box.y - box.height / 2)),
      100 - Math.max(...boxes.map(box => box.y + box.height / 2))),
  }
}

export function snapAxis(value: number, size: number, candidates: number[], threshold: number) {
  let point: number | undefined
  let shift = threshold
  for (const reference of candidates) {
    for (const edge of [value, value - size / 2, value + size / 2]) {
      if (Math.abs(reference - edge) >= Math.abs(shift)) continue
      shift = reference - edge
      point = reference
    }
  }
  return point === undefined ? { value } : { value: value + shift, point }
}

export function resizeBox(box: LayoutBox, fromX: number, fromY: number, dx: number, dy: number, square: boolean): LayoutBox {
  const anchorX = box.x - fromX * box.width / 2
  const anchorY = box.y - fromY * box.height / 2
  const roomX = fromX < 0 ? anchorX : 100 - anchorX
  const roomY = fromY < 0 ? anchorY : 100 - anchorY
  const aspect = box.width / box.height
  let width = clamp(box.width + dx * fromX, Math.min(.1, roomX), roomX)
  let height = clamp(box.height + dy * fromY, Math.min(.1, roomY), roomY)
  if (square) {
    width = Math.min(Math.abs(dx) >= Math.abs(dy * aspect) ? width : height * aspect, roomX, roomY * aspect)
    height = width / aspect
  }
  return { width, height, x: anchorX + fromX * width / 2, y: anchorY + fromY * height / 2 }
}
