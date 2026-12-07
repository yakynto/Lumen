import { setImmediate } from 'node:timers/promises'
import { artistKey, recordingKey } from '../recommendations/recordings'
import { TrackSimilarityService } from '../recommendations/TrackSimilarityService'
import type { LibraryTrack } from '../types/library'
import { trackKey } from '../types/track'
import { topAffinity, waveMusic, type WaveAffinity, type WaveProfile } from './WaveProfile'
import type { WaveCategory } from './waveLearningConfig'

const similarity = new TrackSimilarityService()

export interface WaveChoice {
  track: LibraryTrack
  id: string
  recording: string
  artist: string
  genre: string
  last: number
  score: number
  category: WaveCategory
}

export async function rankWaveTracks(tracks: Iterable<LibraryTrack>, profile: WaveProfile, signal: AbortSignal,
  adjustment: (track: LibraryTrack) => number = () => 0, allowed: (track: LibraryTrack) => boolean = () => true) {
  const affinity = (weights: ReadonlyMap<string, WaveAffinity>) => {
    const max = topAffinity(weights, 1)[0]?.[1].weight ?? 1
    return (key: string) => Math.sqrt((weights.get(key)?.weight ?? 0) / max)
  }
  const artistAffinity = affinity(profile.artists), genreAffinity = affinity(profile.genres), tagAffinity = affinity(profile.tags)
  const bestSeed = profile.seeds[0]?.weight ?? 1
  const result: WaveChoice[] = []
  let scanned = 0
  for (const track of tracks) {
    if (scanned++ % 64 === 0) await setImmediate(undefined, { signal })
    if (!allowed(track)) continue
    const id = trackKey(track), recording = recordingKey(track), artist = artistKey(track)
    const music = waveMusic(track)
    const interaction = profile.interactions.get(id)
    const last = Math.max(interaction?.last ?? 0, profile.recordingPlays.get(recording) ?? 0)
    const match = Math.max(0, ...profile.seeds.map(seed =>
      similarity.compare(music, seed.music) * (0.65 + 0.35 * Math.sqrt(seed.weight / bestSeed))))
    const genre = Math.max(0, ...music.genres.map(genreAffinity))
    const tag = Math.max(0, ...music.tags.map(tagAffinity))
    const novelty = last ? 0 : track.favorite ? 0.16 : 0.38
    const familiarity = (track.favorite ? 0.08 : 0) + Math.min(0.08,
      0.018 * Math.log1p((interaction?.plays ?? 0) + (interaction?.playlists ?? 0) + (interaction?.ms ?? 0) / 180_000))
    const change = adjustment(track)
    const category = last || track.favorite || interaction?.playlists ? 'familiar' :
      Math.max(match, genre, tag, artistAffinity(artist)) >= 0.45 || change >= 0.12 ? 'similar' : 'experimental'
    result.push({ track, id, recording, artist, genre: music.families[0] ?? music.genres[0] ?? '', last,
      category, score: 0.3 * match + 0.2 * artistAffinity(artist) + 0.15 * genre + 0.09 * tag + novelty + familiarity + change })
  }
  return result
}
