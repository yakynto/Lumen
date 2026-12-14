import { create } from 'zustand'
import { defaults, type AppSettings, type SettingsPatch } from '../types/settings'
import type { OverlaySettings } from '../types/overlaySettings'
import { ThemeRegistry } from '../themes/ThemeRegistry'
import type { CustomTheme } from '../types/customTheme'
import type { CustomThemeUpdate } from '../types/desktop'
import { motion } from '../renderer/MotionController'
import { themeTransition } from '../renderer/ThemeTransition'

interface Preferences extends AppSettings {
  customThemes: CustomTheme[]
  save(patch: SettingsPatch | 'reset' | 'reset-overlay'): Promise<void>
  setCollapsed(value: boolean): void
  setPanel(value: boolean): void
  setPlaybackRate(value: AppSettings['playbackRate']): void
}

let previewTheme: CustomTheme | null = null
let pendingTheme: { theme: string } | undefined
let committed = defaults
let liveOverlay: OverlaySettings | undefined
type InstantKey = 'effects' | 'panel' | 'collapsed' | 'playbackRate'
const instantDraft: Partial<Pick<AppSettings, InstantKey>> = {}
const instantWrites = new Map<InstantKey, Promise<void>>()

export function previewCustomTheme(theme: CustomTheme | null) {
  if (!theme && !previewTheme) return
  previewTheme = theme
  themeTransition.apply(document.documentElement, usePreferences.getState(), { duration: 0, easing: 'linear' }, theme)
}

function applyTheme(settings: AppSettings) {
  const timing = motion.themeTiming()
  themeTransition.apply(document.documentElement, settings, previewTheme ? { ...timing, duration: 0 } : timing, previewTheme)
}

function applyAppearance(settings: AppSettings) {
  const root = document.documentElement
  root.lang = settings.language
  root.dataset.compact = String(settings.compact)
  motion.apply(settings.motion)
  applyTheme(settings)
  root.style.setProperty('--glow-opacity', String(settings.glowIntensity / 100))
}

export function acceptPreferences(settings: AppSettings) {
  committed = liveOverlay ? { ...settings, overlay: liveOverlay } : settings
  const visible = { ...committed, ...pendingTheme }
  applyAppearance(visible)
  usePreferences.setState({ ...visible, ...instantDraft })
}

let writes: Promise<void> = Promise.resolve()
export function changeCustomThemes(operation: () => Promise<CustomThemeUpdate>): Promise<void> {
  const result = writes.then(async () => {
    const { themes, settings } = await operation()
    ThemeRegistry.replaceCustom(themes)
    acceptPreferences(settings)
    usePreferences.setState({ customThemes: themes })
  })
  writes = result.catch(() => {})
  return result
}

function save(patch: SettingsPatch | 'reset' | 'reset-overlay'): Promise<void> {
  if (typeof patch === 'string' || patch.theme) flushEffects()
  const request = typeof patch === 'object' && patch.theme ? { theme: patch.theme } : undefined
  if (request) {
    pendingTheme = request
    applyTheme({ ...usePreferences.getState(), ...request })
    usePreferences.setState(request)
  }
  const result = writes.then(async () => {
    try {
      const settings = await window.lumen.updateSettings(patch)
      if (pendingTheme === request) pendingTheme = undefined
      acceptPreferences(settings)
    } catch (error) {
      if (request && pendingTheme === request) {
        pendingTheme = undefined
        acceptPreferences(committed)
      }
      throw error
    }
  })
  writes = result.catch(() => {})
  return result
}

function instantPreference<K extends InstantKey>(key: K, value: AppSettings[K]) {
  if (usePreferences.getState()[key] === value) return
  instantDraft[key] = value
  usePreferences.setState({ [key]: value })
  const write = save({ [key]: value })
  instantWrites.set(key, write)
  void write.catch(error => console.error('Could not save setting', key, error)).finally(() => {
    if (instantWrites.get(key) !== write) return
    instantWrites.delete(key)
    delete instantDraft[key]
    usePreferences.setState({ [key]: committed[key] })
  })
}

let effectsTimer: ReturnType<typeof setTimeout> | undefined
export function flushEffects() {
  clearTimeout(effectsTimer)
  const effects = instantDraft.effects
  if (!effects || instantWrites.has('effects')) return
  const write = save({ effects })
  instantWrites.set('effects', write)
  void write.catch(() => window.dispatchEvent(new Event('lumen-effects-error'))).finally(() => {
    instantWrites.delete('effects')
    if (instantDraft.effects !== effects) { flushEffects(); return }
    delete instantDraft.effects
    usePreferences.setState({ effects: committed.effects })
  })
}

export function changeEffects(effects: AppSettings['effects'], continuous = false) {
  instantDraft.effects = effects
  usePreferences.setState({ effects })
  clearTimeout(effectsTimer)
  if (continuous) effectsTimer = setTimeout(flushEffects, 160)
  else flushEffects()
}
window.addEventListener('pagehide', flushEffects)

export const usePreferences = create<Preferences>(() => ({
  ...defaults, save, customThemes: [],
  setCollapsed: value => instantPreference('collapsed', value),
  setPanel: value => instantPreference('panel', value),
  setPlaybackRate: value => instantPreference('playbackRate', value),
}))

window.lumen.overlay.onPreferences(overlay => {
  liveOverlay = overlay
  committed = { ...committed, overlay }
  usePreferences.setState({ overlay })
})

export async function loadPreferences() {
  try {
    const [settings, customThemes] = await Promise.all([window.lumen.settings(), window.lumen.customThemes()])
    ThemeRegistry.replaceCustom(customThemes)
    usePreferences.setState({ customThemes })
    if (settings) { acceptPreferences(settings); return }
    const previous = JSON.parse(localStorage.getItem('lumen-interface') ?? 'null')?.state
    const patch: Partial<AppSettings> = {}
    for (const key of ['collapsed', 'panel', 'glow'] as const) {
      if (typeof previous?.[key] === 'boolean') patch[key] = previous[key]
    }
    await save(patch)
  } catch (error) { console.error('Lumen preferences:', error); acceptPreferences(defaults) }
}

export const providerEnabled = (id: string) => !usePreferences.getState().disabledProviders.includes(id)
