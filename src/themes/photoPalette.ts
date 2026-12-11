import defaultTheme from './definitions/lumen-default'
import type { ThemeTokens } from './ThemeDefinition'
import { themeColor, type CustomColorKey, type InterfaceColors } from '../types/customTheme'

export function storedPhotoPalette(value: unknown): ThemeTokens | undefined {
  if (!value || typeof value !== 'object') return
  const raw = value as Record<string, unknown>
  const palette = { ...defaultTheme.tokens } as ThemeTokens
  for (const key of Object.keys(palette) as (keyof ThemeTokens)[]) {
    const token = raw[key]
    if (typeof token !== 'string' || token.length > 200 ||
        !/^(?:#[a-f0-9]{6,8}|[\d.]+|(?:linear|radial)-gradient\([ #%,.a-z0-9-]+\)(?:, #[a-f0-9]{6})?)$/.test(token)) return
    palette[key] = token
  }
  if (!themeColor.test(palette.bg) || !themeColor.test(palette.titlebar) || !themeColor.test(palette.text)) return
  return palette
}

function hueAndSaturation(color: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255) as [number, number, number]
  const max = Math.max(r, g, b), min = Math.min(r, g, b), span = max - min
  const sector = !span ? 0 : max === r ? (g - b) / span : max === g ? 2 + (b - r) / span : 4 + (r - g) / span
  return { hue: (sector * 60 + 360) % 360, saturation: max ? span / max : 0 }
}

function hsl(hue: number, saturation: number, light: number) {
  const l = light / 100
  const a = saturation / 100 * Math.min(l, 1 - l)
  return '#' + [0, 8, 4].map(n => {
    const k = (n + hue / 30) % 12
    const channel = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(channel * 255).toString(16).padStart(2, '0')
  }).join('')
}

export function luminance(color: string) {
  return rgbLuminance([1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)))
}

export function rgbLuminance(rgb: readonly number[]) {
  return rgb.slice(0, 3).reduce((sum, component, channel) => {
    const value = component / 255
    return sum + [.2126, .7152, .0722][channel]! * (value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
  }, 0)
}

export function photoPalette(dominant: string, override: string | null, lightness?: number): ThemeTokens {
  const color = themeColor.test(dominant) ? dominant : '#a78bfa'
  const source = hueAndSaturation(color)
  const light = (lightness ?? luminance(color) * 100) >= 63
  const channels = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16))
  const neutral = Math.max(...channels) - Math.min(...channels) < 18
  const custom = override && themeColor.test(override) ? override : null
  const choice = custom ? hueAndSaturation(custom) : source
  const saturation = neutral ? 0 : 20 + source.saturation * 46
  const tone = (step: number) => hsl(source.hue, saturation, light ? 100 - step * .49 : step + 2)
  const accentSaturation = !custom && neutral ? 0 : 36 + choice.saturation * 53
  const readable = (hue: number, chroma: number, initial?: string) => {
    let level = light ? 36 : 74
    let value = initial ?? hsl(hue, chroma, level)
    while (light ? luminance(value) > .040 : luminance(value) < .64) {
      level += light ? -1 : 1
      value = hsl(hue, chroma, level)
    }
    return value
  }
  const active = readable(choice.hue, accentSaturation, custom ?? undefined)
  const status = (hue: number) => neutral ? active : readable(hue, 55)
  const text = light ? '#171717' : '#fafafa'
  const muted = light ? '#303030' : '#dadada'
  const ink = luminance(active) < .179 ? '#ffffff' : '#080808'
  const bg = tone(5), panel = tone(9), surface = tone(13), hover = tone(21), line = tone(32)
  return {
    ...defaultTheme.tokens,
    bg, panel, surface, hover, line, accent: active,
    titlebar: tone(8), player: tone(10), card: tone(14), dialog: tone(11), menu: tone(15), input: tone(17),
    text, muted, inactive: light ? '#626262' : '#b5b5b5', icon: muted,
    active, like: active, progress: active, primary: active, play: active, 'full-play': active,
    'primary-hover': hsl(choice.hue, accentSaturation, light ? 17 : 90),
    'primary-ink': ink, 'play-ink': ink, 'full-play-ink': ink,
    success: status(140), warning: status(39), danger: status(350),
    selected: tone(24), 'selected-surface': tone(20), pressed: tone(23), button: surface,
    scrollbar: line, 'range-track': tone(34), 'range-thumb': active, 'settings-range-track': tone(29), 'settings-range-rim': line,
    'cover-shadow': bg, notice: tone(18), 'notice-text': active, backdrop: bg,
    'search-results': tone(10), skeleton: hover, 'cover-action': bg, 'artwork-scrim': bg, 'cover-action-soft': panel,
    'welcome-wash': panel, 'welcome-muted': muted, 'resume-start': hover,
    'record-base': tone(7), 'record-glint': tone(26), 'record-dark': tone(9), 'record-light': tone(23), 'record-hub': bg,
    'ambient-bg': tone(8), 'fullscreen-wash': `linear-gradient(180deg, ${bg}24, ${bg}80)`,
    'style-preview-blur': `radial-gradient(ellipse at 38% 30%, ${hover}, ${bg} 72%)`,
    'style-preview-glow': `radial-gradient(ellipse at 50% 46%, ${line}, transparent 62%), ${bg}`,
    'style-preview-cover': `linear-gradient(150deg, ${panel}, ${active} 48%, ${line} 49%, ${hover})`,
    'style-preview-line': muted + '85',
  }
}

const linkedTokens: Partial<Record<CustomColorKey, (keyof ThemeTokens)[]>> = {
  bg: ['ambient-bg', 'backdrop', 'artwork-scrim', 'cover-shadow'],
  panel: ['welcome-wash'], card: ['surface', 'button', 'search-results'],
  muted: ['welcome-muted'], accent: ['active', 'like', 'progress', 'range-thumb', 'notice-text', 'primary', 'primary-hover', 'play', 'full-play'],
  selected: ['selected-surface'], hover: ['pressed', 'skeleton', 'resume-start'],
  line: ['scrollbar', 'range-track', 'settings-range-track', 'settings-range-rim'],
}

export function interfacePalette(dominant: string, legacyAccent: string | null, settings?: InterfaceColors, lightness?: number): ThemeTokens {
  const palette = photoPalette(dominant, settings ? null : legacyAccent, lightness)
  if (!settings) return palette
  const manual = settings.mode === 'manual' ? settings.values : {}
  const adjusted = settings.brightness !== 100 || settings.saturation !== 100 || settings.hue !== 0
  for (const key of Object.keys(manual) as CustomColorKey[]) {
    const value = manual[key]!
    palette[key] = value
    for (const related of linkedTokens[key] ?? []) palette[related] = value
  }
  if (adjusted) {
    for (const key of Object.keys(palette) as (keyof ThemeTokens)[]) {
      palette[key] = palette[key].replace(/#[\da-f]{6}(?:[\da-f]{2})?/gi, color => {
        const channels = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255)
        const max = Math.max(...channels), min = Math.min(...channels), light = (max + min) / 2
        const { hue } = hueAndSaturation(color)
        const saturation = light > 0 && light < 1 ? (max - min) / (1 - Math.abs(2 * light - 1)) : 0
        return hsl((hue + settings.hue + 360) % 360, Math.min(100, saturation * settings.saturation),
          Math.max(0, Math.min(100, light * 100 + (settings.brightness - 100) * .55))) + color.slice(7)
      })
    }
  }
  if (adjusted || manual.accent || manual.bg) {
    for (const [surface, ink] of [['primary', 'primary-ink'], ['play', 'play-ink'], ['full-play', 'full-play-ink']] as const) {
      palette[ink] = luminance(palette[surface]) >= .179 ? '#000000' : '#ffffff'
    }
  }
  return palette
}
