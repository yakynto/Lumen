import { waveQueueSize, waveRecentLimit, waveMoods, waveFamiliarity, waveLanguages, waveSources,
  type WaveRequest, type WaveSeed, type WaveSettings } from '../types/wave'
import { normalized } from '../recommendations/recordings'
import { parseTrackKey, positiveId } from './libraryRequests'

function record(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid Wave request')
  return raw as Record<string, unknown>
}

function list(raw: unknown, limit: number): unknown[] {
  if (!Array.isArray(raw) || raw.length > limit) throw new Error('Invalid Wave track list')
  return raw
}

export function parseWaveRequest(raw: unknown, now = Date.now()): WaveRequest {
  const { session, current, upcoming, recent, failed, replan, rotate } = record(raw)
  if (replan !== undefined && typeof replan !== 'boolean') throw new Error('Invalid Wave replan flag')
  if (rotate !== undefined && (typeof rotate !== 'boolean' || (rotate && !replan))) throw new Error('Invalid Wave rotation')
  return {
    session: positiveId(session), current: current === null ? null : parseTrackKey(current),
    upcoming: list(upcoming, waveQueueSize + (replan ? 2 : 0)).map(parseTrackKey),
    failed: list(failed, waveRecentLimit).map(parseTrackKey),
    recent: list(recent, waveRecentLimit).map(value => {
      const { track, at, sequence } = record(value)
      const time = positiveId(at)
      if (time > now + 60_000) throw new Error('Invalid Wave play time')
      return { track: parseTrackKey(track), at: Math.min(time, now),
        ...(sequence === undefined ? {} : { sequence: positiveId(sequence) }) }
    }),
    ...(replan === undefined ? {} : { replan }),
    ...(rotate === undefined ? {} : { rotate }),
  }
}

function option<const T extends readonly string[]>(value: unknown, options: T): T[number] {
  const match = options.find(item => item === value)
  if (match === undefined) throw new Error('Invalid Wave setting')
  return match
}

function percent(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100) throw new Error('Invalid Wave percentage')
  return value
}

export function parseWaveSettings(raw: unknown): WaveSettings {
  const value = record(raw)
  const genres = list(value.genres, 20).map(genre => {
    if (typeof genre !== 'string' || genre.length > 64 || !normalized(genre)) throw new Error('Invalid Wave genre')
    return normalized(genre)
  })
  const mix = record(value.balance)
  const balance = { familiar: percent(mix.familiar), similar: percent(mix.similar), experimental: percent(mix.experimental) }
  if (typeof value.timeOfDay !== 'boolean' || balance.familiar + balance.similar + balance.experimental !== 100)
    throw new Error('Invalid Wave balance or context')
  return { mood: option(value.mood, waveMoods), familiarity: option(value.familiarity, waveFamiliarity),
    language: option(value.language, waveLanguages), source: option(value.source, waveSources),
    genres: [...new Set(genres)], diversity: percent(value.diversity), balance, timeOfDay: value.timeOfDay }
}

export function parseWaveSeed(raw: unknown): WaveSeed | null {
  if (raw === null) return null
  const { kind, track, id } = record(raw)
  if (kind === 'playlist') return { kind, id: positiveId(id) }
  if (kind === 'track' || kind === 'artist') return { kind, track: parseTrackKey(track) }
  throw new Error('Invalid Wave seed')
}
