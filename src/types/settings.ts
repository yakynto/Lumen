import { defaultThemeId, ThemeRegistry } from '../themes/ThemeRegistry'
import { effectsDefaults, parseEffects, type EffectsSettings } from './effects'
import { defaultMotion, motionWith, type MotionSettings } from './motion'
import { metadataDefaults, metadataWith, type MetadataPreferences } from './metadata'
import { lyricsDefaults, lyricsPreferencesWith, type LyricsPreferences } from './lyrics'
import { defaultPlaybackRate, playbackRates, type PlaybackRate } from './playbackSpeed'
import { overlayDefaults, overlaySettingsWith, type OverlaySettings } from './overlaySettings'

export const defaultShortcuts = {
  search: 'Ctrl+KeyK', play: 'Space', mute: 'KeyM', next: 'KeyN', previous: 'KeyP',
  forward: 'ArrowRight', back: 'ArrowLeft',
}
export type ShortcutAction = keyof typeof defaultShortcuts
export const shortcutActions = Object.keys(defaultShortcuts) as ShortcutAction[]

export const fullscreenDefaults = {
  fullscreenScale: 100, fullscreenCover: 100, fullscreenText: 100, fullscreenControls: 100, fullscreenProgress: 100,
}
export const fullscreenScaleRange = { min: 50, max: 150 }

export const fullscreenStyles = ['blurred-artwork', 'ambient-glow'] as const
export type FullscreenStyle = typeof fullscreenStyles[number]
export const fullscreenGlowDefaults = {
  fullscreenGlowIntensity: 55, fullscreenGlowSize: 100, fullscreenGlowBlur: 100,
}
export const fullscreenGlowRanges = {
  fullscreenGlowIntensity: { min: 0, max: 100 },
  fullscreenGlowSize: { min: 50, max: 200 },
  fullscreenGlowBlur: { min: 50, max: 200 },
}
export type FullscreenAppearance = typeof fullscreenDefaults & typeof fullscreenGlowDefaults & {
  fullscreenStyle: FullscreenStyle
  fullscreenBackgroundSource: 'artwork' | 'theme'
}

export const favoritesSorts = ['recent', 'oldest', 'title', 'artist', 'duration'] as const
export type FavoritesSort = typeof favoritesSorts[number]

export interface AppSettings extends FullscreenAppearance {
  metadata: MetadataPreferences
  lyrics: LyricsPreferences
  language: 'ru' | 'en'
  login: boolean
  minimizeToTray: boolean
  close: 'quit' | 'tray'
  restoreTrack: boolean
  restoreQueue: boolean
  playbackRate: PlaybackRate
  preservePitch: boolean
  autoplay: false
  theme: string
  accent: string
  background: string
  scale: number
  compact: boolean
  favoritesView: 'list' | 'grid'
  localView: 'list' | 'grid'
  favoritesSort: FavoritesSort
  collapsed: boolean
  panel: boolean
  glow: boolean
  glowIntensity: number
  animations: boolean
  effects: EffectsSettings
  motion: MotionSettings
  autoScan: boolean
  disabledProviders: string[]
  hotkeys: boolean
  shortcuts: Record<ShortcutAction, string>
  overlay: OverlaySettings
}

export type SettingsPatch = Partial<Omit<AppSettings, 'overlay' | 'lyrics' | 'metadata'>> & { metadata?: Partial<MetadataPreferences>; overlay?: Partial<OverlaySettings>; lyrics?: Partial<LyricsPreferences> }

export const defaults: AppSettings = {
  metadata: metadataDefaults,
  lyrics: lyricsDefaults,
  ...fullscreenDefaults,
  ...fullscreenGlowDefaults,
  fullscreenStyle: 'blurred-artwork',
  fullscreenBackgroundSource: 'artwork',
  language: 'ru', login: false, minimizeToTray: false, close: 'quit',
  restoreTrack: true, restoreQueue: true, autoplay: false,
  playbackRate: defaultPlaybackRate, preservePitch: true,
  theme: defaultThemeId, accent: ThemeRegistry.get(defaultThemeId).tokens.accent,
  background: ThemeRegistry.get(defaultThemeId).tokens.bg, scale: 100, compact: false, favoritesView: 'list', localView: 'list', collapsed: false,
  favoritesSort: 'recent',
  panel: true, glow: true, glowIntensity: 42, animations: true, autoScan: false,
  effects: effectsDefaults,
  motion: defaultMotion,
  disabledProviders: [], hotkeys: true, shortcuts: defaultShortcuts, overlay: overlayDefaults,
}

const keys = /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Key[A-Z]|Digit[0-9]|Arrow(?:Up|Down|Left|Right)|Space|F(?:[2-8]|10))$/
const reserved = new Set(['Alt+F4', 'Ctrl+KeyW', 'Ctrl+KeyQ', 'Ctrl+KeyR', 'Ctrl+Shift+KeyR', 'Alt+ArrowUp', 'Alt+ArrowDown'])
export function shortcutOf(event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>) {
  if (event.metaKey) return ''
  const value = (event.ctrlKey ? 'Ctrl+' : '') + (event.altKey ? 'Alt+' : '') + (event.shiftKey ? 'Shift+' : '') + event.code
  return keys.test(value) && !reserved.has(value) ? value : ''
}

export function showShortcut(value: string, empty: string) {
  return value ? value.replace(/Key|Digit/g, '').replace('ArrowLeft', '←').replace('ArrowRight', '→')
    .replace('ArrowUp', '↑').replace('ArrowDown', '↓') : empty
}

export function settingsWith(base: AppSettings, value: unknown): AppSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid settings')
  const patch = value as Record<string, unknown>
  const result = { ...base }
  for (const [key, input] of Object.entries(patch)) {
    switch (key) {
      case 'autoplay':
        // Older profiles and backups may still contain this setting.
        if (typeof input !== 'boolean') throw new Error('Invalid setting')
        result.autoplay = false
        break
      case 'login': case 'minimizeToTray': case 'restoreTrack': case 'restoreQueue': case 'preservePitch':
      case 'compact': case 'collapsed': case 'panel': case 'glow': case 'animations': case 'autoScan': case 'hotkeys':
        if (typeof input !== 'boolean') throw new Error('Invalid setting')
        result[key] = input
        break
      case 'playbackRate': {
        const rate = playbackRates.find(rate => rate === input)
        if (rate === undefined) throw new Error('Invalid playback rate')
        result.playbackRate = rate
        break
      }
      case 'effects':
        result.effects = parseEffects(input)
        break
      case 'motion':
        result.motion = motionWith(base.motion, input)
        break
      case 'metadata':
        result.metadata = metadataWith(base.metadata, input)
        break
      case 'lyrics':
        result.lyrics = lyricsPreferencesWith(base.lyrics, input)
        break
      case 'overlay':
        result.overlay = overlaySettingsWith(base.overlay, input)
        break
      case 'language':
        if (input !== 'ru' && input !== 'en') throw new Error('Invalid language')
        result.language = input
        break
      case 'localView':
      case 'favoritesView':
        if (input !== 'list' && input !== 'grid') throw new Error('Invalid track view')
        result[key] = input
        break
      case 'favoritesSort': {
        const sort = favoritesSorts.find(sort => sort === input)
        if (!sort) throw new Error('Invalid favorites sort')
        result.favoritesSort = sort
        break
      }
      case 'close':
        if (input !== 'quit' && input !== 'tray') throw new Error('Invalid close behavior')
        result.close = input
        break
      case 'accent': case 'background':
        if (typeof input !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(input)) throw new Error('Invalid color')
        result[key] = input.toLowerCase()
        break
      case 'theme':
        result.theme = ThemeRegistry.get(input).id
        break
      case 'scale': case 'glowIntensity': {
        const min = key === 'scale' ? 80 : 0
        const max = key === 'scale' ? 125 : 100
        if (typeof input !== 'number' || !Number.isInteger(input) || input < min || input > max) throw new Error('Invalid value')
        result[key] = input
        break
      }
      case 'fullscreenScale': case 'fullscreenCover': case 'fullscreenText': case 'fullscreenControls': case 'fullscreenProgress':
        if (typeof input !== 'number' || !Number.isInteger(input) ||
            input < fullscreenScaleRange.min || input > fullscreenScaleRange.max) throw new Error('Invalid fullscreen size')
        result[key] = input
        break
      case 'fullscreenStyle':
        if (typeof input !== 'string' || !fullscreenStyles.some(style => style === input)) throw new Error('Invalid fullscreen style')
        result.fullscreenStyle = input as FullscreenStyle
        break
      case 'fullscreenBackgroundSource':
        if (input !== 'artwork' && input !== 'theme') throw new Error('Invalid fullscreen background source')
        result.fullscreenBackgroundSource = input
        break
      case 'fullscreenGlowIntensity': case 'fullscreenGlowSize': case 'fullscreenGlowBlur': {
        const { min, max } = fullscreenGlowRanges[key]
        if (typeof input !== 'number' || !Number.isInteger(input) || input < min || input > max) throw new Error('Invalid fullscreen glow')
        result[key] = input
        break
      }
      case 'disabledProviders':
        if (!Array.isArray(input) || input.length > 32 || !input.every(id => typeof id === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(id))) {
          throw new Error('Invalid providers')
        }
        result.disabledProviders = [...new Set<string>(input)]
        break
      case 'shortcuts': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid shortcuts')
        const shortcuts = { ...base.shortcuts }
        for (const [action, binding] of Object.entries(input)) {
          if (!shortcutActions.includes(action as ShortcutAction) || typeof binding !== 'string' ||
              (binding !== '' && (!keys.test(binding) || reserved.has(binding)))) throw new Error('Invalid shortcut')
          shortcuts[action as ShortcutAction] = binding
        }
        const used = Object.values(shortcuts).filter(Boolean)
        if (new Set(used).size !== used.length) throw new Error('Shortcut already assigned')
        result.shortcuts = shortcuts
        break
      }
      default: throw new Error('Unknown setting')
    }
  }
  if (!Object.hasOwn(patch, 'motion') && Object.hasOwn(patch, 'animations')) {
    result.motion = { ...base.motion, mode: result.animations ? (base.motion.mode === 'off' ? 'standard' : base.motion.mode) : 'off' }
  }
  if (result.theme !== base.theme && !Object.hasOwn(patch, 'effects') && Object.hasOwn(result.effects.links, result.theme)) {
    result.effects = { ...result.effects, mix: result.effects.links[result.theme]! }
  }
  result.animations = result.motion.mode !== 'off'
  return result
}
