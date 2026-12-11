export const overlayModes = ['compact', 'standard', 'expanded'] as const
export const overlayPositions = ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center'] as const
const shortcutPattern = /^(?:Ctrl(?:\+Alt)?(?:\+Shift)?|Alt(?:\+Shift)?)\+(?:Key[A-Z]|Digit[0-9]|Arrow(?:Left|Right|Up|Down)|Space|F[2-8]|F10)$/
const reserved = new Set(['Ctrl+KeyW', 'Ctrl+KeyQ', 'Ctrl+KeyR', 'Ctrl+Shift+KeyR', 'Alt+ArrowUp', 'Alt+ArrowDown'])

export type OverlayMode = typeof overlayModes[number]
export type OverlayPosition = typeof overlayPositions[number]
export interface OverlayLocation { monitor: number; x: number; y: number }
export interface OverlaySettings {
  enabled: boolean
  shortcut: string
  mode: OverlayMode
  scale: number
  opacity: number
  blur: number
  position: OverlayPosition
  monitor: number | null
  remember: boolean
  location: OverlayLocation | null
  pinned: boolean
  passthrough: boolean
  autoHide: number
  nowPlaying: boolean
  notificationSeconds: number
}

export const overlayDefaults: OverlaySettings = {
  enabled: true, shortcut: 'Ctrl+Shift+KeyL', mode: 'standard', scale: 100, opacity: 95, blur: 45,
  position: 'top-right', monitor: null, remember: true, location: null, pinned: true,
  passthrough: false, autoHide: 0, nowPlaying: false, notificationSeconds: 4,
}

export const overlayRanges = {
  scale: [50, 150], opacity: [0, 100], blur: [0, 100], autoHide: [0, 60], notificationSeconds: [2, 15],
} as const

export function overlayAccelerator(shortcut: string): string | undefined {
  if (!shortcutPattern.test(shortcut) || reserved.has(shortcut)) return
  return shortcut.replace(/Key|Digit/g, '').replace('Arrow', '')
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

export function overlaySettingsWith(base: OverlaySettings, value: unknown): OverlaySettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid overlay settings')
  const result = { ...base }
  for (const [key, input] of Object.entries(value)) {
    switch (key) {
      case 'enabled': case 'remember': case 'pinned': case 'passthrough': case 'nowPlaying':
        if (typeof input !== 'boolean') throw new Error('Invalid overlay setting')
        result[key] = input
        break
      case 'shortcut':
        if (typeof input !== 'string' || !overlayAccelerator(input)) throw new Error('Invalid overlay shortcut')
        result.shortcut = input
        break
      case 'mode': {
        const mode = overlayModes.find(mode => mode === input)
        if (!mode) throw new Error('Invalid overlay mode')
        result.mode = mode
        break
      }
      case 'position': {
        const position = overlayPositions.find(position => position === input)
        if (!position) throw new Error('Invalid overlay position')
        result.position = position
        break
      }
      case 'monitor':
        if (input !== null && !integer(input, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)) throw new Error('Invalid monitor')
        result.monitor = input
        break
      case 'location': {
        if (input === null) { result.location = null; break }
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid overlay location')
        const { monitor, x, y } = input as Record<string, unknown>
        if (!integer(monitor, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER) ||
            !integer(x, -32768, 32768) || !integer(y, -32768, 32768)) throw new Error('Invalid overlay location')
        result.location = { monitor, x, y }
        break
      }
      case 'scale': case 'opacity': case 'blur': case 'autoHide': case 'notificationSeconds': {
        const [min, max] = overlayRanges[key]
        if (!integer(input, min, max)) throw new Error('Invalid overlay value')
        result[key] = input
        break
      }
      default: throw new Error('Unknown overlay setting')
    }
  }
  if (!result.remember || (!Object.hasOwn(value, 'location') &&
      (base.position !== result.position || base.monitor !== result.monitor))) result.location = null
  return result
}
