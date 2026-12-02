export const analysisRate = 22050
const frameSize = 2048
const hop = 512
const melBands = 24
const scalarCount = 9

export interface AcousticFeatures {
  bpm: number | null
  rhythm: number[]
  chroma: number[]
  timbre: number[]
  texture: number[]
}

export function isAcousticFeatures(value: unknown): value is AcousticFeatures {
  if (!value || typeof value !== 'object') return false
  const f = value as Partial<AcousticFeatures>
  const vector = (v: unknown, length: number) => Array.isArray(v) && v.length === length && v.every(Number.isFinite)
  return (f.bpm === null || (typeof f.bpm === 'number' && f.bpm >= 60 && f.bpm <= 190)) &&
    vector(f.rhythm, 6) && vector(f.chroma, 12) && vector(f.timbre, 20) && vector(f.texture, scalarCount)
}

const windowCurve = Float64Array.from({ length: frameSize }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (frameSize - 1)))
const reversed = Uint16Array.from({ length: frameSize }, (_, i) => {
  let value = 0
  for (let bits = frameSize; bits > 1; bits >>= 1, i >>= 1) value = (value << 1) | (i & 1)
  return value
})
const twiddle = Array.from({ length: frameSize / 2 }, (_, i) => {
  const angle = -2 * Math.PI * i / frameSize
  return [Math.cos(angle), Math.sin(angle)] as const
})

function fft(real: Float64Array, imaginary: Float64Array) {
  for (let size = 2; size <= frameSize; size *= 2) {
    const half = size / 2
    for (let start = 0; start < frameSize; start += size) {
      for (let j = 0; j < half; j++) {
        const a = start + j
        const b = a + half
        const [cos, sin] = twiddle[j * frameSize / size]!
        const r = real[b]! * cos - imaginary[b]! * sin
        const im = real[b]! * sin + imaginary[b]! * cos
        real[b] = real[a]! - r
        imaginary[b] = imaginary[a]! - im
        real[a] = real[a]! + r
        imaginary[a] = imaginary[a]! + im
      }
    }
  }
}

const toMel = (hz: number) => 2595 * Math.log10(1 + hz / 700)
const binInfo = Array.from({ length: frameSize / 2 }, (_, bin) => {
  const hz = bin * analysisRate / frameSize
  const midi = Math.round(69 + 12 * Math.log2(hz / 440))
  const mel = toMel(hz) * (melBands + 1) / toMel(analysisRate / 2) - 1
  return { hz, pitch: hz >= 65 && hz < 4000 ? (midi % 12 + 12) % 12 : -1,
    band: Math.floor(mel), fraction: mel - Math.floor(mel) }
})
const dct = Array.from({ length: 10 }, (_, i) =>
  Array.from({ length: melBands }, (_, j) => Math.cos(Math.PI * (i + 1) * (j + 0.5) / melBands) / melBands))
const mean = (values: number[]) => values.reduce((sum, n) => sum + n, 0) / Math.max(values.length, 1)
const deviation = (values: number[], center = mean(values)) => Math.sqrt(mean(values.map(n => (n - center) ** 2)))

function measureBeat(envelopes: number[][]) {
  const centered = envelopes.map(envelope => {
    const center = mean(envelope)
    return envelope.map(value => value - center)
  })
  function correlation(lag: number) {
    let dot = 0, left = 0, right = 0
    for (const envelope of centered) for (let i = lag; i < envelope.length; i++) {
      const a = envelope[i]!, b = envelope[i - lag]!
      dot += a * b; left += a * a; right += b * b
    }
    return left && right ? dot / Math.sqrt(left * right) : 0
  }
  const framesPerMinute = 60 * analysisRate / hop
  let bestLag = 0, best = 0
  for (let lag = Math.ceil(framesPerMinute / 190); lag <= Math.floor(framesPerMinute / 60); lag++) {
    const score = correlation(lag) + 0.15 * Math.max(0, correlation(lag * 2))
    if (score > best) { best = score; bestLag = lag }
  }
  const bpm = best >= 0.16 ? framesPerMinute / bestLag : null
  const pulse = bpm === null ? Math.round(framesPerMinute / 120) : bestLag
  return { bpm, rhythm: [0.25, 0.5, 0.75, 1, 1.5, 2].map(part => correlation(Math.max(1, Math.round(pulse * part)))) }
}

export function analyzeSamples(samples: readonly Float32Array[]): AcousticFeatures | null {
  const real = new Float64Array(frameSize), imaginary = new Float64Array(frameSize)
  const magnitudes = new Float64Array(frameSize / 2)
  const chroma = Array<number>(12).fill(0)
  const spectra = Array.from({ length: 10 }, () => [] as number[])
  const envelopes: number[][] = []
  const energy: number[] = [], bass: number[] = [], presence: number[] = [], brightness: number[] = []
  const flatness: number[] = [], harmonicChange: number[] = []

  for (const sample of samples) {
    const envelope: number[] = []
    envelopes.push(envelope)
    let previous = new Float64Array(melBands), lastNotes: number[] | null = null
    for (let offset = 0; offset + frameSize <= sample.length; offset += hop) {
      let power = 0
      for (let i = 0; i < frameSize; i++) {
        const value = sample[offset + i]!
        power += value * value
        real[reversed[i]!] = value * windowCurve[i]!
      }
      const rms = Math.sqrt(power / frameSize)
      imaginary.fill(0)
      fft(real, imaginary)
      let sum = 0, low = 0, mid = 0, weighted = 0, logSum = 0
      const bands = new Float64Array(melBands)
      for (let k = 1; k < magnitudes.length; k++) {
        const amplitude = Math.hypot(real[k]!, imaginary[k]!)
        const { hz, band, fraction } = binInfo[k]!
        magnitudes[k] = amplitude
        sum += amplitude
        weighted += amplitude * hz
        logSum += Math.log(amplitude + 1e-8)
        if (hz < 160) low += amplitude
        if (hz >= 350 && hz <= 3200) mid += amplitude
        if (band >= 0 && band < melBands) bands[band] = bands[band]! + amplitude * (1 - fraction)
        if (band + 1 < melBands) bands[band + 1] = bands[band + 1]! + amplitude * fraction
      }
      const logged = bands.map(value => Math.log1p(value))
      const flux = logged.reduce((total, value, i) => total + Math.max(0, value - previous[i]!), 0)
      envelope.push(offset ? flux : 0)
      previous = logged
      if (rms < 0.001 || sum === 0) { lastNotes = null; continue }
      energy.push(Math.log10(rms))
      bass.push(low / sum)
      presence.push(mid / sum)
      brightness.push(Math.log2(1 + weighted / sum / 100))
      flatness.push(Math.exp(logSum / (magnitudes.length - 1)) / (sum / (magnitudes.length - 1)))
      dct.forEach((weights, i) => spectra[i]!.push(logged.reduce((total, value, j) => total + value * weights[j]!, 0)))
      const notes = Array<number>(12).fill(0)
      for (let k = 2; k + 1 < magnitudes.length; k++) {
        const { pitch } = binInfo[k]!
        const value = magnitudes[k]!
        if (pitch >= 0 && value > magnitudes[k - 1]! && value > magnitudes[k + 1]!) notes[pitch] = notes[pitch]! + value
      }
      const total = notes.reduce((a, b) => a + b, 0)
      if (!total) continue
      const distribution = notes.map((n, i) => { chroma[i] = chroma[i]! + n / total; return n / total })
      if (lastNotes) harmonicChange.push(distribution.reduce((d, n, i) => d + Math.abs(n - lastNotes![i]!), 0) / 2)
      lastNotes = distribution
    }
  }
  if (energy.length < 12) return null
  const pitches = chroma.reduce((sum, n) => sum + n, 0)
  const { bpm, rhythm } = measureBeat(envelopes)
  const onsets = envelopes.flat()
  const threshold = mean(onsets) + deviation(onsets)
  return { bpm, rhythm, chroma: chroma.map(n => pitches ? n / pitches : 0),
    timbre: [...spectra.map(mean), ...spectra.map(values => deviation(values))],
    texture: [mean(energy), deviation(energy), mean(bass), deviation(bass), mean(presence), mean(brightness),
      mean(flatness), mean(harmonicChange), onsets.filter(value => value > threshold).length / onsets.length] }
}
