import { analysisRate, analyzeSamples } from './acousticFeatures'
import { maxRecognitionDurationMs } from '../types/lyricsRecognition'

Object.assign(window, { analyzeLocalAudio: async () => {
  const response = await fetch('/audio', { credentials: 'omit', cache: 'no-store' })
  if (!response.ok) throw new Error('Audio input unavailable')
  const decoder = new OfflineAudioContext(1, 1, analysisRate)
  let audio: AudioBuffer
  try { audio = await decoder.decodeAudioData(await response.arrayBuffer()) }
  catch { return null }

  const length = Math.min(audio.length, 8 * analysisRate)
  const offsets = audio.length < length * 3 ? [Math.floor((audio.length - length) / 2)] :
    [0.15, 0.48, 0.77].map(part => Math.floor((audio.length - length) * part))
  const channels = Array.from({ length: audio.numberOfChannels }, (_, channel) => audio.getChannelData(channel))
  // Select the strongest channel in each window to preserve wide or antiphase mixes.
  return analyzeSamples(offsets.map(start => {
    const end = start + length
    let best = channels[0]!, power = -1
    for (const channel of channels) {
      let energy = 0
      for (let i = start; i < end; i += 16) energy += channel[i]! ** 2
      if (energy > power) { best = channel; power = energy }
    }
    return best.subarray(start, end)
  }))
} })

const sampleRate = 16_000

function wav(samples: Float32Array) {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const header = new DataView(bytes.buffer)
  header.setUint32(0, 0x52494646) // RIFF
  header.setUint32(4, bytes.length - 8, true)
  header.setUint32(8, 0x57415645) // WAVE
  header.setUint32(12, 0x666d7420) // fmt
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 1, true)
  header.setUint32(24, sampleRate, true)
  header.setUint32(28, sampleRate * 2, true)
  header.setUint16(32, 2, true)
  header.setUint16(34, 16, true)
  header.setUint32(36, 0x64617461) // data
  header.setUint32(40, bytes.length - 44, true)
  for (let i = 0; i < samples.length; i++) header.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, samples[i]! * 32768)), true)
  return bytes
}

function isolateCenter(left: Float32Array, right: Float32Array, center: Float32Array) {
  let midEnergy = 0, sideEnergy = 0
  for (let i = 0; i < center.length; i += 8) {
    midEnergy += center[i]! ** 2
    sideEnergy += ((left[i]! - right[i]!) * 0.5) ** 2
  }
  if (sideEnergy < midEnergy * 0.05 || midEnergy < sideEnergy * 0.08 || midEnergy === 0) return null
  const vocal = new Float32Array(center.length)
  let belowBand = 0, band = 0, mid = 0, side = 0
  for (let i = 0; i < center.length; i++) {
    const sample = center[i]!, difference = (left[i]! - right[i]!) * 0.5
    belowBand += (sample - belowBand) * 0.06
    band += (sample - belowBand - band) * 0.8
    mid += (sample ** 2 - mid) * 0.002
    side += (difference ** 2 - side) * 0.002
    vocal[i] = band * (0.25 + 0.75 * mid / (mid + side + 1e-8))
  }
  return wav(vocal)
}

Object.assign(window, { prepareLyricsAudio: async (isolate: boolean) => {
  const response = await fetch('/audio', { credentials: 'omit', cache: 'no-store' })
  if (!response.ok) throw new Error('Audio input unavailable')
  const audio = await new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(await response.arrayBuffer())
  if (audio.length === 0 || audio.duration * 1000 > maxRecognitionDurationMs || audio.numberOfChannels > 8) return null
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i))
  const mix = new Float32Array(audio.length)
  let bestChannel = channels[0]!, bestEnergy = 0
  for (const channel of channels) {
    let energy = 0
    for (let i = 0; i < channel.length; i++) {
      mix[i] = mix[i]! + channel[i]! / channels.length
      if (i % 16 === 0) energy += channel[i]! ** 2
    }
    if (energy > bestEnergy) { bestChannel = channel; bestEnergy = energy }
  }
  const mixedEnergy = mix.reduce((energy, sample, i) => i % 16 === 0 ? energy + sample ** 2 : energy, 0)
  return { mix: wav(mixedEnergy < bestEnergy * 0.06 ? bestChannel : mix),
    isolated: isolate && channels.length === 2 ? isolateCenter(channels[0]!, channels[1]!, mix) : null }
} })
