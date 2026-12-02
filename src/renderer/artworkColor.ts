export const neutralArtworkColor = '#392b52'
const sampleSize = 32
const cacheLimit = 96
const colors = new Map<string, { promise: Promise<string>; expires: number }>()

export function artworkSampleMode(src: string): 'local' | 'anonymous' | null {
  try {
    const url = new URL(src)
    if (url.username || url.password || url.port) return null
    if (url.protocol === 'lumen:' && url.hostname === 'app' &&
        /^\/artwork\/[a-f0-9]{64}$/.test(url.pathname) && !url.search && !url.hash) return 'local'
    if (url.protocol === 'https:' && /^[a-z\d-]+\.sndcdn\.com$/.test(url.hostname)) return 'anonymous'
  } catch { /* An unsupported image can still use the neutral tint. */ }
  return null
}

export function featureArtwork(src: string): string {
  if (artworkSampleMode(src) !== 'anonymous') return src
  const url = new URL(src)
  // SoundCloud uses size suffixes on its artwork CDN. Keep unfamiliar or signed URLs intact.
  if (url.search || url.hash || !/^\/(?:artworks|avatars)-[\w-]+-large\.(?:png|jpe?g|webp)$/i.test(url.pathname)) return src
  url.pathname = url.pathname.replace(/-large\./i, '-t500x500.')
  return url.href
}

/** Group pixels by hue so highlights and shadows of the same color vote together. */
export function dominantArtworkColor(pixels: Uint8ClampedArray): string {
  const bins = Array.from({ length: 12 }, () => ({ weight: 0, r: 0, g: 0, b: 0 }))
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const r = pixels[i]!
    const g = pixels[i + 1]!
    const b = pixels[i + 2]!
    const alpha = pixels[i + 3]!
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const chroma = max - min
    if (alpha < 192 || max < 30 || min > 228 || chroma < 15) continue
    const sector = max === r ? (g - b) / chroma : max === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma
    const hue = (sector * 60 + 360) % 360
    const bin = bins[Math.floor((hue + 15) / 30) % bins.length]!
    const weight = (alpha / 255) * (.65 + .35 * chroma / max)
    bin.weight += weight
    bin.r += r * weight
    bin.g += g * weight
    bin.b += b * weight
  }
  const strongest = bins.reduce((best, bin) => bin.weight > best.weight ? bin : best)
  if (strongest.weight === 0) return neutralArtworkColor
  return '#' + [strongest.r, strongest.g, strongest.b]
    .map(channel => Math.round(channel / strongest.weight).toString(16).padStart(2, '0')).join('')
}

function sample(src: string, mode: 'local' | 'anonymous'): Promise<string> {
  return new Promise(resolve => {
    const image = new Image()
    if (mode === 'anonymous') image.crossOrigin = 'anonymous'
    image.referrerPolicy = 'no-referrer'
    image.decoding = 'async'
    const finish = (color = neutralArtworkColor) => {
      clearTimeout(timer)
      image.onload = image.onerror = null
      image.removeAttribute('src')
      resolve(color)
    }
    const timer = setTimeout(finish, 6000)
    image.onerror = () => finish()
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = sampleSize
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) { finish(); return }
        context.drawImage(image, 0, 0, sampleSize, sampleSize)
        finish(dominantArtworkColor(context.getImageData(0, 0, sampleSize, sampleSize).data))
      } catch { finish() }
    }
    image.src = src
  })
}

export function colorForArtwork(src: string): Promise<string> {
  const mode = artworkSampleMode(src)
  if (!mode) return Promise.resolve(neutralArtworkColor)
  const cached = colors.get(src)
  colors.delete(src)
  if (cached && cached.expires > Date.now()) {
    colors.set(src, cached)
    return cached.promise
  }
  const entry = { promise: sample(src, mode), expires: Infinity }
  colors.set(src, entry)
  if (colors.size > cacheLimit) colors.delete(colors.keys().next().value!)
  void entry.promise.then(color => {
    // Transient network or CORS failures should not poison the cache for the whole session.
    if (color === neutralArtworkColor) entry.expires = Date.now() + 60_000
  })
  return entry.promise
}
