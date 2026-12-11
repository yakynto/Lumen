import { describe, expect, it } from 'vitest'
import { artworkPalette, artworkSampleMode, dominantArtworkColor, featureArtwork, neutralArtworkColor } from '../src/renderer/artworkColor'

describe('artwork color sampling', () => {
  it('chooses the dominant hue while ignoring blank or transparent regions', () => {
    const sample = Uint8ClampedArray.from([
      32, 112, 160, 255, 32, 112, 160, 255, 32, 112, 160, 255,
      233, 74, 36, 255, 240, 240, 242, 255, 3, 9, 11, 255, 240, 20, 10, 115,
    ])
    expect(dominantArtworkColor(sample)).toBe('#2070a0')
  })

  it('uses the neutral tint for grayscale art or a failed sample', () => {
    expect(dominantArtworkColor(Uint8ClampedArray.from([228, 228, 228, 255, 32, 32, 32, 255]))).toBe(neutralArtworkColor)
    expect(dominantArtworkColor(new Uint8ClampedArray())).toBe(neutralArtworkColor)
  })

  it('distinguishes monochrome artwork from color and missing artwork', () => {
    expect(artworkPalette(Uint8ClampedArray.from([228, 228, 228, 255, 32, 32, 32, 255])).monochrome).toBe(true)
    expect(artworkPalette(Uint8ClampedArray.from([12, 0, 28, 255])).monochrome).toBe(false)
    expect(artworkPalette(Uint8ClampedArray.from([228, 228, 228, 0])).monochrome).toBe(false)
  })

  it('limits pixel access to the artwork protocol or anonymous HTTPS on the CDN', () => {
    expect(artworkSampleMode('lumen://app/artwork/' + 'a'.repeat(64))).toBe('local')
    expect(artworkSampleMode('https://i1.sndcdn.com/artworks-test.jpg')).toBe('anonymous')
    for (const src of ['file:///C:/music/art.jpg', 'lumen://app/audio/' + 'a'.repeat(64), 'https://i1.sndcdn.com.test/a.jpg',
      'https://username:i1@i1.sndcdn.com/a.jpg', 'https://i1.sndcdn.com:81/a.jpg', 'http://i1.sndcdn.com/a.jpg']) {
      expect(artworkSampleMode(src)).toBeNull()
    }
  })

  it('only upgrades a known public SoundCloud thumbnail pattern', () => {
    const src = 'https://i1.sndcdn.com/artworks-shortid-large.jpg'
    expect(featureArtwork(src)).toBe('https://i1.sndcdn.com/artworks-shortid-t500x500.jpg')
    expect(featureArtwork(src + '?signed=1')).toBe(src + '?signed=1')
    expect(featureArtwork('https://example.net/artworks-shortid-large.jpg')).toBe('https://example.net/artworks-shortid-large.jpg')
  })
})
