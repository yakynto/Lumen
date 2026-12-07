import { create } from 'zustand'
import { defaults, type AppSettings } from '../types/settings'
import { ThemeManager } from '../themes/ThemeManager'
import { ThemeRegistry } from '../themes/ThemeRegistry'
import type { CustomTheme } from '../types/customTheme'
import type { CustomThemeUpdate } from '../types/desktop'
import { motion } from '../renderer/MotionController'

interface Preferences extends AppSettings {
  customThemes: CustomTheme[]
  save(patch: Partial<AppSettings> | 'reset'): Promise<void>
  setCollapsed(value: boolean): void
  setPanel(value: boolean): void
  setPlaybackRate(value: AppSettings['playbackRate']): void
}

let previewTheme: CustomTheme | null = null
let captionFrame = 0
let requestedCaption: string | null = null
let committed = defaults
type InstantKey = 'panel' | 'collapsed' | 'playbackRate'
const instantDraft: Partial<Pick<AppSettings, InstantKey>> = {}
const instantWrites = new Map<InstantKey, Promise<void>>()

export function previewCustomTheme(theme: CustomTheme | null) {
  previewTheme = theme
  ThemeManager.apply(document.documentElement, usePreferences.getState(), false, theme)
  const caption = theme ? ThemeRegistry.photoDefinition(theme).tokens.text : null
  if (caption === requestedCaption) return
  requestedCaption = caption
  if (captionFrame) return
  captionFrame = requestAnimationFrame(() => {
    captionFrame = 0
    void window.lumen.previewCaptionColor(requestedCaption).catch(error => console.error('Caption preview:', error))
  })
}

function applyAppearance(settings: AppSettings) {
  const root = document.documentElement
  root.lang = settings.language
  root.dataset.compact = String(settings.compact)
  motion.apply(settings.motion)
  ThemeManager.apply(root, settings, motion.allows('themes') && !previewTheme, previewTheme, motion.duration('palette'))
  root.style.setProperty('--glow-opacity', String(settings.glowIntensity / 100))
}

export function acceptPreferences(settings: AppSettings) {
  committed = settings
  applyAppearance(settings)
  usePreferences.setState({ ...settings, ...instantDraft })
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

function save(patch: Partial<AppSettings> | 'reset'): Promise<void> {
  const result = writes.then(async () => {
    const settings = await window.lumen.updateSettings(patch)
    acceptPreferences(settings)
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

export const usePreferences = create<Preferences>(() => ({
  ...defaults, save, customThemes: [],
  setCollapsed: value => instantPreference('collapsed', value),
  setPanel: value => instantPreference('panel', value),
  setPlaybackRate: value => instantPreference('playbackRate', value),
}))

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
