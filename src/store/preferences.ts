import { create } from 'zustand'
import { defaults, type AppSettings } from '../types/settings'

interface Preferences extends AppSettings {
  save(patch: Partial<AppSettings> | 'reset'): Promise<void>
  setCollapsed(value: boolean): void
  setPanel(value: boolean): void
}

function applyAppearance(settings: AppSettings) {
  const root = document.documentElement
  root.lang = settings.language
  root.dataset.compact = String(settings.compact)
  root.dataset.animations = String(settings.animations)
  root.style.setProperty('--bg', settings.background)
  root.style.setProperty('--accent', settings.accent)
  root.style.setProperty('--active', settings.accent === defaults.accent
    ? '#C4B5FD' : 'color-mix(in srgb, var(--accent) 72%, white)')
  root.style.setProperty('--glow-opacity', String(settings.glowIntensity / 100))
}

export function acceptPreferences(settings: AppSettings) {
  applyAppearance(settings)
  usePreferences.setState(settings)
}

let writes: Promise<void> = Promise.resolve()
function save(patch: Partial<AppSettings> | 'reset'): Promise<void> {
  const result = writes.then(async () => acceptPreferences(await window.lumen.updateSettings(patch)))
  writes = result.catch(() => {})
  return result
}

function panelPreference(patch: Partial<AppSettings>) {
  void save(patch).catch(error => console.error('Panel preference:', error))
}

export const usePreferences = create<Preferences>(() => ({
  ...defaults, save,
  setCollapsed: value => panelPreference({ collapsed: value }),
  setPanel: value => panelPreference({ panel: value }),
}))

export async function loadPreferences() {
  try {
    const settings = await window.lumen.settings()
    if (settings) { acceptPreferences(settings); return }
    const previous = JSON.parse(localStorage.getItem('lumen-interface') ?? 'null')?.state
    const patch: Partial<AppSettings> = {}
    for (const key of ['collapsed', 'panel', 'glow'] as const) {
      if (typeof previous?.[key] === 'boolean') patch[key] = previous[key]
    }
    await save(patch)
  } catch (error) { console.error('Lumen preferences:', error) }
}

export const providerEnabled = (id: string) => !usePreferences.getState().disabledProviders.includes(id)
