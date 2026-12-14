import { customThemeId, themeColor } from './customTheme'
import type { MotionSettings } from './motion'

export const kinds = ['Snowfall', 'Sakura', 'Rain', 'Stardust', 'Fireflies', 'Autumn', 'Embers', 'Aurora', 'Bubbles', 'Fog', 'Stars'] as const
export type Kind = typeof kinds[number]
export const palettes = ['original', 'accent', 'artwork', 'single', 'multiple'] as const
export const ranges = {
  count: [1, 360], speed: [5, 250], size: [20, 250], spread: [0, 100], opacity: [0, 100],
  glow: [0, 100], blur: [0, 100], wind: [-100, 100], direction: [-180, 180], rotation: [0, 250], turbulence: [0, 100],
} as const
export type Parameter = keyof typeof ranges
export type Effect = Record<Parameter, number> & {
  enabled: boolean; palette: typeof palettes[number]; colors: string[]
}
export interface Mix {
  layers: Record<Kind, Effect>
  area: 'main' | 'full' | 'both'
  layer: 'behind' | 'above'
  cursor: boolean; repel: boolean; recolor: boolean; seasons: boolean; music: boolean
  budget: number; quality: number
}
export interface Preset { name: string; mix: Mix }
export interface EffectsSettings { mix: Mix; presets: Preset[]; links: Record<string, Mix> }

export const atmospheric = (kind: Kind) => kind === 'Aurora' || kind === 'Fog'
export function parameters(kind: Kind) {
  return (Object.keys(ranges) as Parameter[]).filter(key => {
    if (key === 'rotation') return ['Sakura', 'Autumn', 'Stars', 'Snowfall', 'Embers'].includes(kind)
    if (key === 'glow') return kind !== 'Fog'
    if (key === 'wind' || key === 'direction') return kind !== 'Stars'
    if (key === 'blur') return !atmospheric(kind)
    return true
  })
}
const character: Record<Kind, Partial<Effect>> = {
  Snowfall: { count: 125, wind: 10, glow: 12, spread: 78 },
  Sakura: { count: 46, wind: 24, turbulence: 66, opacity: 82 },
  Rain: { count: 210, wind: -26, opacity: 44, spread: 48 },
  Stardust: { count: 180, glow: 55, wind: 15 },
  Fireflies: { count: 38, glow: 88, turbulence: 70, opacity: 88 },
  Autumn: { count: 34, wind: 16, turbulence: 72, opacity: 80 },
  Embers: { count: 86, glow: 75, wind: 12, opacity: 84 },
  Aurora: { count: 3, opacity: 46, glow: 52, spread: 36 },
  Bubbles: { count: 36, opacity: 56, glow: 12 },
  Fog: { count: 9, opacity: 24, wind: 12 },
  Stars: { count: 135, glow: 60, opacity: 80, rotation: 20 },
}
export function defaultEffect(kind: Kind): Effect {
  return { enabled: false, palette: 'original', colors: ['#9bcaff', '#ffc8e6', '#96ffdc'],
    count: 90, speed: 100, size: 100, spread: 65, opacity: 68, glow: 0, blur: 0, wind: 0,
    direction: 0, rotation: 100, turbulence: 42, ...character[kind] }
}
export function layerMap(create: (kind: Kind) => Effect) {
  return Object.fromEntries(kinds.map(kind => [kind, create(kind)])) as Mix['layers']
}
export const emptyMix: Mix = {
  layers: layerMap(defaultEffect), area: 'both', layer: 'behind', cursor: false, repel: false, recolor: false,
  seasons: false, music: false, budget: 240, quality: 100,
}
export const effectsDefaults: EffectsSettings = { mix: emptyMix, presets: [], links: {} }
function preset(name: string, params: Partial<Record<Kind, Partial<Effect>>>): Preset {
  return { name, mix: { ...emptyMix, layers: layerMap(kind => ({ ...defaultEffect(kind), enabled: !!params[kind], ...params[kind] })) } }
}
export const builtins = [
  preset('Winter', { Snowfall: { count: 148, wind: 7, blur: 9 } }),
  preset('Sakura Night', { Sakura: {}, Fireflies: { count: 23, opacity: 67 } }),
  preset('Deep Space', { Stardust: { count: 116 }, Stars: { count: 96 } }),
  preset('Northern Lights', { Aurora: { count: 4, speed: 80 } }),
  preset('Rainy Evening', { Rain: {}, Fog: { opacity: 18 } }),
  preset('Autumn Breeze', { Autumn: { wind: 31 } }),
  preset('Midnight', { Stars: { opacity: 40, speed: 65 }, Stardust: { count: 48, opacity: 32 } }),
]
export function season(month: number): Kind {
  return (['Snowfall', 'Sakura', 'Fireflies', 'Autumn'] as const)[Math.floor(((month + 1) % 12) / 3)]!
}
export function profile(motion: MotionSettings, mix: Mix) {
  switch (motion.mode) {
    case 'performance': return { fps: 30, budget: 52, quality: .62 }
    case 'ultra': return { fps: 90, budget: 480, quality: 1.4 }
    case 'custom': return { fps: motion.fps === 'auto' ? 60 : motion.fps, budget: mix.budget, quality: mix.quality / 100 }
    case 'off': return { fps: 0, budget: 0, quality: 0 }
    default: return { fps: 60, budget: 220, quality: 1 }
  }
}

function requireValid(value: unknown): asserts value {
  if (!value) throw new Error('Invalid Lumen Effects settings')
}
function object(value: unknown): Record<string, unknown> {
  requireValid(value && typeof value === 'object' && !Array.isArray(value))
  return value as Record<string, unknown>
}
function number(value: unknown, min: number, max: number) {
  requireValid(typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max)
  return value
}
export function parseMix(value: unknown): Mix {
  const v = object(value)
  const layers = object(v.layers)
  requireValid(v.area === 'main' || v.area === 'full' || v.area === 'both')
  requireValid(v.layer === 'above' || v.layer === 'behind')
  const result: Mix = { ...emptyMix, area: v.area, layer: v.layer, budget: number(v.budget, 24, 600),
    quality: number(v.quality, 50, 150), layers: layerMap(kind => {
      const row = object(layers[kind])
      const palette = palettes.find(p => p === row.palette)
      requireValid(palette && typeof row.enabled === 'boolean')
      requireValid(Array.isArray(row.colors) && row.colors.length >= 2 && row.colors.length <= 6 &&
        row.colors.every(color => typeof color === 'string' && themeColor.test(color)))
      const effect = defaultEffect(kind)
      for (const key of Object.keys(ranges) as Parameter[]) {
        const [min, max] = ranges[key]
        effect[key] = number(row[key], min, atmospheric(kind) && key === 'count' ? 16 : max)
      }
      return { ...effect, enabled: row.enabled, palette, colors: [...row.colors] }
    }) }
  for (const key of ['cursor', 'repel', 'recolor', 'seasons', 'music'] as const) {
    requireValid(typeof v[key] === 'boolean')
    result[key] = v[key]
  }
  return result
}
export function parsePreset(value: unknown): Preset {
  const v = object(value)
  requireValid(typeof v.name === 'string' && v.name.trim() && v.name.length <= 60)
  return { name: v.name.trim(), mix: parseMix(v.mix) }
}
export function parseEffects(value: unknown): EffectsSettings {
  const v = object(value)
  requireValid(Array.isArray(v.presets) && v.presets.length <= 50)
  const links = Object.entries(object(v.links))
  requireValid(links.length <= 100)
  return { mix: parseMix(v.mix), presets: v.presets.map(parsePreset), links: Object.fromEntries(links.map(([id, mix]) => {
    requireValid(customThemeId.test(id))
    return [id, parseMix(mix)]
  })) }
}
