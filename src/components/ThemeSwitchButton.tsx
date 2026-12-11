import { useId } from 'react'
import { t } from '../renderer/language'
import { usePreferences } from '../store/preferences'
import { ThemeRegistry } from '../themes/ThemeRegistry'
import type { CustomTheme } from '../types/customTheme'

function nextTheme(current: string, customThemes: readonly CustomTheme[]) {
  const themes = [...ThemeRegistry.list, ...customThemes]
  return themes[(themes.findIndex(theme => theme.id === current) + 1) % themes.length]!
}

export function ThemeSwitchButton() {
  const theme = usePreferences(state => state.theme)
  const customThemes = usePreferences(state => state.customThemes)
  const gradientId = useId()
  const switchThemeLabel = t('Переключить тему на {theme}', { theme: nextTheme(theme, customThemes).name })
  return <button type="button" className="brand-theme" title={switchThemeLabel} aria-label={switchThemeLabel}
    onClick={() => {
      const current = usePreferences.getState()
      void current.save({ theme: nextTheme(current.theme, current.customThemes).id })
        .catch(error => console.error('Theme preference:', error))
    }}>
    <svg className="mark" aria-hidden="true" viewBox="0 0 128 108" fill="none">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="var(--accent)"/>
          <stop offset="1" stopColor="var(--accent)" stopOpacity={0.78}/>
        </linearGradient>
      </defs>
      <g fill={'url(#' + gradientId + ')'}>
        <rect x="0" y="39" width="20" height="30" rx="10"/>
        <rect x="28" y="0" width="20" height="108" rx="10"/>
        <rect x="56" y="29" width="20" height="50" rx="10"/>
        <rect x="84" y="14" width="20" height="94" rx="10"/>
        <rect x="108" y="39" width="20" height="30" rx="10"/>
      </g>
    </svg>
  </button>
}
