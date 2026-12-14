import { lyricSearchText, type LyricsCandidate } from './LyricsCandidates'
import { decodeLyricEntities } from './LyricsFormats'
import { boundedText, LyricsNetwork, type LyricsRequest } from './LyricsNetwork'
import type { LyricsTrackSignature } from './LyricsProvider'
import type { LyricsCatalog } from './LyricsProviderManager'

const origin = 'https://openhymnal.org/'
const filename = /^[A-Za-z0-9][A-Za-z0-9._~%'-]{0,180}\.html$/
const normalized = (value: string) => lyricSearchText(decodeLyricEntities(value)).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export class OpenHymnalProvider implements LyricsCatalog {
  readonly id = 'openhymnal'
  readonly name = 'The Open Hymnal'
  readonly cache = 'allowed'
  readonly prefetch = true
  private readonly network: LyricsNetwork
  private index?: { expires: number; paths: Map<string, string[]> }

  constructor(request: LyricsRequest, version: string) {
    this.network = new LyricsNetwork(request, { Accept: 'text/html', 'User-Agent': `Lumen/${version} (https://github.com/yakynto/Lumen)` })
  }

  appliesTo(track: LyricsTrackSignature) {
    return /^[\p{Script=Latin}\p{N}\s'"().,!&?–—-]{1,120}$/u.test(track.title)
  }

  async search(track: LyricsTrackSignature, signal: AbortSignal) {
    if (!this.appliesTo(track)) return []
    const paths = await this.paths(signal)
    const files = paths.get(normalized(track.title)) ?? []
    const results: LyricsCandidate[] = []
    for (const file of files.slice(0, 3)) {
      const url = new URL('Lyrics/' + file, origin)
      const response = await this.network.get(url, signal)
      if (response.status === 404) continue
      if (!response.ok) throw new Error(`Open Hymnal HTTP ${response.status}`)
      const html = await boundedText(response, 128 * 1024)
      const title = /<h3>([^<]+)<\/h3>/i.exec(html)?.[1]
      const credit = /<p>\s*<i>(Words:[\s\S]*?)<\/i>\s*<\/p>/i.exec(html)?.[1]
      const writer = credit && /^Words:\s*([^,<]+),\s*((?:1[0-8]\d{2}|1900))\b/i.exec(credit)
      // Only accept old, un-translated original words marked public domain by the publisher.
      if (!title || !credit || !writer || !/(?:^|<br\s*\/?>)\s*copyright:\s*public domain\./i.test(credit) ||
        /translat|adapt|arrang(?:ed|ement)\s+(?:the\s+)?(?:text|words)|\b(?:19[2-9]\d|20\d\d)\b/i.test(credit.split(/<br\s*\/?>/i)[0]!) ||
        normalized(writer[1]!) !== normalized(track.artist)) continue
      const front = html.slice(html.indexOf('</h3>') + 5, html.indexOf(credit))
      const verses = [...front.matchAll(/<p>\s*(\d+\.\s+[^<][\s\S]*?)<\/p>/gi)]
        .map(match => decodeLyricEntities(match[1]!.replace(/<br\s*\/?>/gi, '\n').replace(/<[^<>]+>/g, '')).trim())
      if (!verses.length) continue
      results.push({ key: file, title: decodeLyricEntities(title), artist: decodeLyricEntities(writer[1]!.trim()),
        album: null, durationSeconds: null, compositionText: true,
        credit: decodeLyricEntities(writer[1]!) + ' · The Open Hymnal · Public domain (US)',
        url: url.href, match: { status: 'plain', text: verses.join('\n\n') } })
    }
    return results
  }

  private async paths(signal: AbortSignal) {
    if (this.index && this.index.expires > Date.now()) return this.index.paths
    const response = await this.network.get(new URL('genindex.html', origin), signal)
    if (!response.ok) throw new Error(`Open Hymnal HTTP ${response.status}`)
    const html = await boundedText(response, 2 * 1024 * 1024)
    const paths = new Map<string, string[]>()
    for (const [, file, title] of html.matchAll(/new_window\('Lyrics\/([^'<>]+)'\)">([^<]+)<\/a>/gi)) {
      if (!file || !title || !filename.test(file) || /%2f|%5c|%2e/i.test(file)) continue
      const key = normalized(title)
      const values = paths.get(key) ?? []
      paths.set(key, [...values, file])
    }
    if (!paths.size) throw new Error('Open Hymnal index is empty')
    this.index = { paths, expires: Date.now() + 24 * 60 * 60_000 }
    return paths
  }
}
