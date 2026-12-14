import type { LyricsLine, LyricsMatch, LyricsWord } from '../types/lyrics'

const timestamp = /^\[(\d{1,5}):([0-5]\d)(?:[.:](\d{1,3}))?\]/
const wordStamp = /<(\d{1,5}):([0-5]\d)(?:[.:](\d{1,3}))?>/g
const milliseconds = (minutes: string | undefined, seconds: string | undefined, fraction = '') =>
  (Number(minutes) * 60 + Number(seconds)) * 1000 + Number(fraction.padEnd(3, '0'))

function enhancedWords(value: string, lineStart: number): LyricsWord[] {
  const marks = [...value.matchAll(wordStamp)]
  const first = marks[0], last = marks.at(-1)
  if (!first || !last || first.index !== 0 || last.index + last[0].length !== value.length) return []
  const words: LyricsWord[] = []
  for (let i = 0; i + 1 < marks.length; i++) {
    const from = marks[i]!, to = marks[i + 1]!
    const timeMs = milliseconds(from[1], from[2], from[3]), endMs = milliseconds(to[1], to[2], to[3])
    if (timeMs < lineStart || endMs <= timeMs) return []
    words.push({ text: value.slice(from.index + from[0].length, to.index), timeMs, endMs })
  }
  return words
}

export function parseLrc(value: string): Extract<LyricsMatch, { status: 'synced' }> | null {
  const lines: LyricsLine[] = []
  let fileOffsetMs = 0
  for (const raw of value.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    let remaining = raw.trim()
    const offset = /^\[offset\s*:\s*([+-]?\d{1,9})\s*\]$/i.exec(remaining)
    if (offset) fileOffsetMs = Number(offset[1])
    const times: number[] = []
    for (let tag = timestamp.exec(remaining); tag; tag = timestamp.exec(remaining)) {
      const [, minutes, seconds, fraction = ''] = tag
      times.push(milliseconds(minutes, seconds, fraction))
      remaining = remaining.slice(tag[0].length).trimStart()
    }
    const text = remaining.replace(wordStamp, '').trim()
    for (const timeMs of times) {
      const words = times.length === 1 ? enhancedWords(remaining, timeMs) : []
      lines.push({ timeMs, text, ...(words.length && text ? { words } : {}) })
    }
  }
  if (!lines.some(line => line.text)) return null
  lines.sort((a, b) => a.timeMs - b.timeMs)
  // Consecutive lines at the same timestamp are displayed together (for example, duet parts).
  const grouped: LyricsLine[] = []
  for (const line of lines) {
    const previous = grouped.at(-1)
    if (previous?.timeMs === line.timeMs) {
      if (line.text && line.text !== previous.text) {
        previous.text = [previous.text, line.text].filter(Boolean).join('\n')
        delete previous.words
      }
    } else grouped.push(line)
  }
  return { status: 'synced', lines: grouped, fileOffsetMs }
}

export function activeLyricsLine(lines: readonly LyricsLine[], positionMs: number, offsetMs: number): number {
  const timeMs = positionMs - offsetMs
  let start = 0
  let end = lines.length
  while (start < end) {
    const middle = Math.floor((start + end) / 2)
    if (lines[middle]!.timeMs <= timeMs) start = middle + 1
    else end = middle
  }
  return start - 1
}
