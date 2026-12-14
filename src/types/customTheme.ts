import { themeImageHash, parseVideo, type ThemeVideo } from './themeMedia'
import type { ThemeTokens } from '../themes/ThemeDefinition'

export const themeImageLimit = 20 * 1024 * 1024
export const themePhotoLimit = 1920
export const themeSampleSide = 64
export const normalizedThemeImageLimit = 3 * 1024 * 1024
export { themeImageHash }
export const customThemeId = /^custom-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
export const themeColor = /^#[a-f0-9]{6}$/i

export const themePhotoRanges = {
  blur: [0, 100, 8], darken: [0, 100, 20], transparency: [0, 100, 15],
  panels: [0, 100, 25], saturation: [0, 200, 100], scale: [100, 200, 100],
  x: [0, 100, 50], y: [0, 100, 50],
  brightness: [0, 200, 100],
} as const
export type ThemePhotoControl = keyof typeof themePhotoRanges
export const photoControls = Object.keys(themePhotoRanges) as ThemePhotoControl[]
export const themePhotoFills = ['cover', 'contain', 'stretch'] as const
export const themePhotoEffects = ['flipX', 'flipY', 'invert'] as const
export type ThemePhoto = Record<ThemePhotoControl, number> & Record<typeof themePhotoEffects[number], boolean> &
  { enabled: boolean; fill: typeof themePhotoFills[number] }
export const defaultThemePhoto: ThemePhoto = {
  ...Object.fromEntries(photoControls.map(key => [key, themePhotoRanges[key][2]])) as Record<ThemePhotoControl, number>,
  enabled: true, flipX: false, flipY: false, invert: false, fill: 'cover',
}

export interface PhotoColorSample { dominant: string; lightness: number }
export interface ThemeImage extends PhotoColorSample { hash: string; inverted: PhotoColorSample }
export const customColorKeys = ['bg', 'panel', 'titlebar', 'player', 'card', 'input', 'menu', 'dialog',
  'text', 'muted', 'icon', 'accent', 'selected', 'hover', 'line'] as const
export type CustomColorKey = typeof customColorKeys[number]
export const interfaceColorRanges = { brightness: [50, 150], saturation: [0, 200], hue: [-180, 180] } as const
export type InterfaceColorControl = keyof typeof interfaceColorRanges
export interface InterfaceColors extends Record<InterfaceColorControl, number> {
  mode: 'automatic' | 'manual'
  values: Partial<Record<CustomColorKey, string>>
}
export const defaultInterfaceColors: InterfaceColors = {
  mode: 'automatic', values: {}, brightness: 100, saturation: 100, hue: 0,
}

export interface CustomThemeDraft { video?: ThemeVideo; solid?: boolean; name: string; imageHash: string; accent: string | null; photo: ThemePhoto; colors?: InterfaceColors }
export interface CustomTheme extends CustomThemeDraft {
  id: string; dominant: string; lightness?: number; inverted?: PhotoColorSample; palette?: ThemeTokens
}

export function palettePhotoSource(theme: CustomTheme) {
  const automatic = theme.colors ? theme.colors.mode === 'automatic' : !theme.accent
  return automatic && theme.photo.invert && theme.inverted ? theme.inverted : theme
}

export function themeImageUrl(hash: string, thumbnail = false): string {
  return 'lumen://app/theme-image/' + hash + (thumbnail ? '-thumb' : '') + '.jpg'
}

export function parseThemeDraft(raw: unknown): CustomThemeDraft {
  const value = raw as Partial<CustomThemeDraft> | null
  if (!value || typeof value.name !== 'string' || value.name.length > 80 || !value.name.trim() ||
      typeof value.imageHash !== 'string' || !themeImageHash.test(value.imageHash) ||
      (value.accent !== null && (typeof value.accent !== 'string' || !themeColor.test(value.accent))) ||
      typeof value.photo?.enabled !== 'boolean') throw new Error('Invalid custom theme')
  const photo = { ...defaultThemePhoto, enabled: value.photo.enabled }
  for (const key of photoControls) {
    const [min, max] = themePhotoRanges[key]
    const amount = value.photo[key]
    if (key === 'brightness' && amount === undefined) continue
    if (!Number.isInteger(amount) || amount < min || amount > max) throw new Error('Invalid photo settings')
    photo[key] = amount
  }
  for (const key of themePhotoEffects) {
    const enabled = value.photo[key]
    if (enabled === undefined) continue
    if (typeof enabled !== 'boolean') throw new Error('Invalid photo effect')
    photo[key] = enabled
  }
  if (value.photo.fill !== undefined) {
    if (!themePhotoFills.includes(value.photo.fill)) throw new Error('Invalid photo fill')
    photo.fill = value.photo.fill
  }
  if (value.solid !== undefined && typeof value.solid !== 'boolean') throw new Error('Invalid background')
  if (value.solid && value.video) throw new Error('Ambiguous background')
  const media = value.video !== undefined ? { video: parseVideo(value.video) } : value.solid ? { solid: true } : {}
  const colors = value.colors
  if (colors === undefined) return { ...media, name: value.name.trim(), imageHash: value.imageHash, accent: value.accent?.toLowerCase() ?? null, photo }
  if (!colors || (colors.mode !== 'automatic' && colors.mode !== 'manual') ||
      !colors.values || typeof colors.values !== 'object' || Array.isArray(colors.values)) throw new Error('Invalid interface colors')
  const values: InterfaceColors['values'] = {}
  for (const [key, color] of Object.entries(colors.values)) {
    const token = customColorKeys.find(token => token === key)
    if (!token || typeof color !== 'string' || !themeColor.test(color)) throw new Error('Invalid interface color')
    values[token] = color.toLowerCase()
  }
  for (const key of Object.keys(interfaceColorRanges) as InterfaceColorControl[]) {
    const [min, max] = interfaceColorRanges[key]
    if (!Number.isInteger(colors[key]) || colors[key] < min || colors[key] > max) throw new Error('Invalid palette adjustment')
  }
  const { mode, brightness, saturation, hue } = colors
  return { ...media, name: value.name.trim(), imageHash: value.imageHash, accent: null, photo, colors: { mode, values, brightness, saturation, hue } }
}

