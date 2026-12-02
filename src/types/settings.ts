export const defaultShortcuts = {
  search: 'Ctrl+KeyK', play: 'Space', mute: 'KeyM', next: 'KeyN', previous: 'KeyP',
  forward: 'ArrowRight', back: 'ArrowLeft',
}
export type ShortcutAction = keyof typeof defaultShortcuts
export const shortcutActions = Object.keys(defaultShortcuts) as ShortcutAction[]

export interface AppSettings {
  language: 'ru' | 'en'
  login: boolean
  minimizeToTray: boolean
  close: 'quit' | 'tray'
  restoreTrack: boolean
  restoreQueue: boolean
  autoplay: boolean
  accent: string
  background: string
  scale: number
  compact: boolean
  collapsed: boolean
  panel: boolean
  glow: boolean
  glowIntensity: number
  animations: boolean
  autoScan: boolean
  disabledProviders: string[]
  hotkeys: boolean
  shortcuts: Record<ShortcutAction, string>
}

export const defaults: AppSettings = {
  language: 'ru', login: false, minimizeToTray: false, close: 'quit',
  restoreTrack: true, restoreQueue: true, autoplay: false,
  accent: '#a78bfa', background: '#06050a', scale: 100, compact: false, collapsed: false,
  panel: true, glow: true, glowIntensity: 42, animations: true, autoScan: false,
  disabledProviders: [], hotkeys: true, shortcuts: defaultShortcuts,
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
      case 'login': case 'minimizeToTray': case 'restoreTrack': case 'restoreQueue': case 'autoplay':
      case 'compact': case 'collapsed': case 'panel': case 'glow': case 'animations': case 'autoScan': case 'hotkeys':
        if (typeof input !== 'boolean') throw new Error('Invalid setting')
        result[key] = input
        break
      case 'language':
        if (input !== 'ru' && input !== 'en') throw new Error('Invalid language')
        result.language = input
        break
      case 'close':
        if (input !== 'quit' && input !== 'tray') throw new Error('Invalid close behavior')
        result.close = input
        break
      case 'accent': case 'background':
        if (typeof input !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(input)) throw new Error('Invalid color')
        result[key] = input.toLowerCase()
        break
      case 'scale': case 'glowIntensity': {
        const min = key === 'scale' ? 80 : 0
        const max = key === 'scale' ? 125 : 100
        if (typeof input !== 'number' || !Number.isInteger(input) || input < min || input > max) throw new Error('Invalid value')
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
  return result
}
