import type { Track } from '../types/track'
import type { AcousticFeatures } from './acousticFeatures'
import { normalized } from './recordings'

const genres: Record<string, string[]> = {
  phonk: ['phonk', 'фонк', 'drift phonk', 'brazilian phonk', 'memphis phonk', 'phonk house', 'wave phonk', 'dark phonk'],
  rock: ['rock', 'рок', 'alternative rock', 'indie rock', 'hard rock', 'progressive rock', 'psychedelic rock',
    'post rock', 'punk rock', 'punk', 'post punk', 'shoegaze', 'grunge', 'garage rock', 'pop punk'],
  metal: ['metal', 'метал', 'heavy metal', 'death metal', 'black metal', 'metalcore', 'nu metal', 'doom metal', 'thrash metal'],
  electronic: ['electronic', 'электронная музыка', 'electronica', 'edm', 'house', 'deep house', 'tech house', 'acid house',
    'progressive house', 'afro house', 'techno', 'hard techno', 'trance', 'dubstep', 'future bass', 'uk garage', 'breakbeat',
    'drum and bass', 'drum n bass', 'dnb', 'jungle', 'ambient', 'dark ambient', 'synthwave', 'darkwave', 'idm', 'hardstyle', 'downtempo'],
  'hip hop': ['hip hop', 'hiphop', 'хип хоп', 'rap', 'рэп', 'trap', 'drill', 'boom bap', 'cloud rap', 'melodic rap'],
  pop: ['pop', 'поп', 'indie pop', 'synth pop', 'synthpop', 'hyperpop', 'dream pop', 'dance pop', 'k pop', 'j pop', 'latin pop'],
  jazz: ['jazz', 'джаз', 'bebop', 'swing', 'smooth jazz', 'jazz fusion'],
  soul: ['soul', 'neo soul', 'rnb', 'r b', 'rhythm and blues', 'funk', 'disco'],
  folk: ['folk', 'фолк', 'indie folk', 'folk rock', 'country', 'bluegrass', 'chanson', 'шансон'],
  classical: ['classical', 'классика', 'baroque', 'neoclassical', 'orchestral', 'chamber music'],
  other: ['lofi', 'lo fi', 'reggae', 'dancehall', 'afrobeats', 'amapiano', 'reggaeton', 'salsa', 'bachata', 'blues', 'gospel'],
}
const canonical = new Map(Object.entries({ 'фонк': 'phonk', 'рок': 'rock', 'метал': 'metal', 'поп': 'pop',
  'электронная музыка': 'electronic', electronica: 'electronic', edm: 'electronic', hiphop: 'hip hop', 'хип хоп': 'hip hop',
  rap: 'hip hop', 'рэп': 'hip hop', 'джаз': 'jazz', 'фолк': 'folk', 'классика': 'classical', 'шансон': 'chanson',
  dnb: 'drum and bass', 'drum n bass': 'drum and bass', 'lo fi': 'lofi', 'r b': 'rnb', synthpop: 'synth pop' }))
const descriptors = ['dark', 'chill', 'melancholic', 'sad', 'uplifting', 'happy', 'dreamy', 'atmospheric', 'aggressive',
  'energetic', 'mellow', 'cinematic', 'euphoric', 'nostalgic', 'hypnotic', 'acoustic', 'guitar', 'piano', 'synth', 'strings',
  'cowbell', 'heavy bass', 'sub bass', '808', 'distorted bass', 'bass boosted', 'instrumental', 'vocal', 'female vocal',
  'male vocal', 'vocal chops', 'screamo', 'spoken word', 'half time', 'breaks', 'syncopated', 'minimal', 'lofi', 'distorted',
  'reverb', 'тёмный', 'меланхоличный', 'атмосферный', 'энергичный', 'гитара', 'пианино', 'инструментал', 'вокал']
const descriptorAliases = new Map(Object.entries({ 'темный': 'dark', 'меланхоличный': 'melancholic', 'атмосферный': 'atmospheric',
  'энергичный': 'energetic', 'гитара': 'guitar', 'пианино': 'piano', 'инструментал': 'instrumental', 'вокал': 'vocal' }))

export interface MusicFeatures {
  genres: string[]
  families: string[]
  tags: string[]
  bpm: number | null
  acoustic: AcousticFeatures | null
}

const field = (value: unknown) => typeof value === 'string' ? value.slice(0, 2048) : ''
const phrase = (haystack: string, needle: string) => (' ' + haystack + ' ').includes(' ' + needle + ' ')

export function musicFeatures(track: Track, acoustic: AcousticFeatures | null = null): MusicFeatures {
  const metadata = track.metadata
  const explicitGenre = field(metadata.genre)
  const terms = [explicitGenre, ...['tags', 'mood', 'instruments', 'vocals', 'rhythm', 'energy', 'atmosphere', 'bass', 'timbre']
    .map(key => field(metadata[key]))].map(normalized)
  const found = new Set<string>()
  const families = new Set<string>()
  for (const [family, names] of Object.entries(genres)) {
    const matches = names.filter(name => terms.some(term => phrase(term, name)))
    if (!matches.length) continue
    for (const name of matches) {
      const key = canonical.get(name) ?? name
      if (key === family && matches.some(other => (canonical.get(other) ?? other) !== family)) continue
      if (!matches.some(other => other !== name && phrase(other, name))) found.add(key)
    }
    if (family !== 'other') families.add(family)
  }
  // A specific subgenre takes precedence over a family word nested inside it.
  if (families.has('phonk')) {
    if (![...found].some(name => !name.includes('phonk') && genres.electronic!.includes(name))) families.delete('electronic')
    if (![...found].some(name => !name.includes('phonk') && genres['hip hop']!.includes(name))) families.delete('hip hop')
    if ([...found].some(name => name.includes('phonk') && name !== 'phonk')) found.delete('phonk')
    if (!families.has('electronic')) found.delete('house')
  }
  if (families.has('folk') && found.has('folk rock')) found.delete('rock')
  if (families.has('pop') && found.has('pop punk')) found.delete('punk')
  if (!found.size) for (const input of explicitGenre.split(/[,;/]/).map(normalized)) {
    if (input.length >= 3 && input.length <= 32 && !['music', 'музыка', 'other', 'unknown', 'none', 'various', 'all'].includes(input)) found.add(input)
  }
  const tags = descriptors.map(normalized).filter(tag => terms.some(term => phrase(term, tag)))
    .map(tag => descriptorAliases.get(tag) ?? tag)
  const n = typeof metadata.bpm === 'number' ? metadata.bpm : Number(field(metadata.bpm))
  return { genres: [...found], families: [...families], tags: [...new Set(tags)],
    bpm: acoustic?.bpm ?? (n >= 40 && n <= 250 ? n : null), acoustic }
}

const average = (values: number[]) => values.reduce((sum, n) => sum + n, 0) / values.length

function cosine(left: number[], right: number[]) {
  const norm = Math.hypot(...left) * Math.hypot(...right)
  return norm > 0 ? Math.max(0, left.reduce((dot, x, i) => dot + x * right[i]!, 0) / norm) : 0
}

function tempo(left: number, right: number) {
  const ratio = Math.abs(Math.log2(left / right))
  return Math.exp(-6 * Math.min(ratio, Math.abs(ratio - 1) + 0.045))
}

function acousticScore(a: AcousticFeatures, b: AcousticFeatures) {
  const distance = (left: number[], right: number[], scales: number[]) => Math.sqrt(average(left.map((x, i) =>
    ((x - right[i]!) / scales[i % scales.length]!) ** 2)))
  const spectrum = Math.exp(-distance(a.timbre, b.timbre, [0.55]))
  const texture = Math.exp(-distance(a.texture, b.texture, [0.55, 0.3, 0.32, 0.24, 0.34, 1.25, 0.24, 0.35, 0.25]))
  const harmonic = Math.max(...a.chroma.map((_, shift) => cosine(a.chroma.map(n => n - 1 / 12),
    b.chroma.map((_, i) => b.chroma[(i + shift) % 12]! - 1 / 12))))
  const rhythm = Math.exp(-distance(a.rhythm, b.rhythm, [0.40]))
  const pulse = a.bpm && b.bpm ? tempo(a.bpm, b.bpm) : rhythm
  return 0.31 * spectrum + 0.29 * texture + 0.16 * harmonic + 0.12 * rhythm + 0.12 * pulse
}

export class TrackSimilarityService {
  compare(a: MusicFeatures, b: MusicFeatures): number {
    const matchingGenres = a.genres.some(genre => b.genres.includes(genre))
    const family = a.families.some(name => b.families.includes(name))
    const parentGenre = family && a.families.some(name => b.families.includes(name) && (a.genres.includes(name) || b.genres.includes(name)))
    const different = a.families.length && b.families.length && !family
    const tags = a.tags.filter(tag => b.tags.includes(tag)).length
    const tagScore = tags === 0 ? 0 : tags / Math.sqrt(a.tags.length * b.tags.length)
    const pulse = a.bpm && b.bpm ? 0.10 * (tempo(a.bpm, b.bpm) - 0.35) : 0
    const metadata = (matchingGenres ? 0.64 : parentGenre ? 0.60 : family ? 0.38 : 0) + 0.24 * tagScore + pulse
    if (a.acoustic && b.acoustic) {
      const sound = acousticScore(a.acoustic, b.acoustic)
      if (sound < 0.55) return Math.min(metadata, 0.49)
      return matchingGenres ? 0.75 * sound + 0.25 * Math.min(1, metadata + 0.22) :
        Math.max(0, sound + (family ? 0.02 : different ? -0.16 : -0.05))
    }
    if (different && !matchingGenres) return 0
    return matchingGenres || family ? Math.min(1, metadata) : tags >= 3 ? 0.54 + 0.15 * tagScore + pulse : 0
  }
}
