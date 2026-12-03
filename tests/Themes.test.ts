import { describe, expect, it } from 'vitest'
import { ThemeManager } from '../src/themes/ThemeManager'
import { ThemeRegistry } from '../src/themes/ThemeRegistry'
import { defaults, settingsWith } from '../src/types/settings'

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(index => {
    const channel = parseInt(hex.slice(index, index + 2), 16) / 255
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
  })
  return .2126 * r! + .7152 * g! + .0722 * b!
}

function contrast(foreground: string, background: string) {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a)
  return (values[0]! + .05) / (values[1]! + .05)
}

describe('themes', () => {
  it('loads the three bundled themes and falls back for missing or damaged theme IDs', () => {
    expect(ThemeRegistry.list.map(theme => theme.id)).toEqual(expect.arrayContaining(['lumen-default', 'monochrome', 'light']))
    expect(settingsWith(defaults, { scale: 90 })).toMatchObject({ theme: 'lumen-default', scale: 90 })
    for (const invalid of ['removed-theme', null, { id: 'light' }]) {
      expect(settingsWith(defaults, { theme: invalid }).theme).toBe('lumen-default')
    }
  })

  it('keeps saved color overrides with Lumen Default and uses the selected palette at startup', () => {
    const preference = { ...defaults, background: '#112233', accent: '#aabbcc' }
    expect(ThemeManager.resolve(preference).tokens).toMatchObject({ bg: '#112233', progress: '#aabbcc' })
    expect(ThemeManager.resolve({ ...preference, theme: 'monochrome' }).tokens).toMatchObject({ bg: '#080808', progress: '#ffffff' })
    expect(ThemeManager.startupCss({ ...preference, theme: 'light' })).toContain(':root{color-scheme:light;--bg:#f5f5f7;')
  })

  it('keeps readable text and play controls on the principal surfaces', () => {
    for (const { tokens } of ThemeRegistry.list) {
      for (const background of [tokens.bg, tokens.panel, tokens.card, tokens.input, tokens.menu, tokens.dialog, tokens['ambient-bg']]) {
        expect(contrast(tokens.text, background)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(tokens.muted, background)).toBeGreaterThanOrEqual(4.5)
      }
      expect(contrast(tokens['play-ink'], tokens.play)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(tokens['full-play-ink'], tokens['full-play'])).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('keeps every Monochrome palette value achromatic', () => {
    for (const value of Object.values(ThemeRegistry.get('monochrome').tokens)) {
      for (const [, r, g, b] of value.matchAll(/#([\da-f]{2})([\da-f]{2})([\da-f]{2})/gi)) {
        expect(r).toBe(g)
        expect(g).toBe(b)
      }
    }
  })
})
