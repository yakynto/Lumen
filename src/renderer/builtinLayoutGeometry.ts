import type { LayoutPart, LayoutPreset } from '../types/fullscreenLayout'
import type { FullscreenAppearance } from '../types/settings'

interface Area { width: number; height: number }
interface Box extends Area { x: number; y: number; fontSize?: number; weight?: number; iconSize?: number; thickness?: number; hidden?: boolean }
type Frames = Partial<Record<LayoutPart, Box>>
type Preset = Exclude<LayoutPreset, 'Classic'>
type Button = [part: LayoutPart, width: number, height: number, icon?: number]
const limit = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

const rowWidth = (buttons: Button[], gap: number) => buttons.reduce((total, [, width]) => total + width, gap * (buttons.length - 1))

export function builtinLayoutFrames(base: Preset, { width, height }: Area, appearance: FullscreenAppearance): Frames {
  const frames: Frames = {}
  const coverScale = appearance.fullscreenCover / 100
  const textScale = appearance.fullscreenText / 100
  const controls = appearance.fullscreenControls / 100
  const progressScale = appearance.fullscreenProgress / 100
  const density = Math.min(1.34, Math.max(.72, height / 680)) * appearance.fullscreenScale / 100
  const inset = Math.min(width * .08, limit(width * .038, 18, 68))
  const usable = width - 2 * inset
  const waveFit = Math.min(density * controls, usable / 270, height / 180)
  const wave: Button[] = [['wave-badge', 110, 30], ['wave-dislike', 32, 32, 16], ['wave-rebuild', 32, 32, 16], ['wave-settings', 32, 32, 16]]
  const waveHeight = 32 * waveFit
  const top = 6 + waveHeight + 10
  const bottom = height - Math.min(height * .06, limit(height * .048, 16, 42))

  function place(id: LayoutPart, x: number, y: number, w: number, h: number, details: Omit<Partial<Box>, keyof Area | 'x' | 'y'> = {}) {
    frames[id] = { x: x + w / 2, y: y + h / 2, width: w, height: h, ...details }
  }
  function row(buttons: Button[], x: number, centerY: number, gap: number, scale: number) {
    let left = x
    for (const [part, w, h, icon] of buttons) {
      place(part, left, centerY - h * scale / 2, w * scale, h * scale, {
        ...(icon === undefined ? {} : { iconSize: icon * scale }),
        ...(['queue', 'speed', 'wave-badge'].includes(part) ? { fontSize: 13 * scale } : {}),
      })
      left += (w + gap) * scale
    }
  }
  function centeredRow(buttons: Button[], x: number, y: number, gap: number, scale: number) {
    row(buttons, x - rowWidth(buttons, gap) * scale / 2, y, gap, scale)
  }
  function identity(x: number, y: number, w: number, fit: number, like: boolean) {
    const title = 44 * textScale * fit
    const artist = 24 * textScale * fit
    const heart = like ? Math.min(title, 38 * controls * fit) : 0
    const gap = like ? 8 * fit : 0
    place('title', x, y, w - heart - gap, title, { fontSize: 34 * textScale * fit, weight: 650 })
    place('artist', x, y + title + 3 * fit, w, artist, { fontSize: 16 * textScale * fit, weight: 530 })
    if (like) place('favorite', x + w - heart, y + (title - heart) / 2, heart, heart, { iconSize: Math.min(22 * controls * fit, heart * .7) })
    return title + artist + 3 * fit
  }
  function timeline(x: number, y: number, w: number, fit: number, labels: boolean, thickness: number) {
    const labelWidth = labels ? 38 * fit : 0
    const railGap = labels ? 9 * fit : 0
    const available = w - 2 * (labelWidth + railGap)
    const railWidth = Math.min(available, available * progressScale)
    const left = x + (w - railWidth) / 2
    place('progress', left, y - 7 * fit, railWidth, 14 * fit, { thickness: thickness * fit })
    if (labels) {
      place('elapsed', left - railGap - labelWidth, y - 10 * fit, labelWidth, 20 * fit, { fontSize: 12 * fit })
      place('duration', left + railWidth + railGap, y - 10 * fit, labelWidth, 20 * fit, { fontSize: 12 * fit })
    }
  }

  row(wave, width - inset - rowWidth(wave, 6) * waveFit, 6 + waveHeight / 2, 6, waveFit)
  const logo = 32 * waveFit
  place('logo', inset, 6, logo, logo)
  const transport: Button[] = [['shuffle', 38, 38, 19], ['previous', 44, 44, 24], ['play', 66, 66, 28],
    ['next', 44, 44, 24], ['repeat', 38, 38, 19]]
  const volume: Button = ['volume', 152, 36, 16]
  const speed: Button = ['speed', 50, 34]
  const queue: Button = ['queue', 108, 36, 16]

  if (base === 'Horizontal') {
    const stacked = width < 610 || width / height < 1.15
    const artwork = 550 * coverScale
    const column = Math.max(448, rowWidth(transport, 10) * controls)
    const blockHeight = 68 * textScale + 3 + 102 * controls + 66
    const gap = stacked ? 21 : 68
    const targetWidth = stacked ? Math.max(artwork, column) : artwork + gap + column
    const targetHeight = stacked ? artwork + gap + blockHeight : Math.max(artwork, blockHeight)
    const fit = Math.min(density, 570 / column, usable / targetWidth, (bottom - top) / targetHeight)
    const left = (width - targetWidth * fit) / 2
    const centerY = (top + bottom) / 2
    const coverX = stacked ? (width - artwork * fit) / 2 : left
    const coverY = stacked ? centerY - targetHeight * fit / 2 : centerY - artwork * fit / 2
    const x = stacked ? (width - column * fit) / 2 : left + (artwork + gap) * fit
    const y = stacked ? coverY + (artwork + gap) * fit : centerY - blockHeight * fit / 2
    place('cover', coverX, coverY, artwork * fit, artwork * fit)
    const railY = y + identity(x, y, column * fit, fit, true) + 24 * fit
    timeline(x, railY, column * fit, fit, true, 4)
    centeredRow(transport, x + column * fit / 2, railY + (22 + 33 * controls) * fit, 10, controls * fit)
    centeredRow([volume, speed, queue], x + column * fit / 2, railY + (42 + 84 * controls) * fit, 9, controls * fit)
  } else if (base === 'Minimal') {
    const artwork = 510 * coverScale
    const trio = transport.slice(1, 4)
    const below = 68 * textScale + 66 * controls + 52
    const column = Math.max(artwork, 300 * controls)
    const fit = Math.min(density, usable / column, (bottom - top) / (artwork + below))
    const y = (top + bottom - (artwork + below) * fit) / 2
    const center = width / 2
    place('cover', center - artwork * fit / 2, y, artwork * fit, artwork * fit)
    const titleY = y + (artwork + 12) * fit
    const titleWidth = column * fit
    const controlsY = titleY + identity(center - titleWidth / 2, titleY, titleWidth, fit, false) + (13 + 33 * controls) * fit
    centeredRow(trio, center, controlsY, 8, controls * fit)
    const rail = Math.min(titleWidth, 360 * fit)
    const railY = controlsY + (33 * controls + 17) * fit
    timeline(center - rail / 2, railY, rail, fit, false, 2)
    // Keep a deliberate starting point for optional controls revealed in the editor.
    const optional: Button[] = [volume, speed, queue]
    centeredRow(optional, center, Math.min(height - 18 * fit, railY + 35 * fit), 8, controls * fit)
    place('elapsed', center - rail / 2 - 40 * fit, railY - 10 * fit, 36 * fit, 20 * fit)
    place('duration', center + rail / 2 + 4 * fit, railY - 10 * fit, 36 * fit, 20 * fit)
    place('favorite', center + titleWidth / 2 + 5 * fit, titleY, 32 * fit, 32 * fit)
    place('shuffle', center - (rowWidth(trio, 8) / 2 + 46) * controls * fit, controlsY - 19 * controls * fit, 38 * controls * fit, 38 * controls * fit)
    place('repeat', center + (rowWidth(trio, 8) / 2 + 8) * controls * fit, controlsY - 19 * controls * fit, 38 * controls * fit, 38 * controls * fit)
    for (const part of ['logo', 'favorite', 'elapsed', 'duration', 'shuffle', 'repeat', 'volume', 'speed', 'queue'] as const) {
      const box = frames[part]
      if (box) box.hidden = true
    }
  } else {
    const split = width < 800
    const tools = [volume, speed, queue]
    const side = Math.max(280 * textScale, rowWidth(tools, 8) * controls)
    const middle = rowWidth(transport, 8) * controls
    const identityHeight = 68 * textScale + 3
    const firstRow = Math.max(36 * controls, identityHeight)
    const railHeight = split ? firstRow + 66 * controls + 12 : Math.max(firstRow, 66 * controls)
    const minWidth = 2 * side + (split ? 20 : middle + 40)
    const fit = Math.min(density, usable / minWidth, (bottom - top) / (railHeight + 185))
    const railY = bottom - 8 * fit
    const controlsBottom = railY - 24 * fit
    const railTop = controlsBottom - railHeight * fit
    const controlCenter = controlsBottom - (split ? 33 * controls : railHeight / 2) * fit
    const sideCenter = split ? railTop + firstRow * fit / 2 : controlCenter
    const titleWidth = split ? side * fit : Math.min(500 * fit, (usable - middle * fit) / 2 - 20 * fit)
    identity(inset, sideCenter - identityHeight * fit / 2, titleWidth, fit, true)
    centeredRow(transport, width / 2, controlCenter, 8, controls * fit)
    row(tools, width - inset - rowWidth(tools, 8) * controls * fit, sideCenter, 8, controls * fit)
    timeline(inset, railY, usable, fit, true, 4)
    const artwork = Math.min(640 * coverScale * density, usable, railTop - top - 26 * fit)
    place('cover', (width - artwork) / 2, (top + railTop - artwork - 18 * fit) / 2, artwork, artwork)
  }
  return frames
}
