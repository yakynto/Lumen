import type { DatabaseSync } from 'node:sqlite'
import { artistKey, normalized, recordingKey } from '../recommendations/recordings'
import { musicFeatures, type MusicFeatures } from '../recommendations/TrackSimilarityService'
import type { LibraryTrack } from '../types/library'
import { trackKey, type Track } from '../types/track'

const day = 86_400_000
export interface WaveAffinity { name: string; weight: number }
interface Interaction { plays: number; ms: number; last: number; playlists: number }
interface Seed { music: MusicFeatures; weight: number }

export interface WaveProfile {
  artists: ReadonlyMap<string, WaveAffinity>
  genres: ReadonlyMap<string, WaveAffinity>
  tags: ReadonlyMap<string, WaveAffinity>
  interactions: ReadonlyMap<string, Interaction>
  recordingPlays: ReadonlyMap<string, number>
  seeds: Seed[]
}

function addAffinity(map: Map<string, WaveAffinity>, key: string, name: string, weight: number) {
  if (key) map.set(key, { name, weight: (map.get(key)?.weight ?? 0) + weight })
}

export function topAffinity(values: ReadonlyMap<string, WaveAffinity>, limit: number) {
  return [...values].sort((a, b) => b[1].weight - a[1].weight).slice(0, limit)
}

export function waveMusic(track: Track): MusicFeatures {
  const music = musicFeatures(track)
  const tags = track.metadata.tags
  if (typeof tags !== 'string') return music
  const raw = tags.slice(0, 2048).match(/"[^"]+"|[^\s",;]+/gu) ?? []
  return { ...music, tags: [...new Set([...music.tags, ...raw.map(normalized)
    .filter(tag => tag.length >= 2 && tag.length <= 60 && /\p{L}/u.test(tag)).slice(0, 20)])] }
}

export class WaveProfileStore {
  constructor(private readonly db: DatabaseSync) {}

  clear() { this.db.prepare('DELETE FROM wave_profile').run() }

  build(tracks: readonly LibraryTrack[], historyEnabled: boolean, now: number, since = 0): WaveProfile {
    const stats = new Map<string, { plays: number; ms: number; last: number }>()
    const history = new Map<string, { plays: number; last: number }>()
    if (historyEnabled) {
      for (const row of this.db.prepare(`SELECT provider_id,track_id,count(qualified_at) AS plays,
        sum(total_ms) AS ms,max(coalesce(outcome_at,qualified_at,started_at)) AS last
        FROM statistics_sessions WHERE started_at>? AND (total_ms>0 OR qualified_at IS NOT NULL)
        GROUP BY provider_id,track_id`).iterate(since)) {
        stats.set(trackKey({ providerId: String(row.provider_id), trackId: String(row.track_id) }),
          { plays: Number(row.plays), ms: Number(row.ms), last: Number(row.last) })
      }
      if (since) {
        for (const row of this.db.prepare(`SELECT provider_id,track_id,sum(qualified) AS plays,max(listened_at) AS last
          FROM listening_history WHERE listened_at>? GROUP BY provider_id,track_id`).iterate(since)) {
          history.set(trackKey({ providerId: String(row.provider_id), trackId: String(row.track_id) }),
            { plays: Number(row.plays), last: Number(row.last) })
        }
      }
    }
    const playlists = new Map<string, number>()
    for (const row of this.db.prepare(`SELECT provider_id,track_id,count(*) AS memberships
      FROM playlist_tracks GROUP BY provider_id,track_id`).iterate()) {
      playlists.set(trackKey({ providerId: String(row.provider_id), trackId: String(row.track_id) }), Number(row.memberships))
    }

    const artists = new Map<string, WaveAffinity>(), genres = new Map<string, WaveAffinity>(), tags = new Map<string, WaveAffinity>()
    const interactions = new Map<string, Interaction>(), recordingPlays = new Map<string, number>()
    const seeds: Seed[] = []
    for (const track of tracks) {
      const id = trackKey(track)
      const stat = stats.get(id)
      // The same listen can appear in both journals.
      const plays = Math.max(stat?.plays ?? 0, historyEnabled ? since ? history.get(id)?.plays ?? 0 : track.listenCount ?? 0 : 0)
      const last = Math.max(stat?.last ?? 0, historyEnabled ? since ? history.get(id)?.last ?? 0 : track.lastPlayed ?? 0 : 0)
      const ms = stat?.ms ?? 0
      const memberships = playlists.get(id) ?? 0
      if (last || plays || memberships) interactions.set(id, { last, plays, ms, playlists: memberships })
      const recording = recordingKey(track)
      if (last && recording) recordingPlays.set(recording, Math.max(last, recordingPlays.get(recording) ?? 0))
      const listening = Math.log1p(plays) * 1.6 + Math.log1p(ms / 120_000)
      const recency = last ? 0.6 + 0.4 * Math.exp(-Math.max(0, now - last) / (30 * day)) : 1
      const weight = (track.favorite ? 5 : 0) + 2 * Math.log1p(memberships) + listening * recency
      if (!weight) continue
      const credit = track.metadata.artistCredit
      addAffinity(artists, artistKey(track), typeof credit === 'string' ? credit : track.artist ?? '', weight)
      const music = waveMusic(track)
      for (const genre of music.genres) addAffinity(genres, genre, genre, weight)
      for (const tag of music.tags) addAffinity(tags, tag, tag, weight)
      if (music.genres.length || music.tags.length) seeds.push({ music, weight })
    }
    seeds.sort((a, b) => b.weight - a.weight)
    const profile = { artists, genres, tags, interactions, recordingPlays, seeds: seeds.slice(0, 24) }
    const summary = { artists: topAffinity(artists, 40), genres: topAffinity(genres, 40), tags: topAffinity(tags, 40) }
    this.db.prepare(`INSERT INTO wave_profile VALUES(1,?,?) ON CONFLICT(id)
      DO UPDATE SET updated_at=excluded.updated_at,value=excluded.value WHERE value<>excluded.value`).run(now, JSON.stringify(summary))
    return profile
  }
}
