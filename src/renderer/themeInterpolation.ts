const color = /#[\da-f]{6}(?:[\da-f]{2})?\b|rgb\([\d.]+ [\d.]+ [\d.]+ \/ [\d.]+\)/gi
const alphaColor = /^rgb\(([\d.]+) ([\d.]+) ([\d.]+) \/ ([\d.]+)\)$/
const numberWithUnit = /^(-?[\d.]+)(%|px)?$/
const lerp = (from: number, to: number, progress: number) => from + (to - from) * progress

export function themeColorChannels(hex: string) {
  const rgba = hex.match(alphaColor)
  if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4]) * 255]
  return [1, 3, 5, 7].map(index => index === 7 && hex.length === 7 ? 255 : parseInt(hex.slice(index, index + 2), 16))
}

function formatColor(rgb: number[], alpha: number) {
  return alpha === 255 ? '#' + rgb.map(value => Math.round(value).toString(16).padStart(2, '0')).join('') :
    `rgb(${rgb.map(value => value.toFixed(3)).join(' ')} / ${(alpha / 255).toFixed(5)})`
}

export function withOpacity(color: string, opacity: number) {
  if (opacity === 1) return color
  const rgba = themeColorChannels(color)
  return formatColor(rgba.slice(0, 3), rgba[3]! * opacity)
}

function colorBetween(from: string, to: string) {
  const left = themeColorChannels(from), right = themeColorChannels(to)
  return (progress: number) => {
    const alpha = lerp(left[3]!, right[3]!, progress)
    const rgb = left.slice(0, 3).map((value, i) => alpha
      ? lerp(value * left[3]!, right[i]! * right[3]!, progress) / alpha : 0)
    return formatColor(rgb, alpha)
  }
}

// Surface RGB and surface opacity advance on the same timeline independently.
// Premultiplication would hold a light tint when fading toward a translucent dark surface.
export function surfaceInterpolator(from: string, to: string) {
  const left = themeColorChannels(from), right = themeColorChannels(to)
  if (!left.every(Number.isFinite) || !right.every(Number.isFinite)) return themeInterpolator(from, to)
  return (progress: number) => formatColor(
    left.slice(0, 3).map((value, i) => lerp(value, right[i]!, progress)),
    lerp(left[3]!, right[3]!, progress),
  )
}

export function themeInterpolator(from: string, to: string): (progress: number) => string {
  if (from === to) return () => from
  const start = from === 'transparent' ? '#00000000' : from
  const end = to === 'transparent' ? '#00000000' : to
  const left = start.match(numberWithUnit), right = end.match(numberWithUnit)
  if (left && right && left[2] === right[2]) {
    return progress => lerp(Number(left[1]), Number(right[1]), progress).toFixed(5) + (left[2] ?? '')
  }

  // The built-in and generated gradients share stop positions. Blend their stops in place.
  const stops = start.match(color), nextStops = end.match(color)
  const parts = start.split(color), nextParts = end.split(color)
  if (stops && nextStops && parts.length === nextParts.length && parts.every((part, i) => part === nextParts[i])) {
    const colors = stops.map((stop, i) => colorBetween(stop, nextStops[i]!))
    return progress => parts.reduce((value, part, i) => value + part + (colors[i]?.(progress) ?? ''), '')
  }

  // Imported themes can define different gradient geometries.
  const gradient = /^(.+?\))(?:, (#[\da-f]{6,8}|rgb\([\d.]+ [\d.]+ [\d.]+ \/ [\d.]+\)))?$/i
  const before = start.match(gradient), after = end.match(gradient)
  if (before && after) {
    const background = colorBetween(before[2] ?? '#00000000', after[2] ?? '#00000000')
    return progress => `-webkit-cross-fade(${before[1]}, ${after[1]}, ${progress}), ${background(progress)}`
  }
  return progress => progress < 1 ? from : to
}
