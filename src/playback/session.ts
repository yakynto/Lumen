import { trackKey, type Track } from '../types/track'
import type { PlaybackEngine, PlayerState } from './PlaybackEngine'

export function saveSession<T extends Track>(state: PlayerState<T>) {
  const queue = state.mode === 'wave' ? [] : state.queue
  return JSON.stringify({
    version: 1, tracks: queue.map(({ track }) => trackKey(track)), ranks: queue.map(entry => entry.rank),
    index: queue.findIndex(entry => entry.id === state.active), position: state.position,
    volume: state.volume, muted: state.muted, shuffle: state.shuffle, repeat: state.repeat,
  })
}

export function restoreSession<T extends Track>(engine: PlaybackEngine<T>, raw: string | null, library: T[],
  options = { restoreTrack: true, restoreQueue: true }) {
  if (!raw) return
  let saved
  try { saved = JSON.parse(raw) } catch { return }
  if (saved?.version !== 1 || !Array.isArray(saved.tracks)) return
  const available = new Map(library.map(track => [trackKey(track), track]))
  let index = -1
  const tracks: T[] = []
  const ranks: number[] = []
  saved.tracks.forEach((key: unknown, i: number) => {
    if (!options.restoreQueue && (!options.restoreTrack || i !== saved.index)) return
    const track = typeof key === 'string' && available.get(key)
    if (!track) return
    if (options.restoreTrack && i === saved.index) index = tracks.length
    tracks.push(track)
    ranks.push(Number.isSafeInteger(saved.ranks?.[i]) ? saved.ranks[i] : i)
  })
  const duration = tracks[index]?.durationMs
  const position = Number.isFinite(saved.position) ? Math.max(0, saved.position) : 0
  engine.restore(tracks, {
    position: duration != null ? Math.min(position, duration) : position,
    volume: Number.isFinite(saved.volume) ? Math.max(0, Math.min(1, saved.volume)) : .7,
    muted: saved.muted === true, shuffle: saved.shuffle === true,
    repeat: saved.repeat === 'one' || saved.repeat === 'all' ? saved.repeat : 'off',
  }, index, ranks)
}
