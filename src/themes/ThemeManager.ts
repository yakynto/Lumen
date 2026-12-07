import type { ThemeTokens } from './ThemeDefinition'
import { defaultThemeId, ThemeRegistry } from './ThemeRegistry'
import { themeImageUrl, type CustomTheme } from '../types/customTheme'

interface ThemePreference {
  theme: string
  accent: string
  background: string
}

function resolve(preference: ThemePreference, preview?: CustomTheme | null) {
  const custom = preview ?? ThemeRegistry.custom(preference.theme)
  const definition = custom ? ThemeRegistry.photoDefinition(custom) : ThemeRegistry.get(preference.theme)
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
  return { definition, tokens, custom }
}

function variables(tokens: ThemeTokens): [string, string][] {
  return Object.entries(tokens).map(([name, value]) => ['--' + name, value])
}

function photoVariables(custom: CustomTheme | undefined, light: boolean): [string, string][] {
  const photo = custom?.photo
  const x = photo?.x ?? 50, y = photo?.y ?? 50
  return [
    ['--theme-photo-image', photo?.enabled && custom ? `url("${themeImageUrl(custom.imageHash)}")` : 'none'],
    ['--theme-photo-blur', (photo?.blur ?? 0) + 'px'],
    ['--theme-photo-darken', String((photo?.darken ?? 0) / 100)],
    ['--theme-photo-scrim', light ? '255 255 255' : '0 0 0'],
    ['--theme-photo-opacity', String((100 - (photo?.transparency ?? 100)) / 100)],
    ['--theme-panel-transparency', (photo?.panels ?? 0) + '%'],
    ['--theme-photo-saturation', String((photo?.saturation ?? 100) / 100)],
    ['--theme-photo-brightness', String((photo?.brightness ?? 100) / 100)],
    ['--theme-photo-invert', photo?.invert ? '1' : '0'],
    ['--theme-photo-flip-x', photo?.flipX ? '-1' : '1'],
    ['--theme-photo-flip-y', photo?.flipY ? '-1' : '1'],
    ['--theme-photo-size', photo?.fill === 'stretch' ? '100% 100%' : photo?.fill ?? 'cover'],
    ['--theme-photo-scale', String((photo?.scale ?? 100) / 100)],
    ['--theme-photo-position', `${x}% ${y}%`],
    ['--theme-photo-source-position', `${photo?.flipX ? 100 - x : x}% ${photo?.flipY ? 100 - y : y}%`],
  ]
}

let transition: ReturnType<typeof setTimeout> | undefined

function fadeWallpaper(root: HTMLElement, nextPhoto: boolean) {
  const wallpaper = root.querySelector<HTMLElement>('#lumen-wallpaper')
  if (!wallpaper) return
  root.querySelector('.theme-wallpaper-out')?.remove()
  wallpaper.removeAttribute('data-motion-wallpaper-in')
  if (root.hasAttribute('data-theme-photo')) {
    const previous = wallpaper.cloneNode(true) as HTMLElement
    previous.removeAttribute('id')
    previous.classList.add('theme-wallpaper-out')
    for (const [name, value] of photoVariables(undefined, false)) {
      previous.style.setProperty(name, root.style.getPropertyValue(name) || value)
    }
    wallpaper.after(previous)
  } else if (nextPhoto) {
    wallpaper.setAttribute('data-motion-wallpaper-in', '')
  }
}

function finishThemeChange(root: HTMLElement) {
  delete root.dataset.themeChanging
  root.querySelector('.theme-wallpaper-out')?.remove()
  root.querySelector('#lumen-wallpaper')?.removeAttribute('data-motion-wallpaper-in')
}

export const ThemeManager = {
  resolve,
  variables,
  startupCss(preference: ThemePreference) {
    const { definition, tokens } = resolve(preference)
    return ':root{color-scheme:' + definition.scheme + ';' +
      variables(tokens).map(([key, value]) => key + ':' + value).join(';') + '}'
  },
  apply(root: HTMLElement, preference: ThemePreference, animate: boolean, preview?: CustomTheme | null, duration = 180) {
    const { definition, tokens, custom } = resolve(preference, preview)
    const hasPhoto = Boolean(custom?.photo.enabled && custom.photo.transparency < 100)
    if (root.dataset.theme && root.dataset.theme !== definition.id && animate) {
      clearTimeout(transition)
      root.dataset.themeChanging = ''
      fadeWallpaper(root, hasPhoto)
      transition = setTimeout(() => finishThemeChange(root), duration + 30)
    } else if (!animate && root.hasAttribute('data-theme-changing')) {
      clearTimeout(transition)
      finishThemeChange(root)
    }
    for (const [name, value] of [...variables(tokens), ...photoVariables(custom, definition.scheme === 'light')]) {
      if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value)
    }
    root.style.colorScheme = definition.scheme
    root.dataset.theme = definition.id
    root.toggleAttribute('data-custom-theme', Boolean(custom))
    root.toggleAttribute('data-theme-photo', hasPhoto)
  },
}
