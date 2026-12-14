import type { Track } from '../types/track'

export function normalized(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[’'ʼ]/g, '')
    .replace(/\p{Script=Latin}/gu, letter => letter.normalize('NFD').replace(/\p{M}/gu, ''))
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function titleKey(title: string) {
  const variation = /\b(?:remix|edit|cover|bootleg|mash\s?up|sped\s?up|slowed|nightcore|instrumental|karaoke|acoustic|live|demo)\b/gi
  const core = title.replace(/[\[(](?:official (?:audio|video)|lyrics?|explicit|clean|radio edit|original mix)[\])]/gi, ' ')
  const plain = core.replace(/\s*[\[(](?:feat(?:uring)?\.?|ft\.?)\s+[^\[\]()]*[\])]/gi, ' ')
    .replace(/\s+(?:feat(?:uring)?\.?|ft\.?)\s+[^[(]*/gi, match => match.match(variation)?.join(' ') ?? '')
  return normalized(plain)
}

function artists(credit: string) {
  return credit.split(/\s+(?:feat\.?|ft\.?|x|×|&|and)\s+|\s*[,;]\s*/i).map(normalized).filter(Boolean)
}

function trackCredit(track: Track) {
  const credit = typeof track.metadata.artistCredit === 'string' ? track.metadata.artistCredit : track.artist ?? ''
  const parts = track.title.split(/\s+[-–—]\s+/)
  return { credit, parts }
}

export function recordingKey(track: Track) {
  const { credit, parts } = trackCredit(track)
  const prefixed = parts.length === 2 && artists(parts[0]!).includes(artists(credit)[0] ?? '')
  const artist = artists(credit)[0]
  return artist ? JSON.stringify([artist, titleKey(prefixed ? parts[1]! : track.title)]) : ''
}

export function artistKey(track: Track) {
  return artists(trackCredit(track).credit)[0] ?? ''
}

export function compositionKey(track: Track) {
  const title = track.metadata.originalTitle
  const artist = typeof track.metadata.originalArtist === 'string' ? normalized(track.metadata.originalArtist) : artistKey(track)
  return typeof title === 'string' ? JSON.stringify([artist, titleKey(title)]) : recordingKey(track)
}

export function matchesRecording(track: Track, title: string, artist: string): number {
  const { credit, parts } = trackCredit(track)
  const wanted = artists(artist)
  const matchesCredit = (value: string) => artists(value).some(name => wanted.includes(name))
  const exact = titleKey(title)
  if (!exact || !wanted.length) return 0
  if (titleKey(track.title) === exact && matchesCredit(credit)) return 3
  if (parts.length === 2 && titleKey(parts[1]!) === exact && matchesCredit(parts[0]!)) return 2
  return 0
}

export function matchesChartRecording(track: Track, title: string, artist: string, durationMs: number) {
  if (track.durationMs === null || Math.abs(track.durationMs - durationMs) > Math.min(8000, durationMs * 0.05)) return false
  const expected = new Set(artists(artist))
  const { credit, parts } = trackCredit(track)
  const sameCredit = (value: string) => {
    const actual = new Set(artists(value))
    return expected.size > 0 && actual.size === expected.size && [...actual].every(name => expected.has(name))
  }
  const exact = titleKey(title)
  return !!exact && (titleKey(track.title) === exact && sameCredit(credit) ||
    parts.length === 2 && titleKey(parts[1]!) === exact && sameCredit(parts[0]!))
}
