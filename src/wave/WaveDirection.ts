import { artistKey, normalized, recordingKey } from '../recommendations/recordings'
import { TrackSimilarityService } from '../recommendations/TrackSimilarityService'
import { trackLanguage } from '../recommendations/trackLanguage'
import { trackKey, type Track } from '../types/track'
import type { WaveSeed, WaveSettings } from '../types/wave'
import { waveMusic } from './WaveProfile'

// Terms are matched against provider tags and metadata. No mood is inferred from a title.
const moods = {
  calm: { query: 'chill', terms: ['calm', 'chill', 'relaxing', 'mellow', 'спокойное', 'расслабляющее'] },
  sad: { query: 'melancholic', terms: ['sad', 'melancholic', 'sorrow', 'грустное', 'меланхоличный'] },
  dark: { query: 'dark', terms: ['dark', 'dark ambient', 'darkwave', 'мрачное', 'темный'] },
  energetic: { query: 'energetic', terms: ['energetic', 'uptempo', 'high energy', 'энергичное', 'энергичный'] },
  happy: { query: 'uplifting', terms: ['happy', 'uplifting', 'joyful', 'cheerful', 'веселое', 'радостное'] },
  aggressive: { query: 'aggressive', terms: ['aggressive', 'агрессивное', 'агрессивный'] },
  atmospheric: { query: 'atmospheric', terms: ['atmospheric', 'ethereal', 'dreamy', 'атмосферное', 'атмосферный'] },
}
const languageNames = new Intl.DisplayNames('en', { type: 'language', fallback: 'none' })

export function matchesWaveSettings(track: Track, settings: WaveSettings) {
  if (settings.source !== 'all' && track.providerId !== settings.source) return false
  if (settings.language !== 'any') {
    const language = trackLanguage(track)
    if (!language || language.source === 'title' || !languageNames.of(language.code)) return false
    if (settings.language === 'other' ? ['ru', 'en'].includes(language.code) : language.code !== settings.language) return false
  }
  if (settings.genres.length || settings.mood !== 'any') {
    const music = waveMusic(track)
    if (settings.genres.length && !settings.genres.some(genre => music.genres.includes(genre) || music.families.includes(genre))) return false
    if (settings.mood !== 'any') {
      const source = [track.metadata.mood, track.metadata.genre, track.metadata.tags]
        .flatMap(value => typeof value === 'string' ? [normalized(value)] : [])
      if (!moods[settings.mood].terms.some(term => music.tags.includes(term) || source.some(value => (' ' + value + ' ').includes(' ' + term + ' ')))) return false
    }
  }
  return true
}

export function waveDirection(kind: WaveSeed['kind'], tracks: readonly Track[]) {
  const similarity = new TrackSimilarityService()
  const items = tracks.slice(0, 40).map(track => ({ id: trackKey(track), recording: recordingKey(track),
    artist: artistKey(track), music: waveMusic(track), name: typeof track.metadata.artistCredit === 'string' ?
      track.metadata.artistCredit : track.artist }))
  const terms = [...new Set([...items.flatMap(item => item.music.genres), ...items.flatMap(item => item.name ? [item.name] : []),
    ...items.flatMap(item => item.music.tags)])].slice(0, 12)
  if (kind === 'artist' && items[0]?.name) terms.unshift(items[0].name)
  return {
    terms,
    affinity(track: Track) {
      const artist = artistKey(track), id = trackKey(track), recording = recordingKey(track), music = waveMusic(track)
      return items.reduce((best, item) => {
        const same = id === item.id || (!!recording && recording === item.recording)
        const byArtist = !!artist && item.artist === artist
        const genres = music.genres.some(genre => item.music.genres.includes(genre))
        const tags = music.tags.some(tag => item.music.tags.includes(tag))
        const score = kind === 'track' && same ? 0.9 : byArtist ? 0.86 : genres && tags ? 0.78 :
          Math.max(same ? 0.58 : 0, genres ? 0.60 : tags ? 0.46 : 0, similarity.compare(music, item.music))
        return Math.max(best, score)
      }, 0)
    },
  }
}

export type WaveDirection = ReturnType<typeof waveDirection>

export function waveSearchTerms(settings: WaveSettings, direction?: WaveDirection) {
  const mood = settings.mood === 'any' ? '' : moods[settings.mood].query
  const terms = direction?.terms ?? []
  return [...(mood ? terms.slice(0, 3).map(term => term + ' ' + mood) : []),
    ...settings.genres.map(genre => [genre, mood].filter(Boolean).join(' ')), ...terms, mood]
    .filter(Boolean)
}

export function waveBalance(settings: WaveSettings) {
  const { familiar, similar, experimental } = settings.balance
  const focus = settings.familiarity === 'favorites' ? [4, 1, 0.5] :
    settings.familiarity === 'similar' ? [0.1, 4, 0.5] : settings.familiarity === 'new' ? [0, 2, 1] : [1, 1, 1]
  const a = familiar * focus[0]!, b = similar * focus[1]!, c = experimental * focus[2]!
  const total = a + b + c
  if (!total) return { familiar: 0, similar: 0.7, experimental: 0.3 }
  return { familiar: a / total, similar: b / total, experimental: c / total }
}
