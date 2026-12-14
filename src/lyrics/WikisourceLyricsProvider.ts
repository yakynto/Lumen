import { lyricSearchText, type LyricsCandidate } from './LyricsCandidates'
import { decodeLyricEntities } from './LyricsFormats'
import { boundedText, LyricsNetwork, type LyricsRequest } from './LyricsNetwork'
import type { LyricsTrackSignature } from './LyricsProvider'
import type { LyricsCatalog } from './LyricsProviderManager'

const origin = 'https://ru.wikisource.org/'
const exact = (value: string) => lyricSearchText(value).toLowerCase().replace(/ё/g, 'е')
  .replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/gu, ' ').trim()

interface Revision { revid?: number; slots?: { main?: { content?: string } } }
interface WikiPage { ns?: number; title?: string; revisions?: Revision[] }

export class WikisourceLyricsProvider implements LyricsCatalog {
  readonly id = 'wikisource'
  readonly name = 'Викитека'
  readonly cache = 'allowed'
  readonly prefetch = false
  private readonly network: LyricsNetwork

  constructor(request: LyricsRequest, version: string) {
    const userAgent = `Lumen/${version} (https://github.com/yakynto/Lumen)`
    this.network = new LyricsNetwork(request, { Accept: 'application/json', 'User-Agent': userAgent, 'Api-User-Agent': userAgent })
  }

  appliesTo(track: LyricsTrackSignature) {
    return /^[\p{Script=Cyrillic}\s«»"'.,?!…–—-]{3,110}$/u.test(track.title.trim()) &&
      /^[\p{Script=Cyrillic}\s.-]{4,90}$/u.test(track.artist.trim())
  }

  async search(track: LyricsTrackSignature, signal: AbortSignal): Promise<LyricsCandidate[]> {
    if (!this.appliesTo(track)) return []
    const title = lyricSearchText(track.title).replace(/[.?!…]+$/u, '').trim()
    const response = await this.json({ action: 'query', generator: 'prefixsearch', gpssearch: title, gpsnamespace: '0',
      gpslimit: '3', redirects: '1', prop: 'revisions', rvprop: 'ids|content', rvslots: 'main' }, signal)
    if (!Array.isArray(response.query?.pages)) return []
    for (const page of response.query.pages) {
      const revision = page.revisions?.[0]
      const wiki = revision?.slots?.main?.content
      if (page.ns !== 0 || !wiki || wiki.length > 48_000 || !page.title || !Number.isSafeInteger(revision?.revid)) continue
      const author = /^\|\s*АВТОР\s*=\s*\[\[([^|\]]+)(?:\|[^\]]+)?\]\]\s*\(\d{4}\s*[–—-]\s*(1[0-8]\d{2}|19[0-2]\d)\)/mu.exec(wiki)
      const published = /^\|\s*ДАТАПУБЛИКАЦИИ\s*=\s*(1[0-8]\d{2}|19[0-2]\d)\b/mu.exec(wiki)
      if (!author || !published || Number(author[2]) > 1925 || Number(published[1]) > 1925 ||
          exact(author[1]!) !== exact(track.artist) || /^\|\s*(?:ПЕРЕВОДЧИК|ПОДЗАГОЛОВОК)\s*=.*перевод/imu.test(wiki) ||
          /^\|\s*ПЕРЕВОДЧИК\s*=\s*\S/mu.test(wiki) || /\{\{(?:copyvio|copyright|копивио|несвобод)/iu.test(wiki)) continue
      const pageTitle = page.title.replace(/\s*\([^()]+\)$/, '')
      const parsed = await this.json({ action: 'parse', oldid: String(revision!.revid), prop: 'text', section: '0',
        disableeditsection: '1' }, signal)
      const html = parsed.parse?.text
      const poem = typeof html === 'string' ? /<div class="poem">\s*([\s\S]*?)<\/div>/i.exec(html)?.[1] : undefined
      const text = poem ? decodeLyricEntities(poem.replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, '')
        .replace(/<span\b[^>]*class="[^"]*(?:poem-number|poemlinenum)[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '')
        .replace(/<br\s*\/?>\n?/gi, '\n').replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
        .replace(/<[^<>]+>/g, '')).trim() : ''
      if (!text || text.length > 16_000 || text.split('\n').filter(Boolean).length < 3) continue
      if (exact(pageTitle) !== exact(title) && exact(text.split('\n')[0]!) !== exact(title)) continue
      return [{ key: `wikisource:${page.title}`, title: track.title, artist: author[1]!, album: null, durationSeconds: null,
        compositionText: true, url: new URL(`w/index.php?oldid=${revision!.revid}`, origin).href,
        credit: author[1]! + ' · Wikisource', match: { status: 'plain', text } }]
    }
    return []
  }

  private async json(params: Record<string, string>, signal: AbortSignal) {
    const url = new URL('w/api.php', origin)
    url.search = new URLSearchParams({ ...params, formatversion: '2', format: 'json', maxlag: '5' }).toString()
    const response = await this.network.get(url, signal)
    if (!response.ok) throw new Error(`Wikisource HTTP ${response.status}`)
    const data = JSON.parse(await boundedText(response, 768 * 1024)) as {
      error?: unknown; query?: { pages?: WikiPage[] }; parse?: { text?: string }
    }
    if (data.error) throw new Error('Wikisource API unavailable')
    return data
  }
}
