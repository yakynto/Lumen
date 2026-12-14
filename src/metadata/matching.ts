import { lyricsEdition, lyricSearchText, transliterate } from '../lyrics/LyricsCandidates'
import { normalized } from '../recommendations/recordings'
import type { Track } from '../types/track'
import type { MetadataCandidate, RecordingInfo } from '../types/metadata'

export const cleanIsrc = (value: unknown) => {
  const id = typeof value === 'string' ? value.toUpperCase().replace(/[-\s]/g, '') : ''
  return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(id) ? id : ''
}
const key = (s: string) => transliterate(normalized(s))
const same = (a: string, b: string) => !!key(a) && key(a) === key(b)
const tidy = (s: string) => lyricSearchText(s).replace(/^[\s*~「『«"“]+|[\s*~」』»"”]+$/gu, '').trim()
const splitCredits = (s: string) => s.split(/\s+(?:feat(?:uring)?\.?|ft\.?|x|х|×|&)\s+|\s*[,;]\s*/iu).map(tidy).filter(Boolean)
const annotation = /\s*[(\[]([^()\[\]]+)[)\]]/gu
export function baseTitle(title: string) {
  return tidy(title.replace(annotation, (part, note: string) => lyricsEdition(note) ? '' : part)
    .replace(/\s+[-–—]\s+(.+)$/u, (part, note: string) => lyricsEdition(note) ? '' : part)
    .replace(/\s+(?:slowed(?:\s*\+?\s*reverb)?|sped[ -]*up|nightcore|remix|cover)$/iu, '')) || title
}

export function parseRecording(track: Track) {
  const read = (field: string) => typeof track.metadata[field] === 'string' ? String(track.metadata[field]).trim() : ''
  const publisher = read('artistCredit') || (track.providerId === 'local' ? track.artist ?? '' : '')
  const uploader = track.providerId === 'soundcloud' ? read('uploader') || track.artist || '' : ''
  const description = read('description')
  const role = (pattern: RegExp) => pattern.exec(description)?.[1]?.trim().slice(0, 160) ?? ''
  const stated = role(/^\s*(?:artist|performer|исполнитель|артист)\s*[:=]\s*([^\r\n<>]+)/imu)
  let producer = role(/^\s*(?:producer|prod\.? by|продюсер)\s*[:=]\s*([^\r\n<>]+)/imu)
  let title = tidy(track.title.replace(/[►▶✧✦]/gu, ' '))
    .replace(/\s*[(\[]?\s*\bprod(?:uced)?\.?\s+(?:by\s+)?([^()[\]]+)[)\]]?/iu, (_, name: string) => {
      producer = tidy(name)
      return ' '
    }).replace(/\s*[(\[]official (?:audio|video|music video)[)\]]/giu, '').trim()
  const prefix = /^(.+?)(?:\s+[-–—−|/]\s+|\s*(?:—|–|::|｜|•|→|»|\/\/)\s*|\s*:\s+)(.+)$/u.exec(title)
  let credit = ''
  if (prefix && !/^(?:slowed|reverb|sped[ -]*up|remix|cover|live|extended|nightcore|edit)\b/i.test(prefix[2]!)) {
    credit = tidy(prefix[1]!)
    title = tidy(prefix[2]!)
  }
  let bracket = ''
  const guests: string[] = []
  title = title.replace(/\s*[(\[]?\s*\b(?:feat(?:uring)?\.?|ft\.?)\s+([^()[\]]+)[)\]]?/iu, (_, names: string) => {
    guests.push(...splitCredits(names))
    return ' '
  }).trim()
  const suffix = /^(.+?)\s+[(\[]([^()[\]]+)[)\]]$/u.exec(title)
  if (suffix && !credit && !lyricsEdition(suffix[2]!) && !/^\d+$/.test(suffix[2]!)) {
    bracket = tidy(suffix[2]!)
    if (!publisher || same(bracket, publisher)) title = tidy(suffix[1]!)
    else bracket = ''
  }
  const edition = lyricsEdition(title)
  const remixer = /[(\[]([^()[\]]+?)\s+(?:remix|ремикс|edit)[)\]]/iu.exec(title)?.[1] ??
    /(?:remix|ремикс)\s+by\s+([^()[\]]+)/iu.exec(title)?.[1] ?? ''
  const explicitPublisher = same(publisher, uploader) && credit ? '' : publisher
  const [artist = '', ...extra] = splitCredits(explicitPublisher || credit || stated || bracket)
  const album = track.album || read('albumTitle')
  const hints = [read('tags'), read('permalink').split('/').pop()?.replace(/-/g, ' '), description].join(' ')
  return { title, original: baseTitle(title), artist, credit, uploader, stated, publisher: explicitPublisher, bracket, edition, hints,
    guests: [...new Set([...extra, ...guests])], producer, remixer: tidy(remixer), album, genre: read('genre'),
    writer: read('writer'), durationMs: track.durationMs, isrc: cleanIsrc(read('isrc')) }
}
export type RecordingQuery = ReturnType<typeof parseRecording>

export function rankMetadata(q: RecordingQuery, rows: RecordingInfo[]): MetadataCandidate[] {
  const cache = new Map<string, string>()
  function cached(value: string) {
    const known = cache.get(value)
    if (known !== undefined) return known
    const result = key(value)
    cache.set(value, result)
    return result
  }
  const same = (a: string, b: string) => !!cached(a) && cached(a) === cached(b)
  const hints = ' ' + cached(q.hints) + ' '
  const ranked: MetadataCandidate[] = []
  for (const row of rows) {
    const evidence: string[] = []
    const exactId = !!q.isrc && q.isrc === row.isrc
    if (q.isrc && row.isrc && !exactId) continue
    const names = [row.artist, ...(row.aliases ?? [])]
    const titles = [row.title, ...(row.titles ?? [])]
    // Some uploads omit the separator. Only split a complete known artist + title pair.
    const combined = !q.artist && names.some(name => titles.some(title => same(q.title, name + ' ' + title)))
    const exactTitle = combined || titles.some(title => same(q.title, title))
    const sameVersion = exactTitle && q.edition === lyricsEdition(row.title)
    const original = titles.some(title => same(q.original, baseTitle(title)))
    if (!original && !exactTitle && !exactId) continue
    const artistKeys = new Set(names.flatMap(name => [cached(name), cached(splitCredits(name)[0] ?? '')]).filter(Boolean))
    const matchArtist = (artist: string) => artistKeys.has(cached(artist))
    const artist = combined || matchArtist(q.artist)
    const uploader = matchArtist(q.uploader)
    const hint = names.some(name => cached(name).length >= 5 && hints.includes(' ' + cached(name) + ' '))
    const delta = row.durationMs && q.durationMs ? Math.abs(row.durationMs - q.durationMs) : null
    const timing = delta !== null && delta <= 2200
    const album = !!row.album && same(q.album, row.album)
    const genre = !!row.genre && same(q.genre, row.genre)
    const support = rows.filter(other => other !== row && same(row.title, other.title) && matchArtist(other.artist) &&
      (!other.isrc || !row.isrc || row.isrc === other.isrc) &&
      (!other.durationMs || !row.durationMs || Math.abs(other.durationMs - row.durationMs) <= 2500))
    const sources = new Set([row, ...support].map(item => Object.keys(item.ids)[0]))
    const corroborated = sources.size > 1
    const conflict = (!!q.artist && !artist) || (q.publisher && q.credit && !matchArtist(splitCredits(q.credit)[0] ?? '')) ||
      q.guests.some(name => ![...(row.guests ?? []), ...splitCredits(row.artist)].some(other => same(other, name)))
    if (exactId) evidence.push('ISRC')
    if (exactTitle) evidence.push('Название')
    if (combined) evidence.push('Полная подпись записи')
    if (artist) evidence.push('Исполнитель')
    if (timing) evidence.push('Длительность')
    if (album) evidence.push('Альбом')
    if (genre) evidence.push('Жанр')
    if (hint) evidence.push('Описание, теги или ссылка')
    if (corroborated) evidence.push('Несколько баз')
    if (!sameVersion) evidence.push('Другая версия или название')
    if (conflict) evidence.push('Расхождение исполнителей')
    if (delta !== null && delta > 4500) evidence.push('Разная длительность')
    // Identifying a song and verifying the alignment of its lyrics are separate decisions.
    // A small cut on an upload can still leave an unambiguous multi-artist credit.
    const shortCut = !q.edition && q.guests.length > 0 && !!q.credit && (corroborated || hint || album) &&
      !!q.durationMs && delta !== null && !timing && delta <= Math.min(3000, q.durationMs * 0.02)
    if (shortCut && !conflict) evidence.push('Совпали участники, возможна обрезка')
    const spelling = normalized(q.artist) === normalized(row.artist) && normalized(q.title) === normalized(row.title)
    const score = Math.max(0, Math.min(100, (spelling ? 3 : 0) + (sameVersion ? 30 : 10) + (artist ? 25 : uploader ? 9 : 0) +
      (exactId ? 48 : 0) + (timing ? 22 : delta === null ? 0 : delta <= 4500 ? 8 : -22) +
      (album ? 9 : 0) + (genre ? 2 : 0) + (corroborated ? 13 : 0) + (hint ? 6 : 0) - (conflict ? 18 : 0)))
    const high = sameVersion && !conflict && (exactId && (delta === null || timing) ||
      shortCut && artist ||
      timing && (artist && (!q.bracket || corroborated || album) || corroborated && (uploader || hint || album)) ||
      delta === null && artist && !!q.publisher && corroborated && album)
    const info: MetadataCandidate = { ...row, original: baseTitle(row.title), score, evidence,
      confidence: high ? 'high' : score >= 40 || exactId ? 'medium' : 'low' }
    if (sameVersion && !conflict) {
      if (q.remixer) info.remixer = q.remixer
      if (q.producer) info.producer = q.producer
      if (q.writer) info.writer = q.writer
      if (q.isrc) info.isrc = q.isrc
      if (q.album && album) info.album = q.album
      if (artist && q.guests.length) info.guests = q.guests
      if (!combined && q.title !== row.title) info.titles = [...new Set([q.title, ...(row.titles ?? [])])]
    }
    ranked.push(info)
  }
  const weight = { high: 200, medium: 100, low: 0 }
  ranked.sort((a, b) => weight[b.confidence] - weight[a.confidence] || b.score - a.score ||
    Number(!!b.ids.musicbrainz) - Number(!!a.ids.musicbrainz) ||
    (q.durationMs ? Math.abs((a.durationMs ?? 0) - q.durationMs) - Math.abs((b.durationMs ?? 0) - q.durationMs) : 0) ||
    JSON.stringify(a.ids).localeCompare(JSON.stringify(b.ids)))
  const distinct: MetadataCandidate[] = []
  for (const item of ranked) {
    const copy = distinct.find(value => same(value.artist, item.artist) && same(value.title, item.title) &&
      (!value.isrc || !item.isrc || value.isrc === item.isrc) &&
      (!value.durationMs || !item.durationMs || Math.abs(value.durationMs - item.durationMs) <= 2200))
    if (copy) {
      if (copy.confidence === 'high' && item.confidence !== 'high') continue
      if (copy.evidence.includes('Расхождение исполнителей') !== item.evidence.includes('Расхождение исполнителей')) {
        distinct.push(item)
        continue
      }
      copy.ids = { ...item.ids, ...copy.ids }
      if (item.aliases?.length || copy.artist !== item.artist) {
        copy.aliases = [...new Set([...(copy.aliases ?? []), item.artist, ...(item.aliases ?? [])])].filter(name => name !== copy.artist)
      }
      if (item.titles?.length) copy.titles = [...new Set([...(copy.titles ?? []), ...item.titles])]
      for (const field of ['genre','year','album','link','writer','producer','remixer'] as const) {
        const value = item[field]
        if (value && !copy[field]) copy[field] = value
      }
    } else distinct.push(item)
  }
  const top = distinct[0]
  if (top?.confidence === 'high' && !q.isrc && distinct.slice(1).some(item =>
    item.confidence === 'high' && top.score - item.score < 9 && (!same(top.artist, item.artist) ||
      !!top.isrc && !!item.isrc && top.isrc !== item.isrc))) {
    for (const item of distinct) if (item.confidence === 'high') {
      item.confidence = 'medium'
      item.evidence.push('Неоднозначное совпадение')
    }
  }
  return distinct.slice(0, 10)
}
