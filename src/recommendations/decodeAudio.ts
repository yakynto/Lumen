import { analysisRate, analyzeSamples } from './acousticFeatures'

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
