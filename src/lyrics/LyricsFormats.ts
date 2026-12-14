import { SaxesParser } from 'saxes'
import type { LyricsFormat, LyricsLine, LyricsMatch, LyricsWord } from '../types/lyrics'
import { parseLrc } from './lrc'

type Timed = Extract<LyricsMatch, { status: 'synced' }>
const hour = 3_600_000
export const lyricsTextLimit = 256 * 1024

// Keep measured end times and combine concurrent voices without manufacturing new cues.
export function timedLyrics(input: LyricsLine[]): Timed | null {
  const grouped: LyricsLine[] = []
  for (const line of [...input].sort((a, b) => a.timeMs - b.timeMs)) {
    const previous = grouped.at(-1)
    if (previous?.timeMs === line.timeMs) {
      if (!previous.text && line.text) grouped[grouped.length - 1] = { ...line }
      else if (line.text) previous.duet = [...(previous.duet ?? []), line]
    } else grouped.push({ ...line })
  }
  return grouped.some(line => line.text) ? { status: 'synced', lines: grouped, fileOffsetMs: 0 } : null
}

export function parseCueTime(value: string) {
  const time = /^(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)(?:[.,](\d{1,3}))?$/.exec(value.trim())
  if (!time || time[1] && Number(time[2]) > 59) return null
  const ms = (Number(time[1] ?? 0) * 3600 + Number(time[2]) * 60 + Number(time[3])) * 1000 +
    Number((time[4] ?? '').padEnd(3, '0'))
  return ms <= hour ? ms : null
}

export function decodeLyricEntities(value: string) {
  const basic: Record<string, string> = { amp: '&', lt: '<', gt: '>', apos: "'", quot: '"', nbsp: ' ', lrm: '', rlm: '' }
  return value.replace(/&(#x[a-f\d]+|#\d+|amp|lt|gt|apos|quot|nbsp|lrm|rlm);/gi, (whole, token: string) => {
    if (!token.startsWith('#')) return basic[token.toLowerCase()] ?? whole
    const value = /^#x/i.test(token) ? Number.parseInt(token.slice(2), 16) : Number(token.slice(1))
    return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : ''
  })
}

function cueText(value: string) {
  return decodeLyricEntities(value.replace(/<[^<>\n]*>/g, '')).trim()
}

function subtitleLyrics(content: string, webvtt: boolean): Timed | null {
  if (webvtt && !/^WEBVTT(?:[ \t].*)?(?:\n|$)/.test(content)) return null
  const lines: LyricsLine[] = []
  for (const block of content.split(/\n(?:[ \t]*\n)+/u)) {
    const rows = block.trim().split('\n')
    if (/^(WEBVTT|NOTE(?:\s|$)|STYLE$|REGION$)/.test(rows[0] ?? '')) continue
    const index = rows.findIndex((row, i) => i <= 1 && row.includes('-->'))
    if (index < 0) continue
    const stamps = /^(\S+)\s+-->\s+(\S+)/.exec(rows[index]!.trim())
    const start = stamps ? parseCueTime(stamps[1]!) : null
    const end = stamps ? parseCueTime(stamps[2]!) : null
    if (start === null || end === null || end <= start) continue
    const raw = rows.slice(index + 1).join('\n')
    const voice = webvtt ? /<v(?:\.[\w.-]+)?\s+([^<>]+)>/.exec(raw)?.[1] : undefined
    const text = cueText(raw)
    const pieces = webvtt ? raw.split(/<(\d[\d:.]+)>/) : [raw]
    const words: LyricsWord[] = []
    let from = start
    for (let i = 0; pieces.length > 1 && i < pieces.length; i += 2) {
      const to = i + 1 < pieces.length ? parseCueTime(pieces[i + 1]!) : end
      const label = decodeLyricEntities(pieces[i]!.replace(/<[^<>\n]*>/g, ''))
      if (to === null || to < from || to > end || to === from && label.trim()) { words.length = 0; break }
      if (label) words.push({ text: label, timeMs: from, endMs: to })
      from = to
    }
    if (text) lines.push({ text, timeMs: start, endMs: end, ...(voice ? { voice } : {}), ...(words.length ? { words } : {}) })
  }
  return timedLyrics(lines)
}

type TtmlNode = { name: string; attr: Record<string, string>; parts: Array<string | TtmlNode> }

function ttmlLyrics(content: string): Timed | null {
  let doc: TtmlNode | undefined
  const stack: TtmlNode[] = []
  let mediaClock = false
  const parser = new SaxesParser({ xmlns: true })
  parser.on('doctype', () => { throw new Error('Unsupported TTML doctype') })
  parser.on('opentag', tag => {
    if (stack.length > 32) throw new Error('TTML is too deeply nested')
    const attr: Record<string, string> = Object.create(null)
    for (const item of Object.values(tag.attributes)) {
      attr[item.local] = item.value
      if (/apple\.com\/lyric-ttml|itunes\.apple\.com\/lyric-ttml|amll/i.test(item.value) && item.uri === 'http://www.w3.org/2000/xmlns/') {
        mediaClock = true
      }
    }
    const node: TtmlNode = { name: tag.local, attr, parts: [] }
    if (!stack.length) doc = node
    else stack.at(-1)!.parts.push(node)
    stack.push(node)
  })
  parser.on('closetag', () => { stack.pop() })
  parser.on('text', value => { stack.at(-1)?.parts.push(value) })
  parser.on('cdata', value => { stack.at(-1)?.parts.push(value) })
  try { parser.write(content).close() } catch { return null }
  if (!doc || doc.name !== 'tt') return null
  const multiplier = /^(\d+) (\d+)$/.exec(doc.attr.frameRateMultiplier ?? '')
  const fps = Number(doc.attr.frameRate ?? 30) * (multiplier ? Number(multiplier[1]) / Number(multiplier[2]) : 1)
  const sub = Number(doc.attr.subFrameRate ?? 1)
  const ticks = Number(doc.attr.tickRate ?? ((doc.attr.frameRate || multiplier) ? fps * sub : 1))
  const clock = (value: string | undefined) => {
    if (!value) return null
    const unit = /^(\d+(?:\.\d+)?)(ms|s|m|h|f|t)$/.exec(value)
    const frames = /^(\d\d):([0-5]\d):([0-5]\d):(\d+)(?:\.(\d+))?$/.exec(value)
    const seconds = /^\d+(?:\.\d+)?$/.test(value) ? Number(value) * 1000 : null
    const ms = unit ? Number(unit[1]) * ({ ms: 1, s: 1000, m: 60_000, h: hour, f: 1000 / fps, t: 1000 / ticks })[unit[2] as 'ms'] :
      frames ? parseCueTime(`${frames[1]}:${frames[2]}:${frames[3]}`)! +
        (Number(frames[4]) + Number(frames[5] ?? 0) / sub) / fps * 1000 : parseCueTime(value) ?? seconds
    return ms !== null && Number.isFinite(ms) && ms >= 0 && ms <= hour ? Math.round(ms) : null
  }
  const nodes = (node: TtmlNode) => node.parts.filter((part): part is TtmlNode => typeof part !== 'string')
  const rawText = (node: TtmlNode): string => node.name === 'br' ? '\n' :
    node.parts.map(part => typeof part === 'string' ? part : rawText(part)).join('')
  const role = (node: TtmlNode) => (node.attr.role ?? '').toLowerCase().split(/\s+/)
  const clean = (value: string) => value.replace(/[\t\r ]+/g, ' ').trim()
  const supplemental = new Map<string, { translation?: string; romanization?: string }>()
  function collectSupplemental(node: TtmlNode, field?: 'translation' | 'romanization') {
    const type = node.name === 'translation' ? 'translation' : node.name === 'transliteration' ? 'romanization' : field
    const key = node.name === 'text' ? node.attr.for : undefined
    if (type && key) {
      const value = clean(rawText(node))
      const fields = supplemental.get(key) ?? {}
      if (value && !fields[type]) { fields[type] = value; supplemental.set(key, fields) }
    } else for (const child of nodes(node)) collectSupplemental(child, type)
  }
  for (const head of nodes(doc).filter(node => node.name === 'head')) collectSupplemental(head)
  const absolute = (node: TtmlNode, value: string | undefined, base: number) => {
    const time = clock(value)
    if (time === null) return null
    // AMLL/Apple Music TTML uses the media clock even on descendant spans.
    return mediaClock && /^(\d+:){1,3}\d/.test(value ?? '') && node.attr.timeContainer !== 'seq' ? time : base + time
  }
  const input: LyricsLine[] = []
  function walk(node: TtmlNode, base: number, bound: number | null, inheritedVoice?: string) {
    const start = absolute(node, node.attr.begin, base)
    const duration = clock(node.attr.dur)
    const end = absolute(node, node.attr.end, base) ?? (duration === null ? bound : (start ?? base) + duration)
    const voice = node.attr.agent ?? inheritedVoice
    if (node.name !== 'p') {
      let nextBase = start ?? base
      for (const child of nodes(node)) {
        if (child.name === 'head') continue
        walk(child, nextBase, end, voice)
        if (node.attr.timeContainer === 'seq') {
          const childEnd = absolute(child, child.attr.end, nextBase)
          const childDuration = clock(child.attr.dur)
          if (childEnd === null && childDuration === null) break
          nextBase = childEnd ?? (absolute(child, child.attr.begin, nextBase) ?? nextBase) + childDuration!
        }
      }
      return
    }
    if (start === null || start > hour || end !== null && (end > hour || end <= start)) return
    const lineStart = start
    const line: LyricsLine = { timeMs: lineStart, text: '', ...(end !== null ? { endMs: end } : {}), ...(voice ? { voice } : {}) }
    const words: LyricsWord[] = []
    function collect(part: TtmlNode | string, base: number) {
      if (typeof part === 'string') { line.text += part; return }
      const roles = role(part)
      const field = roles.some(name => /(?:^|:)(?:x-)?trans(?:lation)?$/.test(name)) ? 'translation' :
        roles.some(name => /(?:^|:)(?:x-)?(?:romanization|transliteration|roman)$/.test(name)) ? 'romanization' :
          roles.some(name => /(?:^|:)(?:x-bg|background|background-vocal)$/.test(name)) ? 'background' : null
      if (field) { line[field] = clean([line[field], rawText(part)].filter(Boolean).join('\n')); return }
      const mark = absolute(part, part.attr.begin, base)
      const length = clock(part.attr.dur)
      const finish = absolute(part, part.attr.end, base) ?? (mark !== null && length !== null ? mark + length : null)
      if (mark !== null && finish !== null && mark >= lineStart && finish > mark && finish <= (end ?? hour) &&
          !nodes(part).length && part.name === 'span') {
        const text = rawText(part)
        line.text += text
        if (text.trim()) words.push({ text, timeMs: mark, endMs: finish })
      } else if (part.name === 'br') line.text += '\n'
      else for (const child of part.parts) collect(child, mark ?? base)
    }
    for (const part of node.parts) collect(part, lineStart)
    const auxiliary = supplemental.get(node.attr.key ?? node.attr.id ?? '')
    if (auxiliary?.translation && !line.translation) line.translation = auxiliary.translation
    if (auxiliary?.romanization && !line.romanization) line.romanization = auxiliary.romanization
    const original = line.text
    line.text = clean(original)
    if (words.length && words.every((word, i) => i === 0 || word.timeMs >= words[i - 1]!.endMs) &&
      words.map(word => word.text).join('').replace(/\s/g, '') === original.replace(/\s/g, '')) {
      let index = 0
      let last = 0
      for (const [i, word] of words.entries()) {
        index = original.indexOf(word.text, last)
        if (i > 0) words[i - 1]!.text += original.slice(last, index)
        last = index + word.text.length
      }
      line.words = words
      if (role(node).includes('syllable') || node.attr.timing === 'syllable' ||
          words.slice(0, -1).some((word, i) => /\p{L}$/u.test(word.text) && /^\p{L}/u.test(words[i + 1]!.text))) line.syllables = true
    }
    if (line.text) input.push(line)
  }
  walk(doc, 0, null)
  return timedLyrics(input)
}

export function parseLyricsFormat(format: LyricsFormat, value: string): Timed | Extract<LyricsMatch, { status: 'plain' }> | null {
  if (value.length > lyricsTextLimit || value.includes('\0')) return null
  const content = value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  switch (format) {
    case 'txt': return content.trim() ? { status: 'plain', text: content.trim() } : null
    case 'lrc': case 'elrc': return parseLrc(content)
    case 'ttml': return ttmlLyrics(content)
    case 'srt': case 'vtt': return subtitleLyrics(content, format === 'vtt')
  }
}
