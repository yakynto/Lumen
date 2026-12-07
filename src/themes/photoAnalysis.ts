// The sample is unfiltered RGBA. Alpha weights keep transparent padding out of the result.
export function analyzePhoto(pixels: Uint8Array, invert = false) {
  const bins = Array.from({ length: 24 }, () => ({ weight: 0, rgb: [0, 0, 0] }))
  let visible = 0, colored = 0, brightness = 0
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const r = invert ? 255 - pixels[i]! : pixels[i]!
    const g = invert ? 255 - pixels[i + 1]! : pixels[i + 1]!
    const b = invert ? 255 - pixels[i + 2]! : pixels[i + 2]!
    const alpha = pixels[i + 3]! / 255
    visible += alpha
    brightness += alpha * ((2126 * r + 7152 * g + 722 * b) / 10000)
    const max = Math.max(r, g, b), span = max - Math.min(r, g, b)
    if (span < 18 || !alpha) continue
    colored += alpha
    const hue = max === r ? (g - b) / span : max === g ? 2 + (b - r) / span : 4 + (r - g) / span
    const bin = bins[Math.floor((hue + 6) * 4) % bins.length]!
    const weight = alpha * span
    bin.weight += weight
    bin.rgb[0]! += r * weight
    bin.rgb[1]! += g * weight
    bin.rgb[2]! += b * weight
  }
  if (!visible) throw new Error('No visible theme image pixels')
  const average = brightness / visible
  const lightness = Math.round(average / 255 * 100)
  let channels = [average, average, average]
  if (colored / visible >= .07) {
    const neighbors = (i: number) => [bins[(i + 23) % 24]!, bins[i]!, bins[(i + 1) % 24]!]
    const scores = bins.map((bin, i) => bin.weight + neighbors(i).reduce((sum, item) => sum + item.weight, 0))
    const group = neighbors(scores.indexOf(Math.max(...scores)))
    const weight = group.reduce((sum, bin) => sum + bin.weight, 0)
    channels = [0, 1, 2].map(channel => group.reduce((sum, bin) => sum + bin.rgb[channel]!, 0) / weight)
  }
  const dominant = '#' + channels.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('')
  return { dominant, lightness }
}
