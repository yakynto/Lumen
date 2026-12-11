export const motionModes = ['off', 'performance', 'standard', 'ultra', 'custom'] as const
export const motionGroups = [
  'pages', 'cards', 'controls', 'favorites', 'track', 'glow', 'panels', 'overlays',
  'settings', 'fullscreen', 'themes', 'statistics', 'search', 'wave', 'loading',
] as const
export const motionFrameRates = ['auto', 30, 60, 120] as const

export type MotionMode = typeof motionModes[number]
export type MotionGroup = typeof motionGroups[number]
export type MotionFrameRate = typeof motionFrameRates[number]
export interface WheelScrollSettings {
  enabled: boolean
  speed: number
  smoothing: number
  inertia: number
}

export const defaultWheelScroll: WheelScrollSettings = { enabled: true, speed: 100, smoothing: 45, inertia: 25 }
const ultraWheelScroll: WheelScrollSettings = { enabled: true, speed: 100, smoothing: 80, inertia: 50 }

export interface MotionSettings {
  mode: MotionMode
  speed: number
  intensity: number
  fps: MotionFrameRate
  followSystem: boolean
  wheelScroll: WheelScrollSettings
  groups: Record<MotionGroup, boolean>
}

function groupFlags(enabled: readonly MotionGroup[]) {
  return Object.fromEntries(motionGroups.map(group => [group, enabled.includes(group)])) as MotionSettings['groups']
}

export const defaultMotion: MotionSettings = {
  mode: 'standard', speed: 100, intensity: 65, fps: 'auto', followSystem: false, wheelScroll: defaultWheelScroll,
  groups: groupFlags(motionGroups),
}

const lightweight: readonly MotionGroup[] = ['pages', 'controls', 'favorites', 'panels', 'overlays', 'settings', 'fullscreen', 'themes']
const decorative: readonly MotionGroup[] = ['glow', 'wave', 'loading']

export function resolveMotion(settings: MotionSettings, systemReducesMotion = false) {
  const { mode } = settings
  const reduce = settings.followSystem && systemReducesMotion
  const custom = mode === 'custom'
  const ultra = mode === 'ultra'
  const performance = mode === 'performance'
  const groups = mode === 'off' ? groupFlags([]) : custom ? { ...settings.groups } : groupFlags(performance ? lightweight : motionGroups)
  if (reduce) for (const group of decorative) groups[group] = false
  const wheelScroll = custom ? settings.wheelScroll : ultra ? ultraWheelScroll : defaultWheelScroll
  return {
    groups,
    speed: custom ? settings.speed : 100,
    intensity: reduce || mode === 'off' || performance ? 0 : custom ? settings.intensity : defaultMotion.intensity,
    fps: custom ? settings.fps : 'auto' as const,
    ultra: ultra && !reduce,
    performance, reduce,
    wheelScroll: !reduce && !performance && mode !== 'off' && wheelScroll.enabled ? wheelScroll : null,
  }
}

export function overlayMotionTiming(profile: ReturnType<typeof resolveMotion>) {
  const duration = profile.reduce || profile.performance ? 125 : profile.ultra ? 190 : 175
  return Math.round(duration * 100 / profile.speed)
}

export function motionWith(base: MotionSettings, value: unknown): MotionSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid motion settings')
  const result = { ...base, groups: { ...base.groups } }
  for (const [key, input] of Object.entries(value)) {
    switch (key) {
      case 'mode': {
        const mode = motionModes.find(mode => mode === input)
        if (!mode) throw new Error('Invalid motion mode')
        result.mode = mode
        break
      }
      case 'speed': case 'intensity':
        if (typeof input !== 'number' || !Number.isInteger(input) || input < (key === 'speed' ? 50 : 0) ||
            input > (key === 'speed' ? 200 : 100)) throw new Error('Invalid motion value')
        result[key] = input
        break
      case 'fps': {
        const fps = motionFrameRates.find(fps => fps === input)
        if (fps === undefined) throw new Error('Invalid motion frame rate')
        result.fps = fps
        break
      }
      case 'followSystem':
        if (typeof input !== 'boolean') throw new Error('Invalid system motion preference')
        result.followSystem = input
        break
      case 'wheelScroll': {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid wheel scroll settings')
        const scroll = { ...base.wheelScroll }
        for (const [name, setting] of Object.entries(input)) {
          if (name === 'enabled' && typeof setting === 'boolean') scroll.enabled = setting
          else if ((name === 'speed' || name === 'smoothing' || name === 'inertia') &&
              typeof setting === 'number' && Number.isInteger(setting) &&
              setting >= (name === 'speed' ? 50 : 0) && setting <= (name === 'speed' ? 200 : 100)) scroll[name] = setting
          else throw new Error('Invalid wheel scroll setting')
        }
        result.wheelScroll = scroll
        break
      }
      case 'groups':
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid motion groups')
        for (const [name, enabled] of Object.entries(input)) {
          const group = motionGroups.find(group => group === name)
          if (!group || typeof enabled !== 'boolean') throw new Error('Invalid motion group')
          result.groups[group] = enabled
        }
        break
      default: throw new Error('Unknown motion setting')
    }
  }
  return result
}
