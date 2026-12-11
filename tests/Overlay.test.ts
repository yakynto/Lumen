import { describe, expect, it } from 'vitest'
import { overlayBounds } from '../src/main/overlayGeometry'
import { overlaySizes, validOverlayCommand, validOverlayUpdate } from '../src/types/overlay'
import { overlayAccelerator, overlayDefaults } from '../src/types/overlaySettings'
import { defaults, settingsWith } from '../src/types/settings'

describe('Lumen Overlay', () => {
  it('migrates older preferences and preserves a remembered position across unrelated changes', () => {
    const old = settingsWith(defaults, { scale: 110, theme: 'light' })
    expect(old.overlay).toEqual(overlayDefaults)
    const location = { monitor: -123, x: 100, y: 120 }
    const saved = settingsWith(old, { overlay: { monitor: -123, location, scale: 50, opacity: 0 } })
    expect(settingsWith(defaults, JSON.parse(JSON.stringify(saved))).overlay).toEqual(saved.overlay)
    expect(settingsWith(saved, { overlay: { blur: 60 } }).overlay.location).toEqual(location)
    expect(settingsWith(saved, { overlay: { position: 'bottom-right' } }).overlay.location).toBeNull()
    expect(settingsWith(saved, { overlay: { monitor: 456 } }).overlay.location).toBeNull()
    expect(settingsWith(saved, { overlay: { remember: false } }).overlay.location).toBeNull()
    expect(() => settingsWith(saved, { overlay: { scale: 151 } })).toThrow()
  })

  it('places and clamps the window in DIP on monitors left of and above the primary display', () => {
    const area = { x: -1600, y: -300, width: 1600, height: 900 }
    const size = overlaySizes.expanded
    const atCorner = overlayBounds(area, size, 150, 'bottom-right')
    expect(atCorner.zoom).toBe(1.5)
    expect(atCorner.bounds).toEqual({ x: -576, y: -155, width: 564, height: 743 })
    const clamped = overlayBounds(area, size, 100, 'center', { monitor: 4, x: -180, y: 1200 })
    expect(clamped.bounds).toEqual({ x: -1600, y: 105, width: 376, height: 495 })
    const small = overlayBounds({ x: 0, y: 0, width: 480, height: 450 }, size, 150, 'center')
    expect(small.bounds.height).toBe(426)
    expect(small.bounds.y).toBe(12)
  })

  it('allows only supported shortcuts, commands and inert artwork URLs', () => {
    expect(overlayAccelerator('Ctrl+Shift+KeyL')).toBe('Ctrl+Shift+L')
    expect(overlayAccelerator('Alt+Digit4')).toBe('Alt+4')
    expect(overlayAccelerator('KeyL')).toBeUndefined()
    expect(overlayAccelerator('Ctrl+KeyR')).toBeUndefined()
    expect(validOverlayCommand({ kind: 'seek', id: 1, value: 1200 })).toBe(true)
    expect(validOverlayCommand({ kind: 'seek', id: 1, value: Infinity })).toBe(false)
    expect(validOverlayCommand({ kind: 'rate', value: 3 })).toBe(false)
    expect(validOverlayCommand({ kind: 'openExternal', value: 'https://example.com' })).toBe(false)
    const art = { key: 'id', tint: '#123456' }
    expect(validOverlayUpdate({ kind: 'art', art: { ...art, src: 'lumen://overlay/artwork/' + 'a'.repeat(64) } })).toBe(true)
    expect(validOverlayUpdate({ kind: 'art', art: { ...art, src: 'https://i1.sndcdn.com/art.jpg' } })).toBe(false)
  })
})
