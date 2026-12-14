import type { LayoutPart, LayoutPreset } from '../types/fullscreenLayout'
import type { FullscreenAppearance } from '../types/settings'

interface Area { width: number; height: number }
interface Box extends Area { x: number; y: number; fontSize?: number; weight?: number; iconSize?: number; thickness?: number; hidden?: boolean }
type Frames = Partial<Record<LayoutPart, Box>>
type Preset = Exclude<LayoutPreset, 'Classic'>
type Button = [part: LayoutPart, width: number, height: number, icon?: number]
const limit = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

const rowWidth = (buttons: Button[], gap: number) => buttons.reduce((total, [, width]) => total + width, gap * (buttons.length - 1))

const wave: Button[] = [['wave-badge', 110, 30], ['wave-dislike', 32, 32, 16], ['wave-rebuild', 32, 32, 16], ['wave-settings', 32, 32, 16]]
const transport: Button[] = [['shuffle', 38, 38, 19], ['previous', 44, 44, 24], ['play', 66, 66, 28],
  ['next', 44, 44, 24], ['repeat', 38, 38, 19]]

export function builtinLayoutFrames(base: Preset, area: Area, appearance: FullscreenAppearance, version: 1 | 2): Frames {
  if (version === 2 && base !== 'Lyrics') return playerFrames(base, area, appearance)
  const { width, height } = area
  const { frames, place, row, centeredRow } = frameWriter()
  const coverScale = appearance.fullscreenCover / 100
  const textScale = appearance.fullscreenText / 100
  const controls = appearance.fullscreenControls / 100
  const progressScale = appearance.fullscreenProgress / 100
  const density = Math.min(1.34, Math.max(.72, height / 680)) * appearance.fullscreenScale / 100
  const inset = Math.min(width * .08, limit(width * .038, 18, 68))
  const usable = width - 2 * inset
  const waveFit = Math.min(density * controls, usable / 270, height / 180)
  const waveHeight = 32 * waveFit
  const top = 6 + waveHeight + 10
  const bottom = height - Math.min(height * .06, limit(height * .048, 16, 42))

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
  const volume: Button = ['volume', 152, 36, 16]
  const speed: Button = ['speed', 50, 34]
  const queue: Button = ['queue', 108, 36, 16]

  if (base === 'Lyrics') {
    // Size both columns from the same vertical budget. On a narrow window the player
    // becomes a horizontal strip, leaving a continuous reading area underneath it.
    const narrow = width < 620
    const unit = limit(height / 780, .8, 1.34) * appearance.fullscreenScale / 100
    const start = Math.max(top, limit(height * .078, 60, 106))
    const space = height - start - limit(height * .045, 14, 74)
    const gap = limit(width * .066, 22, 152)
    const panelWidth = narrow ? usable : Math.min(usable * .535, height * .92, 1080)
    const column = narrow ? usable * .62 : usable - panelWidth - gap
    const compactHeight = narrow ? Math.min(space * .43, column * .74) : space
    const buttonScale = Math.min(controls, 1.22)
    const metadataHeight = 61 * textScale
    const coverGap = narrow ? 5 : 17
    const railGap = narrow ? 20 : 18
    // Include the time labels, 64px play button and 34px footer in the height budget.
    const block = metadataHeight + coverGap + 2 + railGap + 27 + 12 + 98 * buttonScale
    const fit = Math.min(unit, column / 314, compactHeight / (block + (narrow ? 0 : 135)))
    const title = 37 * textScale * fit
    const artist = 24 * textScale * fit
    const action = buttonScale * fit
    const heart = Math.min(42 * action, title + artist)
    const barHeight = 18 * fit
    const controlHeight = block * fit
    const artwork = narrow ? Math.min(usable * .33, compactHeight, 245 * coverScale) :
      Math.min(column, space - controlHeight, 620 * coverScale * unit)
    const playerWidth = narrow ? column : Math.min(column, Math.max(artwork, 332 * fit))
    const playerHeight = narrow ? Math.max(artwork, controlHeight) : artwork + controlHeight
    const playerX = narrow ? width - inset - playerWidth : (width - playerWidth - gap - panelWidth) / 2
    const playerY = start + (narrow ? 0 : (space - playerHeight) / 2)
    const center = playerX + playerWidth / 2
    const copyY = playerY + (narrow ? (playerHeight - controlHeight) / 2 : artwork) + coverGap * fit
    const copyWidth = playerWidth - heart - 12 * fit
    const logoSize = Math.min(36, logo)
    place('logo', inset, 26 - logoSize / 2, logoSize, logoSize)
    place('cover', narrow ? inset : center - artwork / 2, playerY + (narrow ? (playerHeight - artwork) / 2 : 0), artwork, artwork)
    place('title', playerX, copyY, copyWidth, title, { fontSize: title * .78, weight: 690 })
    place('artist', playerX, copyY + title + 2 * fit, copyWidth, artist, { fontSize: artist * .69, weight: 510 })
    place('favorite', playerX + playerWidth - heart, copyY + (title + artist - heart) / 2, heart, heart,
      { iconSize: heart * .52 })

    const railY = copyY + title + artist + (2 + railGap) * fit
    const railWidth = playerWidth * Math.min(progressScale, 1)
    const timeWidth = Math.min(62 * fit, playerWidth / 3)
    place('progress', center - railWidth / 2, railY - barHeight / 2, railWidth, barHeight, { thickness: 4 * fit })
    place('elapsed', center - railWidth / 2, railY + 9 * fit, timeWidth, 16 * fit, { fontSize: 12 * fit })
    place('duration', center + railWidth / 2 - timeWidth, railY + 9 * fit, timeWidth, 16 * fit, { fontSize: 12 * fit })

    const playY = railY + 27 * fit + 32 * action
    const buttons: Button[] = transport.map(button => button[0] === 'play' ? ['play', 64, 64, 26] : button)
    centeredRow(buttons, center, playY, 15, Math.min(action, playerWidth / rowWidth(buttons, 15)))
    const footerY = playY + 32 * action + 12 * fit + 17 * action
    const toolFit = Math.min(action, playerWidth / 306)
    const queueWidth = 116 * toolFit
    const speedWidth = 56 * toolFit
    const toolGap = 11 * toolFit
    const toolWidth = Math.min(playerWidth, 446 * toolFit)
    const volumeWidth = Math.min(200 * toolFit, toolWidth - speedWidth - queueWidth - 2 * toolGap)
    const tools: Button[] = [['speed', 56, 34], ['queue', 116, 34, 16]]
    place('volume', center - toolWidth / 2, footerY - 17 * toolFit, volumeWidth, 34 * toolFit, { iconSize: 17 * toolFit })
    row(tools, center + toolWidth / 2 - speedWidth - queueWidth - toolGap, footerY, 11, toolFit)

    const panelY = narrow ? playerY + playerHeight + 10 : playerY - Math.min(28, (space - playerHeight) / 2)
    const panelHeight = narrow ? space + start - panelY : playerHeight + 2 * (playerY - panelY)
    place('lyrics', narrow ? inset : playerX + playerWidth + gap, panelY, panelWidth, panelHeight)
  } else if (base === 'Horizontal') {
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

function frameWriter() {
  const frames: Frames = {}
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
  return { frames, place, row, centeredRow }
}

function playerFrames(base: Exclude<Preset, 'Lyrics'>, { width, height }: Area, appearance: FullscreenAppearance): Frames {
  const { frames, place, row, centeredRow } = frameWriter()
  const scale = appearance.fullscreenScale / 100
  const unit = limit(height / 760, .82, 1.65) * scale
  const cover = appearance.fullscreenCover / 100
  const text = appearance.fullscreenText / 100
  const controls = appearance.fullscreenControls / 100
  const center = width / 2
  const inset = limit(width * .045, 14, 110)
  const usable = width - 2 * inset
  const waveFit = Math.min(unit * controls, 1.32, usable / rowWidth(wave, 6), height / 390)
  const top = 52 + 32 * waveFit + 8
  const bottom = height - limit(height * .05, 14, 90)
  const space = bottom - top
  const logo = limit(34 * unit * controls, 28, 38)
  place('logo', limit(width * .025, 16, 42), (width <= 710 ? 22 : 26) - logo / 2, logo, logo, { hidden: base === 'Minimal' })
  row(wave, width - inset - rowWidth(wave, 6) * waveFit, 52 + 16 * waveFit, 6, waveFit)

  const minimal = base === 'Minimal'
  const horizontal = base === 'Horizontal'
  const titleSize = horizontal ? 37 : minimal ? 29 : 28
  const titleHeight = Math.ceil(titleSize * 1.26) * text
  const artistHeight = (horizontal ? 26 : 23) * text
  const copyHeight = titleHeight + artistHeight + 4
  function identity(x: number, y: number, w: number, fit: number) {
    const heart = minimal ? 0 : Math.min(42 * controls, copyHeight, w / fit * .2) * fit
    const copy = w - (heart ? heart + 14 * fit : 0)
    place('title', x, y, copy, titleHeight * fit, { fontSize: titleSize * text * fit, weight: minimal ? 620 : 680 })
    place('artist', x, y + (titleHeight + 4) * fit, copy, artistHeight * fit, {
      fontSize: (horizontal ? 18 : 16) * text * fit, weight: 490,
    })
    if (heart) place('favorite', x + w - heart, y + (copyHeight * fit - heart) / 2, heart, heart, { iconSize: heart * .51 })
  }

  // Horizontal uses the whole column for seeking. The other modes put both clocks on the same baseline.
  function timeline(mid: number, y: number, w: number, fit: number) {
    const clockFit = Math.max(fit, Math.min(.86, fit * 1.28))
    const clock = 54 * clockFit
    const gutter = horizontal ? 0 : clock + 10 * fit
    const rail = (w - 2 * gutter) * Math.min(1, appearance.fullscreenProgress / 100)
    const left = mid - rail / 2
    const labelY = y + (horizontal ? 10 : -9) * fit
    place('progress', left, y - 10 * fit, rail, 20 * fit, { thickness: (minimal ? 3 : 4) * fit })
    place('elapsed', left - gutter, labelY, clock, 18 * fit, { fontSize: 12 * clockFit })
    place('duration', left + rail + gutter - clock, labelY, clock, 18 * fit, { fontSize: 12 * clockFit })
  }

  const tools: Button[] = [['volume', minimal ? 124 : 148, 36, 17], ['speed', 54, 36], ['queue', 126, 36, 16]]
  if (minimal) tools.unshift(['favorite', 36, 36, 19])
  const toolGap = minimal ? 8 : 12
  const toolsWidth = rowWidth(tools, toolGap)
  const playGap = minimal ? 9 : 13
  const playWidth = rowWidth(transport, playGap)

  if (horizontal || minimal) {
    const stacked = minimal || width < height * 1.06 || (width < 560 && height > 440)
    const gap = stacked ? 22 : width < 670 ? 40 : 68
    const column = minimal ? 478 : 490
    const art = (minimal ? 410 : 460) * cover
    const railGap = minimal ? 19 : 30
    const playOffset = minimal ? 23 : 36
    const toolsGap = minimal ? 16 : 23
    const block = copyHeight + railGap + playOffset + toolsGap + 102 * controls
    // Keep text and controls legible when the cover grows or the two columns stack.
    const fit = Math.min(unit, usable / (stacked ? 360 : 590), space / (block + (stacked ? 160 : 0)))
    const w = Math.min(column * fit, stacked ? usable : usable * (width < 670 ? .59 : .54))
    const size = Math.min(art * unit, stacked ? usable : usable - w - gap * fit,
      stacked ? space - (block + gap) * fit : space)
    const groupHeight = stacked ? size + (gap + block) * fit : Math.max(size, block * fit)
    const groupY = Math.max(top, height * .515 - groupHeight / 2)
    const x = stacked ? center - w / 2 : center + (size + gap * fit - w) / 2
    const mid = x + w / 2
    const y = groupY + (stacked ? size + gap * fit : (groupHeight - block * fit) / 2)
    place('cover', stacked ? center - size / 2 : x - gap * fit - size, groupY + (stacked ? 0 : (groupHeight - size) / 2), size, size)
    identity(x, y, w, fit)
    const railY = y + (copyHeight + railGap) * fit
    timeline(mid, railY, w, fit)
    const playY = railY + (playOffset + 33 * controls) * fit
    centeredRow(transport, mid, playY, playGap, Math.min(controls * fit, w / playWidth))
    const toolsY = playY + (toolsGap + 51 * controls) * fit
    centeredRow(tools, mid, toolsY, toolGap, Math.min((minimal ? .94 : 1) * controls * fit, w / toolsWidth))
    return frames
  }

  // Cinematic keeps a centered transport and equal side columns until the actions need a second row.
  const compact = usable < 560
  const split = usable < 900
  const band = Math.min(usable, 1400 * unit)
  const minBand = compact ? toolsWidth : split ? 260 + 24 + toolsWidth : 2 * (toolsWidth + 26) + playWidth
  const sideHeight = Math.max(copyHeight, 36 * controls)
  const rowHeight = compact ? copyHeight : split ? sideHeight : Math.max(sideHeight, 66 * controls)
  const footer = rowHeight + 26 + 10 + (split ? 66 * controls + 14 : 0) + (compact ? 36 * controls + 10 : 0)
  const fit = Math.min(unit, band / minBand, space / (footer + 140))
  const left = center - band / 2
  const playFit = Math.min(controls * fit, (split ? band : band - (2 * toolsWidth + 52) * fit) / playWidth)
  const side = compact ? band : split ? band - (toolsWidth + 24) * fit : (band - playWidth * playFit) / 2 - 26 * fit
  const rowY = bottom - footer * fit
  const midY = rowY + rowHeight * fit / 2
  const playY = split ? rowY + (rowHeight + 14 + 33 * controls) * fit : midY
  const toolsY = compact ? playY + (51 * controls + 10) * fit : midY
  const toolFit = Math.min(controls * fit, (split ? toolsWidth * fit : side) / toolsWidth)
  const artwork = Math.min(usable, 575 * unit * cover, rowY - top - 40 * fit)
  place('cover', center - artwork / 2, (top + rowY - artwork - 24 * fit) / 2, artwork, artwork)
  identity(left, midY - copyHeight * fit / 2, split ? side : Math.min(side, 410 * fit), fit)
  centeredRow(transport, center, playY, playGap, playFit)
  row(tools, compact ? center - toolsWidth * toolFit / 2 : left + band - toolsWidth * toolFit, toolsY, toolGap, toolFit)
  timeline(center, bottom - 10 * fit, band, fit)
  return frames
}
