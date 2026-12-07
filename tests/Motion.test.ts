import { describe, expect, it } from 'vitest'
import { defaultMotion, motionGroups, motionWith, resolveMotion } from '../src/types/motion'
import { defaults, settingsWith } from '../src/types/settings'

describe('Lumen Motion preferences', () => {
  it('resolves wheel presets and persists validated custom values', () => {
    const saved = settingsWith(defaults, { motion: { mode: 'custom', followSystem: true,
      wheelScroll: { enabled: true, speed: 135, smoothing: 80, inertia: 60 } } })
    const restored = settingsWith(defaults, JSON.parse(JSON.stringify(saved))).motion
    expect(resolveMotion(restored).wheelScroll).toEqual({ enabled: true, speed: 135, smoothing: 80, inertia: 60 })
    expect(resolveMotion(restored, true).wheelScroll).toBeNull()
    const standard = resolveMotion({ ...restored, mode: 'standard' }).wheelScroll!
    expect(resolveMotion({ ...restored, mode: 'ultra' }).wheelScroll!.smoothing).toBeGreaterThan(standard.smoothing)
    for (const mode of ['off', 'performance'] as const) {
      expect(resolveMotion({ ...restored, mode }).wheelScroll).toBeNull()
    }
    expect(resolveMotion(motionWith(restored, { wheelScroll: { enabled: false } })).wheelScroll).toBeNull()
    for (const wheelScroll of [{ speed: 49 }, { inertia: 101 }, { smoothing: 1.5 }, { enabled: 'true' }, { unknown: 1 }]) {
      expect(() => motionWith(restored, { wheelScroll })).toThrow()
    }
  })

  it('resolves presets while preserving custom parameters', () => {
    const custom = motionWith(defaultMotion, { mode: 'custom', speed: 175, intensity: 30, fps: 60, groups: { wave: false } })
    const ultra = resolveMotion({ ...custom, mode: 'ultra' })
    expect(ultra).toMatchObject({ speed: 100, intensity: defaultMotion.intensity, ultra: true, fps: 'auto', groups: { wave: true } })
    expect(resolveMotion(custom)).toMatchObject({ speed: 175, intensity: 30, fps: 60, groups: { wave: false, track: true } })
    expect(resolveMotion({ ...custom, mode: 'performance' }).groups)
      .toMatchObject({ pages: true, controls: true, glow: false, cards: false, wave: false, loading: false })
    expect(Object.values(resolveMotion({ ...custom, mode: 'off' }).groups)).not.toContain(true)
    expect(Object.values(defaultMotion.groups)).toHaveLength(motionGroups.length)
    expect(defaultMotion.groups.wave).toBe(true)
  })

  it('respects reduced motion without re-enabling groups disabled by the user', () => {
    const profile = resolveMotion(motionWith(defaultMotion, { mode: 'custom', followSystem: true, groups: { fullscreen: false } }), true)
    expect(profile.groups).toMatchObject({
      fullscreen: false, panels: true, themes: true, track: true, statistics: true, glow: false, wave: false, loading: false,
    })
    expect(profile).toMatchObject({ intensity: 0, ultra: false })
  })

  it('lets the app use full effects independently of the Windows setting', () => {
    expect(defaults.motion.followSystem).toBe(false)
    expect(settingsWith(defaults, { motion: { followSystem: true } }).motion.followSystem).toBe(true)
    const saved = settingsWith(defaults, { motion: { mode: 'ultra', followSystem: false } })
    const restored = settingsWith(defaults, JSON.parse(JSON.stringify(saved)))
    expect(resolveMotion(restored.motion, true)).toMatchObject({
      reduce: false, ultra: true, intensity: defaultMotion.intensity, groups: { glow: true, wave: true, loading: true },
    })
    expect(Object.values(resolveMotion({ ...restored.motion, mode: 'off' }, true).groups)).not.toContain(true)
    expect(() => motionWith(defaultMotion, { followSystem: 'false' })).toThrow()
  })

  it('preserves the legacy switch and round-trips the validated configuration', () => {
    const off = settingsWith(defaults, { animations: false })
    expect(off.motion.mode).toBe('off')
    expect(settingsWith(off, { animations: true }).motion.mode).toBe('standard')
    const custom = settingsWith(off, { motion: { mode: 'custom', speed: 50, intensity: 100, fps: 120, groups: { search: false } } })
    expect(custom.animations).toBe(true)
    expect(settingsWith(defaults, JSON.parse(JSON.stringify(custom)))).toEqual(custom)
    expect(settingsWith(defaults, { motion: { mode: 'off' }, animations: true }).animations).toBe(false)
  })

  it('rejects unknown groups, out-of-range values and non-numeric rates', () => {
    for (const patch of [{ mode: 'max' }, { speed: 49 }, { speed: 201 }, { intensity: 101 }, { intensity: 50.5 },
      { fps: 144 }, { fps: '30' }, { groups: { nonexistent: true } }, { groups: { themes: 'yes' } }, { curve: 'url(foo)' }]) {
      expect(() => settingsWith(defaults, { motion: patch })).toThrow()
    }
  })
})
