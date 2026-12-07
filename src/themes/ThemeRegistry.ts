import type { ThemeDefinition } from './ThemeDefinition'
import { palettePhotoSource, type CustomTheme } from '../types/customTheme'
import { interfacePalette, luminance } from './photoPalette'

export const defaultThemeId = 'lumen-default'
const definitions = import.meta.glob<ThemeDefinition>('./definitions/*.ts', { eager: true, import: 'default' })
const byId = new Map<string, ThemeDefinition>()
for (const theme of Object.values(definitions)) {
  if (!/^[a-z][a-z0-9-]*$/.test(theme.id) || byId.has(theme.id)) throw new Error('Invalid or duplicate theme ID: ' + theme.id)
  byId.set(theme.id, theme)
}
const defaultTheme = byId.get(defaultThemeId)
if (!defaultTheme) throw new Error('Missing Lumen Default theme')
const customThemes = new Map<string, CustomTheme>()
const palettes = new Map<string, ThemeDefinition['tokens']>()

function photoDefinition(theme: CustomTheme): ThemeDefinition {
  const { dominant, lightness } = palettePhotoSource(theme)
  const key = JSON.stringify([dominant, lightness, theme.accent, theme.colors])
  let tokens = theme.palette ?? palettes.get(key)
  if (!tokens) {
    tokens = interfacePalette(dominant, theme.accent, theme.colors, lightness)
    if (palettes.size >= 64) palettes.delete(palettes.keys().next().value!)
    palettes.set(key, tokens)
  }
  return { id: theme.id, name: theme.name, scheme: luminance(tokens.bg) >= .5 ? 'light' : 'dark', tokens }
}

export const ThemeRegistry = {
  list: [...byId.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.name.localeCompare(b.name)),
  replaceCustom(themes: readonly CustomTheme[]) {
    customThemes.clear()
    for (const theme of themes) customThemes.set(theme.id, theme)
  },
  custom(id: string) { return customThemes.get(id) },
  photoDefinition,
  get(id: unknown): ThemeDefinition {
    const custom = typeof id === 'string' ? customThemes.get(id) : undefined
    return custom ? photoDefinition(custom) : typeof id === 'string' ? byId.get(id) ?? defaultTheme : defaultTheme
  },
}
