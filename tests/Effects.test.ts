import { describe, it, expect } from 'vitest'
import { builtins, effectsDefaults, emptyMix, kinds, parseEffects, parsePreset, profile, season } from '../src/types/effects'
import { activeKinds, allocation } from '../src/renderer/effects/field'
import { defaults, settingsWith } from '../src/types/settings'
import { defaultMotion } from '../src/types/motion'

describe('Lumen Effects', () => {
  it('keeps old profiles clear and presets independent', () => {
    expect(activeKinds(defaults.effects.mix, false)).toEqual([])
    for (const preset of builtins) {
      expect(parsePreset(JSON.parse(JSON.stringify(preset)))).toEqual(preset)
      expect(activeKinds(preset.mix, false).length).toBeGreaterThan(0)
    }
    const next = settingsWith(defaults, { effects: { mix: builtins[1]!.mix, presets: builtins, links: {} } })
    expect(activeKinds(next.effects.mix, false)).toEqual(['Sakura', 'Fireflies'])
    expect(settingsWith(next, { theme: 'light' }).effects).toEqual(next.effects)
    expect(parseEffects(JSON.parse(JSON.stringify(next.effects)))).toEqual(next.effects)
    expect(activeKinds(defaults.effects.mix, false)).toEqual([])
  })
  it('rejects invalid files and budgets', () => {
    for (const change of [{ count: 1000000 }, { speed: Infinity }, { opacity: -1 }, { blur: null },
      { palette: 'unknown' }, { colors: ['url(file)', '#000000'] }, { enabled: 1 }]) {
      const bad = { ...emptyMix, layers: { ...emptyMix.layers, Snowfall: { ...emptyMix.layers.Snowfall, ...change } } }
      expect(() => parsePreset({ name: 'Bad', mix: bad })).toThrow()
    }
    expect(() => parseEffects({ ...effectsDefaults, links: { constructor: emptyMix } })).toThrow()
    expect(() => parseEffects({ ...effectsDefaults, presets: Array(51).fill(builtins[0]) })).toThrow()
  })
  it('limits combined work and skips atmospheric fields on performance', () => {
    const mix = structuredClone(emptyMix)
    for (const id of kinds) mix.layers[id].enabled = true
    for (const mode of ['performance', 'standard', 'ultra', 'custom'] as const) {
      const limits = profile({ ...defaultMotion, mode }, mix)
      const active = activeKinds(mix, mode === 'performance')
      const pool = allocation(active, mix, limits.budget, limits.quality)
      expect(pool.every(n => n > 0)).toBe(true)
      expect(pool.reduce((a, b) => a + b)).toBeLessThanOrEqual(limits.budget)
      if (mode === 'performance') {
        expect(active).not.toContain('Aurora')
        expect(active).not.toContain('Fog')
        expect(limits.fps).toBe(30)
      }
    }
    expect(profile({ ...defaultMotion, mode: 'off' }, mix).fps).toBe(0)
  })
  it('resolves winter across the new year and remembers manual selections', () => {
    expect([11, 0, 1, 2, 5, 8].map(season)).toEqual(['Snowfall', 'Snowfall', 'Snowfall', 'Sakura', 'Fireflies', 'Autumn'])
    const mix = builtins[2]!.mix
    expect(activeKinds({ ...mix, seasons: true }, false)).toHaveLength(1)
    expect(activeKinds(mix, false)).toEqual(['Stardust', 'Stars'])
  })
})
