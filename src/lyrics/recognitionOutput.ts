import type { LyricsLine } from '../types/lyrics'
import { maxRecognitionDurationMs } from '../types/lyricsRecognition'

export interface Transcription {
  language: string
  lines: LyricsLine[]
  confidence: number
  coverage: number
  characters: number
}

export interface VoiceWindow { startMs: number; endMs: number }

export function parseRecognitionOutput(raw: unknown, durationMs: number, voice?: readonly VoiceWindow[]): Transcription {
  const output = raw as { result?: { language?: unknown }; transcription?: unknown } | null
  if (!Array.isArray(output?.transcription)) throw new Error('Invalid transcription')
  const language = typeof output.result?.language === 'string' && /^[a-z]{2,3}$/.test(output.result.language) ? output.result.language : 'und'
  const cues = new Map<number, string>()
  let total = 0, tokens = 0, coverage = 0, characters = 0, lastEnd = 0
  for (const rawSegment of output.transcription) {
    const segment = rawSegment as { offsets?: { from?: number; to?: number }; text?: unknown;
      tokens?: Array<{ id: number; text: string; p: number }> } | null
    const from = segment?.offsets?.from, to = segment?.offsets?.to
    const text = typeof segment?.text === 'string' ? segment.text.replace(/\[[^\]\n]+\]|\([^()\n]+\)/gu, '').trim() : ''
    if (!/\p{L}/u.test(text) || !Array.isArray(segment?.tokens) || typeof from !== 'number' || typeof to !== 'number' ||
        !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= durationMs || to <= from) continue
    const probabilities = segment.tokens.filter(token => token && token.id < 50257 && /\p{L}/u.test(token.text) &&
      Number.isFinite(token.p) && token.p >= 0 && token.p <= 1).map(token => token.p)
    const sum = probabilities.reduce((a, b) => a + b, 0)
    if (!probabilities.length || sum / probabilities.length < 0.52) continue
    const window = voice?.find(item => from < item.endMs && item.startMs < to)
    if (voice && !window) continue
    const start = Math.max(from, window?.startMs ?? 0)
    const end = Math.min(durationMs, to, window?.endMs ?? durationMs)
    if (end <= start) continue
    cues.set(start, [cues.get(start), text].filter(Boolean).join('\n'))
    if (!cues.has(end)) cues.set(end, '')
    coverage += Math.max(0, end - Math.max(start, lastEnd))
    lastEnd = Math.max(lastEnd, end)
    characters += text.length
    total += sum
    tokens += probabilities.length
  }
  const lines = [...cues].sort(([a], [b]) => a - b).map(([timeMs, text]) => ({ timeMs, text }))
  return { language, lines, confidence: tokens ? total / tokens : 0, coverage, characters }
}

export function preferredTranscription(mix: Transcription, isolated: Transcription) {
  return isolated.characters > 0 && (mix.characters === 0 || (mix.language === isolated.language &&
    isolated.coverage >= mix.coverage * 0.8 && isolated.characters >= mix.characters * 0.8 &&
    isolated.confidence > mix.confidence + 0.04)) ? isolated : mix
}

export function parseRecognitionEdits(value: unknown): LyricsLine[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 2000) throw new Error('Invalid lyrics rows')
  let previous = -1
  const lines = value.map(row => {
    if (!row || typeof row !== 'object' || !Number.isSafeInteger(row.timeMs) || row.timeMs <= previous ||
        row.timeMs > maxRecognitionDurationMs || typeof row.text !== 'string' || row.text.length > 500) throw new Error('Invalid lyrics row')
    previous = row.timeMs
    return { timeMs: previous, text: row.text.trim() }
  })
  if (!lines.some(line => line.text)) throw new Error('No lyrics')
  return lines
}
