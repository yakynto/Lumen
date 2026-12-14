import { describe, expect, it } from 'vitest'
import { builtinLayout, layoutFile, layoutParts, layoutPresets, readLayoutDesign, readLayoutFile, readNamedLayout } from '../src/types/fullscreenLayout'
import { defaults } from '../src/types/settings'
import { gridSizes, layoutBox, moveBoxes, percentGrid, resizeBox, resolvedItem, snapAxis, withBuiltinLayout } from '../src/renderer/layoutGeometry'

describe('Lumen Layout documents', () => {
  it('round-trips an independent, grouped composition', () => {
    const document = { name: 'Evening', design: { base: 'Cinematic' as const, items: {
      title: { x: 30, opacity: 85, color: '#b67add', group: 'identity' },
      artist: { group: 'identity', hidden: true, fontSize: 24 },
    } } }
    expect(readLayoutFile(JSON.parse(JSON.stringify(layoutFile(document))))).toEqual(document)
  })

  it('round-trips layout typography and keeps older profiles free of the lyrics panel by default', () => {
    const design = { ...builtinLayout('Lyrics'), items: { lyrics: { width: 52, height: 74,
      alignment: 'center' as const, inactiveColor: '#aa88bb', color: '#ffffff', lineHeight: 1.5, fontSize: 36, opacity: 85 } } }
    expect(readLayoutDesign(design)).toEqual(design)
    const old = { id: 'Lyrics', name: 'Previous custom layout', design: { base: 'Classic' as const, items: {} } }
    expect(readNamedLayout(old)).toEqual(old)
    for (const preset of ['Classic', 'Horizontal', 'Minimal', 'Cinematic'] as const) {
      expect(resolvedItem(builtinLayout(preset), 'lyrics').hidden).toBe(true)
    }
  })

  it('distinguishes existing Classic-based layouts from ones that follow native Classic', () => {
    const old = { base: 'Classic', items: { logo: { y: 1.5 } } }
    expect(readLayoutDesign(old)).toEqual(old)
    const derived = { ...old, classicReference: true }
    expect(readLayoutDesign(derived)).toEqual(derived)
    expect(() => readLayoutDesign({ ...derived, base: 'Horizontal' })).toThrow(/Invalid/)
  })

  it('preserves older derived layouts and round-trips the adaptive preset separately from edits', () => {
    const old = { base: 'Minimal' as const, items: { logo: { y: 1.5 } } }
    const area = { width: 1280, height: 720 }
    expect(withBuiltinLayout(readLayoutDesign(old), defaults, area)).toEqual(old)
    expect(resolvedItem(old, 'artist').hidden).toBe(true)
    const derived = { ...builtinLayout('Minimal'), items: old.items }
    expect(readLayoutDesign(derived)).toEqual(derived)
    expect(resolvedItem(withBuiltinLayout(derived, defaults, area), 'artist').hidden).toBe(false)
    expect(resolvedItem(withBuiltinLayout(derived, defaults, area), 'logo').y).toBe(1.5)
  })

  it('keeps saved adaptive presets on their original frames and round-trips the new defaults with edits', () => {
    const area = { width: 1280, height: 720 }
    const original = readLayoutDesign({ base: 'Minimal', adaptive: true, items: {} })
    const previous = withBuiltinLayout(original, defaults, area)
    expect(resolvedItem(previous, 'volume').hidden).toBe(true)
    expect(resolvedItem(previous, 'play').y).toBeLessThan(resolvedItem(previous, 'progress').y)
    for (const base of ['Horizontal', 'Minimal', 'Cinematic'] as const) {
      const design = { ...builtinLayout(base), items: { favorite: { x: 17, hidden: true }, title: { fontSize: 24 } } }
      const saved = readLayoutFile(layoutFile({ name: 'Evening', design })).design
      expect(saved).toEqual(design)
      const next = withBuiltinLayout(saved, defaults, area)
      expect(resolvedItem(next, 'volume').hidden).toBe(false)
      expect(resolvedItem(next, 'favorite')).toMatchObject({ x: 17, hidden: true })
      expect(resolvedItem(next, 'title').fontSize).toBe(24)
    }
    expect(() => readLayoutDesign({ ...original, presetVersion: 3 })).toThrow()
    expect(() => readLayoutDesign({ ...builtinLayout('Lyrics'), presetVersion: 2 })).toThrow()
    expect(() => readLayoutDesign({ base: 'Minimal', items: {}, presetVersion: 2 })).toThrow()
  })

  it.each([
    { title: { color: 'var(--accent)' } }, { favorite: { x: Infinity } }, { cover: { width: 900 } },
    { title: { locked: 'true' } }, { progress: { thickness: 0 } }, { script: { name: 'x' } },
    JSON.parse('{"__proto__":{"group":"bad"}}'), JSON.parse('{"cover":{"__proto__":{"locked":true}}}'),
  ])('rejects invalid properties and rejects keys that are not parts', items => {
    expect(() => readLayoutDesign({ base: 'Classic', items })).toThrow(/Invalid/)
  })
})

describe('Lumen Layout geometry', () => {
  it('fits the visible adaptive preset elements into intentional, non-overlapping groups', () => {
    const areas = [[440, 340], [610, 840], [620, 480], [680, 460], [810, 500], [985, 610], [990, 610],
      [1280, 670], [1920, 1028], [3440, 1390], [5120, 1440], [600, 900]]
    const appearances = [
      defaults,
      { ...defaults, fullscreenText: 50, fullscreenControls: 150, fullscreenCover: 50 },
      { ...defaults, fullscreenText: 150, fullscreenControls: 50, fullscreenCover: 150 },
      { ...defaults, fullscreenScale: 65, fullscreenText: 150, fullscreenCover: 80, fullscreenProgress: 50 },
      { ...defaults, fullscreenScale: 150, fullscreenText: 150, fullscreenCover: 150, fullscreenControls: 150, fullscreenProgress: 150 },
    ]
    for (const base of ['Horizontal', 'Minimal', 'Cinematic', 'Lyrics'] as const) {
      for (const [width, height] of areas as [number, number][]) for (const appearance of appearances) {
        const area = { width, height }
        const design = withBuiltinLayout(builtinLayout(base), appearance, area)
        const visible = layoutParts.flatMap(id => {
          const item = resolvedItem(design, id)
          return item.hidden ? [] : [{ id, ...layoutBox(id, item, appearance, area) }]
        })
        for (const [index, a] of visible.entries()) {
          expect(Math.min(a.x - a.width / 2, a.y - a.height / 2), `${base} ${width}×${height} ${a.id}`).toBeGreaterThanOrEqual(-1e-8)
          expect(Math.max(a.x + a.width / 2, a.y + a.height / 2), `${base} ${width}×${height} ${a.id}`).toBeLessThanOrEqual(100 + 1e-8)
          for (const b of visible.slice(index + 1)) {
            const overlap = Math.abs(a.x - b.x) < (a.width + b.width) / 2 - 1e-8 &&
              Math.abs(a.y - b.y) < (a.height + b.height) / 2 - 1e-8
            expect(overlap, `${base} ${width}×${height}: ${a.id} and ${b.id}`).toBe(false)
          }
        }
      }
    }
  })

  it('keeps every item within the workspace across presets, aspect ratios and maximum player sizing', () => {
    const scaled = { ...defaults, fullscreenScale: 150, fullscreenCover: 150, fullscreenControls: 150 }
    for (const base of layoutPresets) for (const ratio of [.56, 1, 16 / 9, 3.2]) for (const part of layoutParts) {
      const item = resolvedItem({ base, items: { [part]: { x: 100, y: 0, scale: 200 } } }, part)
      const box = layoutBox(part, item, scaled, { width: 720 * ratio, height: 720 })
      expect(box.x + box.width / 2).toBeLessThanOrEqual(100.00001)
      expect(box.x - box.width / 2).toBeGreaterThanOrEqual(-.00001)
      expect(box.y + box.height / 2).toBeLessThanOrEqual(100.00001)
      expect(box.y - box.height / 2).toBeGreaterThanOrEqual(-.00001)
      if (part === 'cover') expect(box.width * ratio).toBeCloseTo(box.height)
    }
  })

  it('uses the same pixel step on both axes at each grid size', () => {
    for (const step of gridSizes) for (const span of [481, 808, 1440, 2560]) {
      const percent = percentGrid(37.15, span, step)
      expect(percent * span / 100).toBeCloseTo(Math.round(.3715 * span / step) * step)
    }
    expect(percentGrid(97, 800, 24, 2, 95)).toBeCloseTo(93)
  })

  it('keeps unsized Wave buttons square and compact on both narrow and ultrawide canvases', () => {
    const design = { base: 'Classic' as const, items: {} }
    for (const area of [{ width: 620, height: 790 }, { width: 3440, height: 1440 }]) {
      const buttons = (['wave-dislike', 'wave-rebuild', 'wave-settings'] as const).map(part =>
        layoutBox(part, resolvedItem(design, part), defaults, area))
      for (const box of buttons) {
        expect(box.width * area.width / 100).toBeCloseTo(32)
        expect(box.height * area.height / 100).toBeCloseTo(32)
      }
      expect((buttons[1]!.x - buttons[0]!.x) * area.width / 100).toBeCloseTo(38)
      expect((buttons[2]!.x - buttons[1]!.x) * area.width / 100).toBeCloseTo(38)
    }
  })

  it('clamps a group as one unit and preserves the fixed resize corner', () => {
    expect(moveBoxes([{ x: 10, y: 12, width: 6, height: 6 }, { x: 80, y: 50, width: 16, height: 6 }], 30, -30))
      .toEqual({ dx: 12, dy: -9 })
    expect(resizeBox({ x: 30, y: 35, width: 20, height: 40 }, 1, 1, 10, 4, true))
      .toEqual({ x: 35, y: 45, width: 30, height: 60 })
    expect(snapAxis(46, 10, [50], 2)).toEqual({ value: 45, point: 50 })
  })
})
