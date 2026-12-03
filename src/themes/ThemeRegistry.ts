import type { ThemeDefinition } from './ThemeDefinition'

export const defaultThemeId = 'lumen-default'
const definitions = import.meta.glob<ThemeDefinition>('./definitions/*.ts', { eager: true, import: 'default' })
const byId = new Map<string, ThemeDefinition>()
for (const theme of Object.values(definitions)) {
  if (!/^[a-z][a-z0-9-]*$/.test(theme.id) || byId.has(theme.id)) throw new Error('Invalid or duplicate theme ID: ' + theme.id)
  byId.set(theme.id, theme)
}
const defaultTheme = byId.get(defaultThemeId)
if (!defaultTheme) throw new Error('Missing Lumen Default theme')

export const ThemeRegistry = {
  list: [...byId.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.name.localeCompare(b.name)),
  get(id: unknown): ThemeDefinition {
    return typeof id === 'string' ? byId.get(id) ?? defaultTheme : defaultTheme
  },
}
