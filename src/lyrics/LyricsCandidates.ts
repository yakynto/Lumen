import type { LyricsMatch, LyricsTiming } from '../types/lyrics'
import type { LyricsTrackSignature } from './LyricsProvider'

export type AvailableLyrics = Exclude<LyricsMatch, { status: 'instrumental' | 'not-found' }> | { status: 'instrumental' }

export interface LyricsCandidate {
  key: string
  title: string
  artist: string
  album: string | null
  durationSeconds: number | null
  isrc?: string
  identifiers?: Record<string, string>
  match: AvailableLyrics
  credit?: string
  url?: string
  compositionText?: boolean
}

const equivalents: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch',
  ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}
const editionPatterns = {
  slowed: /\bslowed(?:\s+down)?\b|замедлен/iu, sped: /\b(?:sped[ -]*up|speed[ -]*up|nightcore)\b|ускорен/iu,
  remix: /\b(?:re[ -]*mix|bootleg|mash[ -]*up)\b|ремикс/iu, reverb: /\breverb\b|реверб/iu,
  cover: /\bcover\b|кавер/iu, edit: /\b(?:edit|version)\b|версия/iu, extended: /\bextended\b/iu,
  live: /\blive\b|концерт/iu, acoustic: /\bacoustic\b|акустич/iu, instrumental: /\binstrumental\b|инструментал/iu,
  demo: /\bdemo\b|демо/iu, remaster: /\bremaster(?:ed)?\b|ремастер/iu, clean: /\b(?:clean|censored)\b/iu,
}

export function lyricSearchText(value: string) {
  return value.normalize('NFKC').replace(/[\p{Cf}\uFE0E\uFE0F]/gu, '').replace(/[\p{So}\p{Sk}]/gu, ' ')
    .replace(/[‘’]/gu, "'").replace(/[“”«»„]/gu, '"').replace(/\s+/gu, ' ').trim()
}

function comparable(value: string) {
  return lyricSearchText(value).toLowerCase().replace(/ё/gu, 'е').replace(/['"]/gu, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().replace(/\s+/gu, ' ')
}

export function transliterate(value: string) {
  return value.replace(/[А-ЯЁа-яё]/gu, letter => {
    const lower = letter.toLowerCase(), replacement = equivalents[lower] ?? lower
    return letter === lower ? replacement : replacement.charAt(0).toUpperCase() + replacement.slice(1)
  })
}

function latinToCyrillic(value: string) {
  const cyrillic: Record<string, string> = Object.fromEntries(Object.entries(equivalents).filter(([, letter]) => letter)
    .map(([letter, roman]) => [roman, letter]))
  Object.assign(cyrillic, { i: 'и', e: 'е', yo: 'ё', yu: 'ю', ya: 'я', zh: 'ж', sh: 'ш', kh: 'х', ts: 'ц', ch: 'ч', shch: 'щ' })
  return value.toLowerCase().replace(/shch|yo|yu|ya|zh|sh|kh|ts|ch|[a-z]/g, word => cyrillic[word] ?? word)
}

function editionsOf(value: string) {
  return Object.entries(editionPatterns).filter(([, pattern]) => pattern.test(value)).map(([edition]) => edition)
}
export function lyricsEdition(title: string) { return editionsOf(songTitle(title)).join() }

function songTitle(value: string) {
  return lyricSearchText(value).replace(/\s*\([^()]*\bprod(?:uced)?\.?\s+by\b[^()]*\)|\s+[–—-]?\s*\bprod(?:uced)?\.?\s+by\s+.+$/giu, '').trim()
}

function credits(value: string) {
  return lyricSearchText(value).replace(/^\(+|\)+$/g, '').split(/\s+(?:feat(?:uring)?\.?|ft\.?|with|x|и)\s+|\s*[,;&]\s*/iu)
    .map(comparable).filter(Boolean)
}

function trackCredits(title: string, artist: string) {
  const found = /\s*\(?\b(?:feat(?:uring)?\.?|ft\.?)\s+([^()[\]]+)\)?$/iu.exec(title)
  return { title: found ? title.slice(0, found.index) : title, artist: credits(found ? artist + ', ' + found[1] : artist) }
}

function equalText(a: string, b: string) {
  if (a === b) return true
  return /[а-яё]/iu.test(a + b) && transliterate(a) === transliterate(b)
}

function sameCredits(a: string[], b: string[]) {
  return a.length > 0 && a.length === b.length && equalText(a[0]!, b[0]!) &&
    a.slice(1).every(artist => b.slice(1).some(other => equalText(artist, other)))
}

function originalTitle(title: string) {
  return title.replace(/\s*[([]([^()[\]]+)[)\]]|\s+[–—-]\s+(.+)$/gu,
    (part, bracket: string | undefined, suffix: string | undefined) => editionsOf(bracket ?? suffix ?? '').length ? '' : part).trim()
}

export function lyricsSearchQueries(track: LyricsTrackSignature) {
  const rawTitle = songTitle(track.title)
  const title = rawTitle.replace(/^[\s"'«»「」….*~]+|[\s"'«»「」….*~]+$/gu, '').trim() || rawTitle
  const artist = lyricSearchText(track.artist)
  const translated = { title: transliterate(title), artist: transliterate(artist) }
  const credits = trackCredits(title, artist)
  const latin = !/[а-яё]/iu.test(title + artist) && /^[\p{Script=Latin}\p{N}\s'"().,!&?–—-]+$/u.test(title + artist)
  return [
    { title, artist },
    { title: credits.title, artist: credits.artist[0] ?? artist },
    { title: originalTitle(title), artist },
    translated,
    ...(latin ? [{ title: latinToCyrillic(title), artist: latinToCyrillic(artist) }] : []),
  ].filter((value, index, list) => value.title && value.artist &&
    list.findIndex(other => comparable(value.title) === comparable(other.title) &&
      comparable(value.artist) === comparable(other.artist)) === index)
}

export function evaluateLyrics(track: LyricsTrackSignature, candidate: LyricsCandidate,
  allowOriginal = true): { score: number; original?: boolean; match: AvailableLyrics } | null {
  const query = trackCredits(songTitle(track.title), track.artist)
  const result = trackCredits(songTitle(candidate.title), candidate.artist)
  const expectedTitle = comparable(query.title), title = comparable(result.title)
  const exactId = !!(track.isrc && candidate.isrc && track.isrc === candidate.isrc) ||
    Object.entries(track.identifiers ?? {}).some(([id, value]) => candidate.identifiers?.[id] === value)
  if (!sameCredits(query.artist, result.artist)) return null
  if (track.isrc && candidate.isrc && track.isrc !== candidate.isrc) return null
  const delta = track.durationSeconds && candidate.durationSeconds !== null
    ? Math.abs(track.durationSeconds - candidate.durationSeconds) : null
  const albumMatch = !track.album || !!candidate.album && equalText(comparable(track.album), comparable(candidate.album))
  const expectedEdition = editionsOf(query.title).join()
  const edition = editionsOf(result.title).join()
  if (expectedEdition !== edition || !expectedTitle || !equalText(expectedTitle, title)) {
    if (!allowOriginal || !expectedEdition || edition || !equalText(comparable(originalTitle(query.title)), title) ||
      /(?:cover|remix|live|instrumental|demo|acoustic)/.test(expectedEdition)) return null
    const match = withoutTiming(candidate.match)
    return match && { score: 60, original: true, match }
  }
  if (delta !== null && delta > 2) {
    // A matching catalog ID identifies the text but cannot verify the alignment of an edited intro.
    if (expectedEdition || !track.identifiers?.lrclib || track.identifiers.lrclib !== candidate.identifiers?.lrclib ||
      delta > Math.min(3, track.durationSeconds * 0.02)) return null
    const match = withoutTiming(candidate.match)
    return match && { score: 85, match }
  }
  if (candidate.compositionText && candidate.match.status === 'plain' && !expectedEdition) return { score: 86, match: candidate.match }
  if (!albumMatch && (!exactId && (delta === null || delta > 1 || candidate.match.status === 'instrumental'))) return null
  if ((delta === null && !exactId || !albumMatch && !exactId) && candidate.match.status !== 'plain') {
    const match = withoutTiming(candidate.match)
    return match && { score: 84, match }
  }
  return { score: exactId ? 100 : albumMatch ? (delta === null ? 86 : expectedTitle === title ? 97 : 93) : 84, match: candidate.match }
}

export function withoutTiming(match: AvailableLyrics): Extract<LyricsMatch, { status: 'plain' }> | null {
  if (match.status === 'plain') return match
  if (match.status !== 'synced') return null
  const text = match.lines.map(line => line.text).filter(Boolean).join('\n')
  return text ? { status: 'plain', text } : null
}

export function timingOf(match: AvailableLyrics): LyricsTiming {
  if (match.status !== 'synced') return match.status
  if (match.lines.some(line => line.syllables && line.words?.length)) return 'syllable'
  return match.lines.some(line => line.words?.length) ? 'word' : 'line'
}
