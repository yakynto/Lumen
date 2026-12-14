import { setTimeout as delay } from 'node:timers/promises'
import { boundedText, type LyricsRequest } from '../lyrics/LyricsNetwork'
import { lyricsEdition, transliterate } from '../lyrics/LyricsCandidates'
import type { MetadataSource, RecordingInfo } from '../types/metadata'
import { baseTitle, cleanIsrc, type RecordingQuery } from './matching'

export interface MetadataProvider {
  readonly id: MetadataSource
  search(query: RecordingQuery, signal: AbortSignal): Promise<RecordingInfo[]>
  enrich?(row: RecordingInfo, signal: AbortSignal): Promise<Partial<RecordingInfo>>
}

// Reserve each request start (including the Lyrics clients) rather than one slot per track.
export function meteredRequest(request: LyricsRequest): LyricsRequest {
  const limits = new Map([['musicbrainz.org', 1100], ['itunes.apple.com', 3200],
    ['lrclib.net', 750], ['www.wikidata.org', 1100]])
  const starts = new Map<string, number>()
  const cooldown = new Map<string, number>()
  return async (url, options) => {
    const host = new URL(url).hostname
    const interval = limits.get(host)
    if (!interval) return request(url, options)
    for (;;) {
      options.signal?.throwIfAborted()
      if (Date.now() < (cooldown.get(host) ?? 0)) throw new Error('Source cooling down')
      const wait = (starts.get(host) ?? 0) - Date.now()
      if (wait <= 0) break
      await delay(wait, null, options.signal ? { signal: options.signal } : {})
    }
    starts.set(host, Date.now() + interval)
    const response = await request(url, options)
    if ([429, 503].includes(response.status)) {
      const after = response.headers.get('Retry-After')?.trim() ?? ''
      const until = /^\d+$/.test(after) ? Date.now() + Number(after) * 1000 : Date.parse(after)
      cooldown.set(host, Number.isFinite(until) ? Math.max(Date.now() + interval, until) : Date.now() + 30_000)
    }
    return response
  }
}

type Data = Record<string, unknown>
const object = (v: unknown): Data => v && typeof v === 'object' && !Array.isArray(v) ? v as Data : {}
const array = (v: unknown): Data[] => Array.isArray(v) ? v.slice(0, 60).map(object) : []
const text = (value: unknown) => typeof value === 'string' && value.length <= 512 ? value.trim() : ''
const yearOf = (value: unknown) => /^\d{4}/.exec(text(value))?.[0]
const numberId = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : ''
const uuid = (value: unknown) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(text(value)) ? text(value) : ''
function recording(source: MetadataSource, id: string, name: string, title: string, ms: unknown, album = '') {
  if (!id || !name || !title) return null
  const [artist, ...guests] = name.split(/\s+(?:feat(?:uring)?\.?|ft\.?|x|х|&)\s+|\s*;\s*/iu)
  if (!artist) return null
  const row: RecordingInfo = { artist, title, original: baseTitle(title), ids: { [source]: id } }
  if (guests.length) row.guests = guests
  if (album) row.album = album
  if (typeof ms === 'number' && ms > 0 && ms < 86_400_000) row.durationMs = Math.round(ms)
  return row
}

abstract class JsonProvider {
  constructor(private readonly request: LyricsRequest, private readonly version: string) {}
  protected async get(endpoint: string, params: Record<string, string>, signal: AbortSignal) {
    const url = new URL(endpoint)
    url.search = new URLSearchParams(params).toString()
    const client = 'Lumen/' + this.version + ' (https://github.com/yakynto/Lumen)'
    const response = await this.request(url.href, { signal: AbortSignal.any([signal, AbortSignal.timeout(8500)]),
      redirect: 'error', credentials: 'omit', cache: 'no-store', headers: { Accept: 'application/json',
        'User-Agent': client, ...(url.hostname === 'lrclib.net' ? { 'Lrclib-Client': client } : {}) } })
    if (response.status === 404) return []
    if (!response.ok) throw new Error('Metadata HTTP ' + response.status)
    return JSON.parse(await boundedText(response, 2 * 1024 * 1024)) as unknown
  }
}

export class ITunesMetadata extends JsonProvider implements MetadataProvider {
  readonly id = 'itunes'
  async search(q: RecordingQuery, signal: AbortSignal) {
    const response = await this.get('https://itunes.apple.com/search', {
      term: [q.artist, q.title].filter(Boolean).join(' ').slice(0, 230), entity: 'song', limit: '20',
    }, signal)
    return array(object(response).results).flatMap(item => {
      const row = recording(this.id, numberId(item.trackId), text(item.artistName), text(item.trackName),
        item.trackTimeMillis, text(item.collectionName))
      if (!row || item.kind !== 'song') return []
      const year = yearOf(item.releaseDate)
      if (year) row.year = year
      if (text(item.primaryGenreName)) row.genre = text(item.primaryGenreName)
      if (/^https:\/\/music\.apple\.com\//.test(text(item.trackViewUrl))) row.link = text(item.trackViewUrl)
      return [row]
    })
  }
}

export class LrclibMetadata extends JsonProvider implements MetadataProvider {
  readonly id = 'lrclib'
  async search(q: RecordingQuery, signal: AbortSignal) {
    const response = await this.get('https://lrclib.net/api/v2/search', {
      track_name: q.title.slice(0, 240), ...(q.artist ? { artist_name: q.artist.slice(0, 180) } : {}),
    }, signal)
    if (!Array.isArray(response)) throw new Error('Unexpected LRCLIB response')
    return array(response).flatMap(item => recording(this.id, numberId(item.id), text(item.artistName),
      text(item.trackName), typeof item.duration === 'number' ? item.duration * 1000 : null, text(item.albumName)) ?? [])
  }
}

export class MusicBrainzMetadata extends JsonProvider implements MetadataProvider {
  readonly id = 'musicbrainz'
  async search(q: RecordingQuery, signal: AbortSignal) {
    const quote = (s: string) => '"' + s.slice(0, 160).replace(/["\\]/g, ' ') + '"'
    const term = (s: string) => transliterate(s) === s ? quote(s) : '(' + quote(s) + ' OR ' + quote(transliterate(s)) + ')'
    const query = q.isrc ? 'isrc:' + q.isrc : (q.artist ? 'artist:' + term(q.artist) + ' AND ' : '') +
      'recording:' + term(q.original) + (q.durationMs && !q.edition ?
        ' AND dur:[' + Math.max(0, q.durationMs - 4500) + ' TO ' + (q.durationMs + 4500) + ']' : '')
    const data = await this.get('https://musicbrainz.org/ws/2/recording', { query, fmt: 'json', limit: '12' }, signal)
    return array(object(data).recordings).flatMap(item => {
      const credits = array(item['artist-credit'])
      const artist = object(credits[0]?.artist)
      const release = array(item.releases).find(r => q.album && r.title === q.album) ??
        array(item.releases).find(r => object(r['release-group'])['primary-type'] === 'Album')
      const title = text(item.title)
      const note = text(item.disambiguation)
      const row = recording(this.id, uuid(item.id), text(artist.name) || text(credits[0]?.name),
        note && lyricsEdition(note) && !lyricsEdition(title) ? title + ' (' + note + ')' : title, item.length, text(release?.title))
      if (!row || !title || item.video === true) return []
      row.link = 'https://musicbrainz.org/recording/' + row.ids.musicbrainz
      row.aliases = [text(credits[0]?.name), ...array(artist.aliases).map(a => text(a.name))].filter(Boolean).slice(0, 24)
      if (credits.length > 1) row.guests = credits.slice(1).map(c => text(c.name)).filter(Boolean)
      const year = yearOf(item['first-release-date'])
      if (year) row.year = year
      const isrcs = Array.isArray(item.isrcs) ? item.isrcs.map(cleanIsrc).filter(Boolean) : []
      if (q.isrc && isrcs.includes(q.isrc)) row.isrc = q.isrc
      else if (isrcs.length === 1) row.isrc = isrcs[0]!
      return [row]
    })
  }
  async enrich(row: RecordingInfo, signal: AbortSignal) {
    const id = uuid(row.ids.musicbrainz)
    if (!id) return {}
    const data = object(await this.get('https://musicbrainz.org/ws/2/recording/' + id, {
      inc: 'artist-rels+work-rels+work-level-rels+recording-rels', fmt: 'json',
    }, signal))
    if (data.id !== id) return {}
    const relations = array(data.relations)
    const works = relations.flatMap(r => array(object(r.work).relations))
    const names = (values: Data[], types: string[]) => [...new Set(values.filter(r => types.includes(text(r.type)))
      .map(r => text(object(r.artist).name)).filter(Boolean))].join(', ')
    const writer = names(works, ['composer', 'lyricist', 'writer'])
    const producer = names(relations, ['producer'])
    const remixer = names(relations, ['remixer'])
    const original = relations.find(r => r.type === 'remix' && r.direction === 'forward')
    const recordingId = uuid(object(original?.recording).id)
    return { ...(recordingId ? { originalLink: 'https://musicbrainz.org/recording/' + recordingId } : {}),
      ...(writer ? { writer } : {}), ...(producer ? { producer } : {}), ...(remixer ? { remixer } : {}),
      ...(original && text(object(original.recording).title) ? { original: text(object(original.recording).title) } : {}) }
  }
}

const wikidata = 'https://www.wikidata.org/w/api.php'
const values = (entity: Data, property: string) => array(object(entity.claims)[property])
  .filter(claim => claim.rank !== 'deprecated').map(claim => object(object(claim.mainsnak).datavalue).value)
function labels(entity: Data) {
  return [...new Set([...Object.values(object(entity.labels)).map(label => text(object(label).value)),
    ...Object.values(object(entity.aliases)).flatMap(group => array(group).map(alias => text(alias.value)))].filter(Boolean))]
}

export class WikidataMetadata extends JsonProvider implements MetadataProvider {
  readonly id = 'wikidata'
  private async entities(ids: string[], claims: boolean, signal: AbortSignal) {
    if (!ids.length) return {}
    const response = object(await this.get(wikidata, { action: 'wbgetentities', ids: ids.slice(0, 20).join('|'),
      props: 'labels|aliases' + (claims ? '|claims' : ''), languages: 'mul|ru|en', format: 'json', maxlag: '5' }, signal))
    if (response.error) throw new Error('Wikidata unavailable')
    return object(response.entities)
  }
  async search(q: RecordingQuery, signal: AbortSignal) {
    const data = object(await this.get(wikidata, { action: 'wbsearchentities', search: q.original.slice(0, 160),
      language: /[а-яё]/iu.test(q.original) ? 'ru' : 'en', limit: '8', format: 'json', maxlag: '5' }, signal))
    if (data.error) throw new Error('Wikidata unavailable')
    const ids = array(data.search).map(r => text(r.id)).filter(id => /^Q\d+$/.test(id))
    const songs = await this.entities(ids, true, signal)
    const people = (song: Data) => values(song, 'P175').map(v => text(object(v).id)).filter(id => /^Q\d+$/.test(id))
    const artists = await this.entities([...new Set(ids.flatMap(id => people(object(songs[id]))))], false, signal)
    return ids.flatMap(id => {
      const song = object(songs[id])
      const performers = people(song).map(key => labels(object(artists[key])))
      const titles = labels(song)
      const length = object(values(song, 'P2047')[0])
      const unit = text(length.unit).split('/').pop()
      const duration = Number(length.amount) * (unit === 'Q11574' ? 1000 : unit === 'Q7727' ? 60000 : 0)
      const row = recording(this.id, id, performers[0]?.[0] ?? '', titles[0] ?? '', duration)
      if (!row) return []
      row.aliases = performers[0]!.slice(1)
      row.guests = performers.slice(1).flatMap(names => names[0] ?? [])
      row.titles = titles.slice(1)
      row.link = 'https://www.wikidata.org/wiki/' + id
      const isrc = cleanIsrc(values(song, 'P1243')[0])
      if (isrc) row.isrc = isrc
      return [row]
    })
  }
}
