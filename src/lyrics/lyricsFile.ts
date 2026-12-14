import { parse } from 'yaml'
import type { LyricsLine, LyricsMatch, LyricsWord } from '../types/lyrics'

const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : null

export function parseWordLyricsFile(value: string, durationMs: number): Extract<LyricsMatch, { status: 'synced' }> | null {
  if (value.length > 256 * 1024) return null
  try {
    const file = record(parse(value, { maxAliasCount: 0 }))
    if (String(file?.version) !== '1.0' || !Array.isArray(file?.lines)) return null
    const lines: Array<{ line: LyricsLine; end?: number }> = []
    const time = (stamp: unknown): stamp is number => typeof stamp === 'number' && Number.isInteger(stamp) && stamp >= 0 && stamp <= durationMs + 2000
    for (const item of file.lines) {
      const line = record(item)
      if (!line || !time(line.start_ms) || typeof line.text !== 'string') continue
      const entry: LyricsLine = { timeMs: line.start_ms, text: line.text }
      const words: LyricsWord[] = []
      let end = entry.timeMs
      for (const item of Array.isArray(line.words) ? line.words : []) {
        const word = record(item)
        if (!word || typeof word.text !== 'string' || !time(word.start_ms) || !time(word.end_ms) ||
          word.start_ms < end || word.end_ms <= word.start_ms || (time(line.end_ms) && word.end_ms > line.end_ms)) {
          words.length = 0
          break
        }
        words.push({ text: word.text, timeMs: word.start_ms, endMs: word.end_ms })
        end = word.end_ms
      }
      if (words.length && words.map(word => word.text).join('').trim() === line.text.trim()) entry.words = words
      lines.push({ line: entry, ...(time(line.end_ms) && line.end_ms > entry.timeMs ? { end: line.end_ms } : {}) })
    }
    if (!lines.some(({ line }) => line.words)) return null
    lines.sort((a, b) => a.line.timeMs - b.line.timeMs)
    const cues = new Map<number, LyricsLine>()
    for (const [index, { line, end }] of lines.entries()) {
      const same = cues.get(line.timeMs)
      cues.set(line.timeMs, same?.text && line.text ? { timeMs: line.timeMs, text: same.text + '\n' + line.text } : line)
      if (end !== undefined && end < (lines[index + 1]?.line.timeMs ?? Infinity)) cues.set(end, { timeMs: end, text: '' })
    }
    return { status: 'synced', lines: [...cues.values()], fileOffsetMs: 0 }
  } catch { return null }
}
