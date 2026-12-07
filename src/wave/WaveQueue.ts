import { trackKey } from '../types/track'
import type { WaveRequest } from '../types/wave'
import type { WaveChoice } from './WaveRanking'

export const waveRepeatInterval = 180_000

export function waveQueue(request: WaveRequest, known: ReadonlyMap<string, WaveChoice>, now: number, diversity = 50) {
  const id = new Set(request.upcoming.map(trackKey))
  const recordings = new Set<string>()
  const artists: string[] = []
  const genres: string[] = []
  const last = new Map<string, number>(), lastRecording = new Map<string, number>()
  const failed = new Set(request.failed.map(trackKey))
  const current = request.current && trackKey(request.current)
  let familiarStreak = 0
  const lastUsed = (choice: WaveChoice) => Math.max(choice.last, last.get(choice.id) ?? 0, lastRecording.get(choice.recording) ?? 0)
  const discovery = (choice: WaveChoice) => !choice.track.favorite && !lastUsed(choice)

  for (const play of request.recent) {
    const key = trackKey(play.track)
    last.set(key, play.at)
    const choice = known.get(key)
    if (choice?.recording) lastRecording.set(choice.recording, play.at)
    if (play.at > now - waveRepeatInterval && key !== current) {
      artists.push(choice?.artist ?? '')
      genres.push(choice?.genre ?? '')
      familiarStreak++
    }
  }
  for (const track of request.current ? [request.current, ...request.upcoming] : request.upcoming) {
    const key = trackKey(track)
    id.add(key)
    const choice = known.get(key)
    if (choice?.recording) recordings.add(choice.recording)
    artists.push(choice?.artist ?? '')
    genres.push(choice?.genre ?? '')
    familiarStreak = key !== current && choice && discovery(choice) ? 0 : familiarStreak + 1
  }

  const eligible = (choice: WaveChoice) => !id.has(choice.id) && !failed.has(choice.id) && !recordings.has(choice.recording) &&
    lastUsed(choice) <= now - waveRepeatInterval
  const allowed = (choice: WaveChoice) => eligible(choice) &&
    !(choice.artist && artists.at(-1) === choice.artist && artists.at(-2) === choice.artist)
  const score = (choice: WaveChoice) => {
    const artistRepeats = choice.artist ? artists.slice(-6).filter(artist => artist === choice.artist).length : 0
    const genreRepeats = choice.genre ? genres.slice(-6).filter(genre => genre === choice.genre).length : 0
    const played = lastUsed(choice)
    const penalty = played ? 0.22 * Math.exp(-Math.max(0, now - played) / 3_600_000) : 0
    const variety = 0.35 + diversity * 0.013
    return choice.score - variety * (0.14 * artistRepeats + 0.035 * genreRepeats) - penalty
  }
  const add = (choice: WaveChoice) => {
    id.add(choice.id)
    if (choice.recording) recordings.add(choice.recording)
    artists.push(choice.artist)
    genres.push(choice.genre)
    familiarStreak = discovery(choice) ? 0 : familiarStreak + 1
  }
  return { eligible, allowed, score, add, discovery, unheard: (choice: WaveChoice) => !lastUsed(choice),
    needsDiscovery: () => familiarStreak >= 2 }
}
