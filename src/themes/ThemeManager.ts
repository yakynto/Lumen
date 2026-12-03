import type { ThemeTokens } from './ThemeDefinition'
import { defaultThemeId, ThemeRegistry } from './ThemeRegistry'

interface ThemePreference {
  theme: string
  accent: string
  background: string
}

function resolve(preference: ThemePreference) {
  const definition = ThemeRegistry.get(preference.theme)
  const tokens: ThemeTokens = { ...definition.tokens }
  if (definition.id === defaultThemeId) {
    const accent = /^#[0-9a-f]{6}$/i.test(preference.accent) ? preference.accent.toLowerCase() : tokens.accent
    const background = /^#[0-9a-f]{6}$/i.test(preference.background) ? preference.background.toLowerCase() : tokens.bg
    if (accent !== tokens.accent) {
      tokens.accent = tokens.progress = tokens['full-play'] = accent
      tokens.active = 'color-mix(in srgb, var(--accent) 72%, white)'
      tokens.like = tokens.primary = tokens.play = tokens['notice-text'] = tokens.active
    }
    tokens.bg = tokens['full-play-ink'] = background
  }
  return { definition, tokens }
}

function variables(tokens: ThemeTokens): [string, string][] {
  return Object.entries(tokens).map(([name, value]) => ['--' + name, value])
}

let transition: ReturnType<typeof setTimeout> | undefined
export const ThemeManager = {
  resolve,
  variables,
  startupCss(preference: ThemePreference) {
    const { definition, tokens } = resolve(preference)
    return ':root{color-scheme:' + definition.scheme + ';' +
      variables(tokens).map(([key, value]) => key + ':' + value).join(';') + '}'
  },
  apply(root: HTMLElement, preference: ThemePreference, animate: boolean) {
    const { definition, tokens } = resolve(preference)
    if (root.dataset.theme && root.dataset.theme !== definition.id && animate) {
      clearTimeout(transition)
      root.dataset.themeChanging = ''
      transition = setTimeout(() => { delete root.dataset.themeChanging }, 200)
    }
    for (const [name, value] of variables(tokens)) {
      if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value)
    }
    root.style.colorScheme = definition.scheme
    root.dataset.theme = definition.id
  },
}
