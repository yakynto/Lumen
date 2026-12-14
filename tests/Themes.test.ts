import { describe, expect, it } from 'vitest'
import { ThemeManager } from '../src/themes/ThemeManager'
import { ThemeRegistry } from '../src/themes/ThemeRegistry'
import { defaults, settingsWith } from '../src/types/settings'
import { defaultInterfaceColors, defaultThemePhoto, parseThemeDraft, type CustomTheme } from '../src/types/customTheme'
import { interfacePalette, photoPalette, storedPhotoPalette } from '../src/themes/photoPalette'
import { animationLimit, mediaLimit, videoDefaults } from '../src/types/themeMedia'
import { analyzePhoto } from '../src/themes/photoAnalysis'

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
  it('round-trips wallpaper video settings while rejecting untrusted paths and invalid limits', () => {
    const draft = { name: 'Film', imageHash: 'a'.repeat(64), photo: defaultThemePhoto, accent: null }
    const video = { ...videoDefaults, kind: 'mp4', hash: 'b'.repeat(64), size: mediaLimit, placement: 'both',
      rate: 1.25, quality: 'ultra', dynamic: true }
    expect(parseThemeDraft({ ...draft, video: { ...video, path: 'untrusted' } })).toEqual({ ...draft, video })
    expect(parseThemeDraft({ ...draft, solid: true }).solid).toBe(true)
    expect(() => parseThemeDraft({ ...draft, solid: true, video })).toThrow()
    for (const patch of [{ hash: '../test' }, { kind: 'avi' }, { size: mediaLimit + 1 }, { size: 0 },
      { kind: 'gif', size: animationLimit + 1 }, { rate: .2 }, { rate: 2.01 }, { rate: NaN }, { quality: 'invalid' },
      { placement: 'overlay' }, { paused: 1 }, { dynamic: 'yes' }, { pauseHidden: null }]) {
      expect(() => parseThemeDraft({ ...draft, video: { ...video, ...patch } })).toThrow()
    }
  })
  it('defaults legacy wallpaper effects and validates newly saved values', () => {
    const raw = { name: 'Photo', imageHash: 'a'.repeat(64), accent: null, photo: { enabled: true,
      blur: 8, darken: 20, transparency: 15, panels: 25, saturation: 100, scale: 100, x: 50, y: 50 } }
    expect(parseThemeDraft(raw).photo).toEqual(defaultThemePhoto)
    const effects = { brightness: 180, flipX: true, flipY: true, invert: true, fill: 'contain' }
    expect(parseThemeDraft({ ...raw, photo: { ...raw.photo, ...effects } }).photo).toMatchObject(effects)
    for (const effect of [{ brightness: 201 }, { flipX: 'true' }, { flipY: null }, { invert: 1 }, { fill: 'tile' }]) {
      expect(() => parseThemeDraft({ ...raw, photo: { ...raw.photo, ...effect } })).toThrow()
    }
  })
  it('finds saturated hues through a neutral majority and ignores transparent pixels', () => {
    const gray = Array.from({ length: 32 }, () => [211, 211, 211, 255]).flat()
    const blue = Array.from({ length: 8 }, () => [20, 40, 240, 255]).flat()
    const transparent = Array.from({ length: 40 }, () => [220, 0, 0, 0]).flat()
    expect(analyzePhoto(Uint8Array.from([...gray, ...blue, ...transparent]))).toEqual({ dominant: '#1428f0', lightness: 70 })
    expect(analyzePhoto(Uint8Array.from([...gray, ...blue, ...transparent]), true)).toEqual({ dominant: '#ebd70f', lightness: 30 })
    expect(analyzePhoto(Uint8Array.of(0, 0, 0, 255, 255, 255, 255, 255))).toEqual({ dominant: '#808080', lightness: 50 })
    expect(() => analyzePhoto(Uint8Array.of(255, 255, 255, 0))).toThrow()
  })

  it('keeps interface overrides separate from the photo and generates a valid adjusted palette', () => {
    const raw = { name: 'Manual', imageHash: 'a'.repeat(64), accent: null, photo: { ...defaultThemePhoto, saturation: 20 },
      colors: { ...defaultInterfaceColors, mode: 'manual', values: { bg: '#112233', card: '#Aa3311', accent: '#000000' } } }
    const { photo, colors } = parseThemeDraft(raw)
    const manual = interfacePalette('#33aadd', null, colors)
    expect(photo.saturation).toBe(20)
    expect(manual).toMatchObject({ bg: '#112233', card: '#aa3311', surface: '#aa3311', progress: '#000000', 'play-ink': '#ffffff' })
    const adjusted = interfacePalette('#33aadd', null, { ...colors!, brightness: 112, saturation: 75, hue: 90 })
    expect(adjusted.card).not.toBe(manual.card)
    expect(storedPhotoPalette(adjusted)).toEqual(adjusted)
    expect(interfacePalette('#33aadd', null, defaultInterfaceColors)).toEqual(photoPalette('#33aadd', null))
    for (const invalid of [{ ...raw.colors, hue: 181 }, { ...raw.colors, brightness: 0 },
      { ...raw.colors, values: { card: 'red' } }, { ...raw.colors, values: { unknown: '#123456' } }]) {
      expect(() => parseThemeDraft({ ...raw, colors: invalid })).toThrow()
    }
  })

  it('derives distinct surfaces with readable text and controls for light, dark and colorful photos', () => {
    for (const dominant of ['#ffffff', '#080808', '#ed2814', '#718a20', '#494fbe']) {
      for (const override of [null, '#000000', '#183e00', '#fdf10a']) {
        const palette = photoPalette(dominant, override)
        expect(storedPhotoPalette(palette)).toEqual(palette)
        const backdrop = luminance(palette.bg) > .5 ? '#a8a8a8' : '#575757'
        const surfaces = [backdrop, palette.bg, palette.panel, palette.card, palette.dialog, palette.menu, palette.input, palette.hover]
        expect(new Set(surfaces).size).toBe(surfaces.length)
        for (const background of surfaces) {
          expect(contrast(palette.text, background)).toBeGreaterThanOrEqual(4.5)
          expect(contrast(palette.muted, background)).toBeGreaterThanOrEqual(4.5)
          expect(contrast(palette.active, background)).toBeGreaterThanOrEqual(4.5)
        }
        expect(contrast(palette['primary-ink'], palette.primary)).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('keeps the automatic palette achromatic for neutral photos and switches by measured brightness', () => {
    for (const [dominant, lightness] of [['#ffffff', 100], ['#000000', 0]] as const) {
      const palette = photoPalette(dominant, null, lightness)
      expect(luminance(palette.bg) > .5).toBe(lightness === 100)
      for (const token of Object.values(palette)) {
        for (const [, r, g, b] of token.matchAll(/#([\da-f]{2})([\da-f]{2})([\da-f]{2})/gi)) {
          expect(r).toBe(g)
          expect(g).toBe(b)
        }
      }
    }
    expect(luminance(photoPalette('#2233ff', null, 86).bg)).toBeGreaterThan(.5)
  })

  it('validates photo parameters and resolves stored themes without requiring a background image', () => {
    const raw = { name: '  Aurora  ', imageHash: 'a'.repeat(64), accent: '#AABBCC', photo: { ...defaultThemePhoto, enabled: false } }
    const draft = parseThemeDraft(raw)
    expect(draft).toMatchObject({ name: 'Aurora', accent: '#aabbcc' })
    for (const invalid of [{ ...raw, imageHash: '../image.jpg' }, { ...raw, accent: 'url(file:///)' },
      { ...raw, photo: { ...raw.photo, blur: 101 } }, { ...raw, photo: { ...raw.photo, scale: 99 } }]) {
      expect(() => parseThemeDraft(invalid)).toThrow()
    }
    const theme: CustomTheme = { ...draft, id: 'custom-b47145c3-250e-4379-8e2d-5857673029ee', dominant: '#1400ef' }
    ThemeRegistry.replaceCustom([theme])
    try {
      const settings = settingsWith(defaults, { theme: theme.id })
      expect(settings.theme).toBe(theme.id)
      expect(ThemeManager.resolve(settings).tokens).toEqual(photoPalette(theme.dominant, theme.accent))
      expect(ThemeManager.startupCss(settings)).toContain('--bg:' + photoPalette(theme.dominant, theme.accent).bg)
    } finally { ThemeRegistry.replaceCustom([]) }
  })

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
