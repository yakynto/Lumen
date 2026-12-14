import { atmospheric, kinds, season, type Kind, type Mix } from '../../types/effects'
import { colors, curtain, ribbon, sprite } from './paint'

const { sin, cos, PI, random, min, max } = Math
const radii: Record<Kind, number> = {
  Snowfall: 3.2, Sakura: 9, Autumn: 11, Rain: 12, Embers: 3.4, Fireflies: 6.5,
  Stardust: 2.2, Stars: 3, Bubbles: 13, Fog: 260, Aurora: 1,
}
const velocities: Record<Kind, number> = {
  Snowfall: 44, Sakura: 50, Autumn: 63, Rain: 485, Embers: -74, Fireflies: -6,
  Stardust: -9, Stars: 0, Bubbles: -32, Fog: 0, Aurora: 0,
}
function tintShift(hex: string, index: number) {
  if (!index) return hex
  const shade = colors.Aurora[index % colors.Aurora.length]!
  return '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * .63 +
    parseInt(shade.slice(i, i + 2), 16) * .37).toString(16).padStart(2, '0')).join('')
}
export interface Pointer { x: number; y: number; vx: number; vy: number }
export interface Tint { accent: string; artwork: string; track: number; energy: number }
export function activeKinds(mix: Mix, performance: boolean) {
  return kinds.filter(k => (mix.seasons ? k === season(new Date().getMonth()) : mix.layers[k].enabled) &&
    mix.layers[k].opacity && !(performance && atmospheric(k)))
}
export function allocation(ids: Kind[], mix: Mix, budget: number, quality: number) {
  const cost = (k: Kind) => k === 'Aurora' ? 26 : k === 'Fog' ? 7 : 1
  const desired = (k: Kind) => mix.layers[k].count * (atmospheric(k) ? 1 : quality)
  const total = ids.reduce((n, k) => n + desired(k) * cost(k), 0)
  const ratio = min(1, budget / max(total, 1))
  return ids.map(k => max(1, Math.floor(desired(k) * ratio)))
}

function particle(i: number) {
  return { x: random(), y: random(), z: random(), phase: random() * 6.283, rate: .65 + random() * .75,
    spin: (random() - .5) * 2.5, variant: i % 3, dx: 0, dy: 0 }
}
class Layer {
  points: ReturnType<typeof particle>[] = []
  tiles = new Map<number, HTMLCanvasElement>()
  signature = ''
  clock = 0
  ribbon?: CanvasRenderingContext2D
}
export class Field {
  private layers = new Map<Kind, Layer>()
  clear() { this.layers.clear() }

  render(ctx: CanvasRenderingContext2D, width: number, height: number, dt: number, mix: Mix, ids: Kind[],
    counts: number[], quality: number, tint: Tint, pointer?: Pointer, small = false, economy = false) {
    ctx.clearRect(0, 0, width, height)
    for (const id of this.layers.keys()) if (!ids.includes(id)) this.layers.delete(id)
    ids.forEach((id, i) => {
      const layer = this.layers.get(id) ?? new Layer()
      this.layers.set(id, layer)
      const count = counts[i]!
      while (layer.points.length < count) layer.points.push(particle(layer.points.length))
      const e = mix.layers[id]
      const palette = e.palette === 'original' ? colors[id] : e.palette === 'multiple' ? e.colors :
        [e.palette === 'accent' ? tint.accent : e.palette === 'artwork' ? tint.artwork : e.colors[0]!]
      const shifted = mix.recolor && palette.length === 1 ? [tintShift(palette[0]!, tint.track)] : palette
      const signature = [shifted, e.blur, e.glow, quality, economy].join()
      if (layer.signature !== signature) { layer.signature = signature; layer.tiles.clear(); delete layer.ribbon }
      const speed = e.speed / 100
      layer.clock += dt * speed
      const angle = e.direction * PI / 180
      const amplitude = e.turbulence / 100
      const music = mix.music ? tint.energy : 0
      const unit = small ? .62 : 1
      const offset = mix.recolor ? tint.track : 0
      const base = ctx.getTransform()
      for (let n = 0; n < count; n++) {
        const p = layer.points[n]!
        const depth = id === 'Snowfall' ? .15 + .35 * p.variant + .13 * p.z : p.z
        const size = e.size / 100 * (1 + (depth - .5) * 1.65 * e.spread / 100) * (1 + music * .28)
        const t = layer.clock * p.rate + p.phase
        const sway = sin(t * .93) + .43 * cos(t * 1.71 + p.phase)
        const index = (n + offset) % palette.length
        const color = shifted[index]!
        const alpha = min(1, e.opacity / 100 * (.56 + .44 * depth) * (1 + music * .32))
        if (id === 'Aurora') {
          ctx.save()
          ctx.translate(width * .5, height * (.36 + .36 * p.z))
          ctx.rotate(angle)
          ctx.globalAlpha = alpha
          const surface = layer.ribbon ??= ribbon(quality)
          curtain(surface, t * .24 + e.wind * .008 * layer.clock, color, size, amplitude, e.glow / 100)
          ctx.drawImage(surface.canvas, -width, -height * 1.45, width * 2, height * 2)
          ctx.restore()
          continue
        }
        let vx = e.wind * .83 + sway * (3 + 22 * amplitude)
        let vy = velocities[id] * (.58 + depth * .66) * p.rate
        let flicker = 1, rotation = 0, squash = 1
        switch (id) {
          case 'Snowfall': rotation = p.phase + t * p.spin * .55; vx *= .67; break
          case 'Rain': vx = e.wind * 2.6 + sway * (5 + amplitude * 22); rotation = -Math.atan2(vx, vy); break
          case 'Sakura': case 'Autumn':
            vx += sin(t * 1.6) * (id === 'Autumn' ? 33 : 18) * amplitude
            vy *= .88 + .23 * cos(t * 2)
            rotation = p.phase + t * p.spin + sway * .8
            squash = .19 + .81 * Math.abs(cos(t * e.rotation / 100 + p.phase)); break
          case 'Stars':
            vx = 0; rotation = t * p.spin * .25
            flicker = .66 + (.14 + amplitude * .18) * sin(t * .94 + sin(t * .37)); break
          case 'Stardust':
            vx *= .37; vy += 6 * cos(t * .53); flicker = .72 + .26 * sin(t * .78); break
          case 'Fireflies':
            vy += (11 + amplitude * 29) * sin(t * .72 + p.phase)
            vx += 13 * cos(t * .38); flicker = .55 + .42 * sin(t * 1.24 + cos(t * .55)); break
          case 'Embers': rotation = t * p.spin + sway; vy *= 1.18 - p.y * .48; flicker = .8 + .17 * sin(t * 2); break
          case 'Bubbles': vx *= .5; vy *= .95 + .12 * sin(t * 1.3); break
          case 'Fog': vx = 14 + e.wind * .38 + amplitude * 9 * sway; vy = 4 * sin(t * .34); break
        }
        const radius = radii[id] * size * unit
        const pad = id === 'Stars' ? 0 : min(radius * 1.75, min(width, height) * .32)
        const w = width + pad * 2, h = height + pad * 2
        const step = dt * speed * unit
        p.x += (vx * cos(angle) - vy * sin(angle)) * step / w
        p.y += (vy * cos(angle) + vx * sin(angle)) * step / h
        p.x -= Math.floor(p.x); p.y -= Math.floor(p.y)
        let x = p.x * w - pad, y = p.y * h - pad
        let dx = 0, dy = 0
        if (pointer && (mix.repel || mix.cursor) && id !== 'Fog') {
          const ax = x - pointer.x, ay = y - pointer.y
          const distance = Math.hypot(ax, ay)
          const strength = max(0, 1 - distance / (150 * unit)) ** 2
          const push = mix.repel ? 90 * unit / max(distance, 1) : 0
          dx = strength * (ax * push + (mix.cursor ? pointer.vx : 0))
          dy = strength * (ay * push + (mix.cursor ? pointer.vy : 0))
        }
        const follow = 1 - Math.exp(-dt * 6)
        p.dx += (dx - p.dx) * follow; p.dy += (dy - p.dy) * follow
        x += p.dx; y += p.dy
        const fade = id === 'Stars' ? 1 : min(1, min(p.x, p.y, 1 - p.x, 1 - p.y) * (id === 'Fog' ? 6 : 22))
        const variant = id === 'Snowfall' && p.variant === 2 && n % 2 && quality >= 1 ? 2 : 0
        const key = index * 3 + variant
        let tile = layer.tiles.get(key)
        if (!tile) {
          tile = sprite(id, color, economy ? 0 : e.glow, economy ? 0 : e.blur, quality, variant)
          layer.tiles.set(key, tile)
        }
        ctx.globalAlpha = alpha * flicker * fade
        const turn = rotation * (id === 'Rain' ? 1 : e.rotation / 100) + (id === 'Stars' ? 0 : angle)
        const a = base.a * cos(turn), b = base.a * sin(turn)
        ctx.setTransform(a * squash, b * squash, -b, a, x * base.a, y * base.d)
        const r = radius * (id === 'Fog' ? 1.85 : 3)
        const v = id === 'Fog' ? r * .43 : r
        ctx.drawImage(tile, -r, -v, r * 2, v * 2)
      }
      ctx.setTransform(base); ctx.globalAlpha = 1
    })
  }
}
