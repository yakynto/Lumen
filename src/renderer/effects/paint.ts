import type { Kind } from '../../types/effects'

export const colors: Record<Kind, string[]> = {
  Snowfall: ['#ffffff', '#cce6ff', '#eaf7ff'], Sakura: ['#ffc2d6', '#ff87ad', '#ffe4ea'],
  Autumn: ['#ed7934', '#d84f2b', '#ffc350', '#b64a26'], Rain: ['#acd5ef', '#e1efff'],
  Stardust: ['#93b7ff', '#e9caff', '#fff4db'], Stars: ['#f7faff', '#c3e6ff', '#ffeec5'],
  Embers: ['#ff7728', '#ffbc4c', '#ffe597'], Fireflies: ['#d3ff6a', '#fff575', '#acff9d'],
  Bubbles: ['#a2e8ff', '#d1bfff', '#a8fff1'], Fog: ['#c5d7ec', '#e2e8f0'],
  Aurora: ['#51f2b8', '#47bde8', '#9d84fa', '#81ffcb'],
}
const tau = Math.PI * 2
const petal = 'M0 16 C-11 5 -14 -9 -4 -16 L0 -12 L5 -16 C14 -6 9 6 0 16Z'
const maple = 'M0 14 L-2 8 L-10 10 L-8 6 L-17 -2 L-12 -3 L-13 -10 L-5 -6 L-6 -12 L-3 -10 L0 -18 L4 -9 L7 -12 L5 -5 L14 -10 L12 -3 L17 -2 L8 6 L10 10 L2 8 L1 17 Z'

// Pre-render soft edges and small highlights once per palette, never blur the entire viewport.
export function sprite(kind: Kind, color: string, glow: number, blur: number, quality: number, variant: number) {
  const tile = document.createElement('canvas')
  tile.width = tile.height = kind === 'Fog' ? 192 : quality > 1 ? 144 : quality < .8 ? 64 : 96
  const c = tile.getContext('2d')!
  const scale = tile.width / 96
  c.setTransform(scale, 0, 0, scale, tile.width / 2, tile.width / 2)
  function disk(x: number, y: number, radius: number) {
    c.beginPath(); c.arc(x, y, radius, 0, tau); c.fill()
  }
  function halo(radius: number, alpha: number) {
    const light = c.createRadialGradient(0, 0, 0, 0, 0, radius)
    light.addColorStop(0, color); light.addColorStop(.4, color + '64'); light.addColorStop(1, color + '00')
    c.fillStyle = light; c.globalAlpha = alpha; disk(0, 0, radius); c.globalAlpha = 1
  }
  if (kind === 'Fog') { halo(48, 1); return tile }
  if (glow) halo(46, glow / 100)
  if (blur) c.filter = 'blur(' + (blur * .078 * scale) + 'px)'
  c.fillStyle = c.strokeStyle = color
  c.lineCap = 'round'
  if (kind === 'Sakura' || kind === 'Autumn') {
    const dye = c.createLinearGradient(-9, -10, 8, 14)
    dye.addColorStop(0, color); dye.addColorStop(.52, color); dye.addColorStop(1, color + '88')
    c.fillStyle = dye
    c.fill(new Path2D(kind === 'Sakura' ? petal : maple))
    c.fillStyle = '#ffffff38'
    c.fill(new Path2D(kind === 'Sakura' ? 'M0 15 Q-16 -5 -4 -15 L0 -11Z' : 'M0 -16 L0 9 L-6 5Z'))
    c.strokeStyle = '#78311b52'
    c.stroke(new Path2D(kind === 'Sakura' ? 'M0 16 Q-1 6 -4 0' : 'M0 15V-14 M0 6L-11 -6 M0 6L11 -6'))
  } else if (kind === 'Rain') {
    const streak = c.createLinearGradient(0, -23, 0, 16)
    streak.addColorStop(0, color + '00'); streak.addColorStop(1, color)
    c.fillStyle = streak; c.fillRect(-1.1, -23, 2.2, 39)
  } else if (kind === 'Bubbles') {
    const rim = c.createRadialGradient(-2, -3, 0, 0, 0, 16)
    rim.addColorStop(0, color + '05'); rim.addColorStop(.73, color + '15'); rim.addColorStop(1, color + '87')
    c.fillStyle = rim; disk(0, 0, 16)
    c.lineWidth = .85; c.stroke()
    c.strokeStyle = '#ffffffeb'; c.lineWidth = 1.8
    c.beginPath(); c.arc(0, 0, 12, 3.78, 4.49); c.stroke()
    c.fillStyle = '#ffffffb0'; disk(9, 7, 1.2)
  } else if (kind === 'Stars') {
    halo(21, .65)
    c.fillStyle = color
    c.fill(new Path2D('M0 -19 Q1 -1 14 0 Q1 1 0 19 Q-1 1 -14 0 Q-1 -1 0 -19'))
    disk(0, 0, 3.8)
  } else if (kind === 'Snowfall' && variant === 2) {
    c.lineWidth = 1.9
    for (let i = 0; i < 6; i++) {
      c.stroke(new Path2D('M0 0 V-16 M-4 -12 L0 -8 L4 -12')); c.rotate(tau / 6)
    }
  } else if (kind === 'Embers') {
    c.beginPath(); c.ellipse(0, 0, 6, 16, .15, 0, tau); c.fill()
    c.fillStyle = '#fff5c7'; disk(0, 0, 4)
  } else if (kind === 'Fireflies') {
    halo(26, .8); c.fillStyle = color; disk(0, 0, 7)
    c.fillStyle = '#fffde3'; disk(0, 0, 4)
  } else {
    halo(22, .76); c.fillStyle = color; disk(0, 0, kind === 'Stardust' ? 7 : 12)
  }
  return tile
}

// Paint whole pixel columns into a small surface, then interpolate them at viewport resolution.
export function ribbon(quality: number) {
  const tile = document.createElement('canvas')
  tile.width = Math.round(350 * quality)
  tile.height = Math.round(150 * quality)
  return tile.getContext('2d')!
}

export function curtain(c: CanvasRenderingContext2D, phase: number,
  color: string, size: number, wave: number, glow: number) {
  const width = c.canvas.width / 2, height = c.canvas.height / 2
  c.clearRect(0, 0, width * 2, height * 2)
  const ramp = c.createLinearGradient(0, -1, 0, .12)
  ramp.addColorStop(0, color + '00'); ramp.addColorStop(.65, color + '54')
  ramp.addColorStop(.88, color); ramp.addColorStop(1, color + '00')
  c.fillStyle = ramp
  const alpha = c.globalAlpha
  for (let x = -width; x < width; x++) {
    const u = x / width
    const fold = Math.sin(u * 7 + phase) + .32 * Math.sin(u * 14 - phase * .73)
    const y = height * (.08 + (.045 + wave * .115) * fold)
    const h = size * height * (.35 + .1 * Math.cos(u * 11 + phase) + glow * .25)
    c.globalAlpha = alpha * (.72 + .18 * Math.sin(phase + u * 19) + .07 * Math.cos(u * 157 - phase))
    c.save(); c.translate(x + width, y + height * 1.45); c.scale(1, h)
    c.fillRect(0, -1, 1, 1.12); c.restore()
  }
  c.globalAlpha = alpha
}
