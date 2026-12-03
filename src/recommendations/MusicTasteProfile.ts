import type { LibraryTrack } from '../types/library'
import { trackKey, type Track } from '../types/track'
import { artistKey, recordingKey } from './recordings'
import { minimumSimilarity, type MusicFeatures, type TrackSimilarityService } from './TrackSimilarityService'
import { trackLanguage } from './trackLanguage'

interface Seed { track: Track; music: MusicFeatures }

export class MusicTasteProfile {
  private readonly directions: Seed[][] = []
  private readonly artists = new Map<string, { name: string; likes: number; listens: number }>()
  private readonly artistStyles = new Map<string, Map<string, Set<string>>>()
  private readonly languages = new Map<string, number>()
  private readonly maxLikes: number
  private readonly maxListens: number
  private readonly maxLanguage: number

  constructor(seeds: readonly Seed[], library: readonly LibraryTrack[], private readonly similarity: TrackSimilarityService) {
    const enriched = new Map(seeds.map(seed => [trackKey(seed.track), seed.track]))
    for (const track of library) {
      const favorite = enriched.get(trackKey(track)) ?? track
      if (track.favorite) {
        const language = trackLanguage(favorite)
        if (language) this.languages.set(language.code, (this.languages.get(language.code) ?? 0) + language.confidence)
      }
      const key = artistKey(favorite)
      const listens = track.listenCount ?? 0
      if (!key || (!track.favorite && !listens)) continue
      const credit = favorite.metadata.artistCredit
      const stats = this.artists.get(key) ?? { name: typeof credit === 'string' ? credit : favorite.artist ?? key, likes: 0, listens: 0 }
      stats.likes += Number(track.favorite)
      stats.listens += listens
      this.artists.set(key, stats)
    }
    let maxLikes = 1, maxListens = 1
    for (const artist of this.artists.values()) {
      maxLikes = Math.max(maxLikes, artist.likes)
      maxListens = Math.max(maxListens, artist.listens)
    }
    this.maxLikes = maxLikes
    this.maxListens = maxListens
    this.maxLanguage = Math.max(0, ...this.languages.values())
    for (const seed of seeds) {
      const artist = artistKey(seed.track)
      const recording = recordingKey(seed.track)
      if (artist && recording && seed.music.subgenres.length) {
        const styles = this.artistStyles.get(artist) ?? new Map<string, Set<string>>()
        for (const genre of seed.music.subgenres) {
          const recordings = styles.get(genre) ?? new Set<string>()
          recordings.add(recording)
          styles.set(genre, recordings)
        }
        this.artistStyles.set(artist, styles)
      }
      if (!seed.music.acoustic && !seed.music.genres.length && seed.music.tags.length < 3) continue
      const scores = this.directions.map(group => group.reduce((sum, member) =>
        sum + similarity.compare(seed.music, member.music), 0) / group.length)
      const best = Math.max(0, ...scores)
      if (best >= minimumSimilarity) this.directions[scores.indexOf(best)]!.push(seed)
      else this.directions.push([seed])
    }
  }

  match(features: MusicFeatures, track: Track) {
    const artist = artistKey(track)
    const styles = this.artistStyles.get(artist)
    let best = null
    for (const [direction, group] of this.directions.entries()) {
      const matches = group.map(seed => {
        const evidence = this.similarity.assess(features, seed.music)
        const sameArtistStyle = styles && artistKey(seed.track) === artist ?
          evidence.subgenres.find(genre => (styles?.get(genre)?.size ?? 0) >= 2) ?? null : null
        return { seed: seed.track, ...evidence, sameArtistStyle, score: Math.min(1, evidence.score + (sameArtistStyle ? 0.10 : 0)) }
      }).sort((a, b) => b.score - a.score).slice(0, 3)
      const closest = matches[0]!
      const score = closest.score * 0.85 + matches.reduce((sum, match) => sum + match.score, 0) / matches.length * 0.15
      if (!best || score > best.score) best = { direction, closest, score }
    }
    return best
  }

  preference(track: Track, music: MusicFeatures) {
    const artist = this.artists.get(artistKey(track))
    const artistLikes = artist?.likes ?? 0
    const artistListens = artist?.listens ?? 0
    const artistAffinity = 0.8 * Math.sqrt(artistLikes / this.maxLikes) +
      0.2 * Math.log1p(artistListens) / Math.log1p(this.maxListens)
    const inferred = trackLanguage(track)
    const language = inferred?.source === 'title' && music.tags.includes('instrumental') ? null : inferred
    const affinity = language && this.maxLanguage ? (this.languages.get(language.code) ?? 0) / this.maxLanguage : null
    const languageAffinity = affinity === null ? 0.5 : 0.5 + (Math.sqrt(affinity) - 0.5) * language!.confidence
    const unfamiliarLanguage = affinity !== null && affinity < 0.25 && this.maxLanguage >= 1
    return { score: 0.55 * artistAffinity + 0.45 * languageAffinity, artistLikes, artistListens, language, unfamiliarLanguage }
  }

  queries(): string[] {
    const styles = new Map<string, number>(), combinations = new Map<string, number>()
    const count = (terms: string[], map: Map<string, number>) => {
      for (const term of new Set(terms)) map.set(term, (map.get(term) ?? 0) + 1)
    }
    for (const { music } of this.directions.flat()) {
      count(music.subgenres, styles)
      const combined = music.genres.flatMap(genre => music.tags.map(tag => genre + ' ' + tag))
      if (!music.genres.length && music.tags.length >= 3) combined.push(music.tags.slice(0, 3).join(' '))
      count(combined, combinations)
    }
    const mostCommon = (map: Map<string, number>, limit: number) => [...map].sort((a, b) => b[1] - a[1])
      .slice(0, limit).map(([term]) => term)
    const artists = [...this.artists.values()].filter(artist => artist.likes > 0 && artist.name.length <= 200)
      .sort((a, b) => b.likes - a.likes || b.listens - a.listens).slice(0, 6)
    return [...new Set([...artists.map(artist => artist.name), ...mostCommon(styles, 6), ...mostCommon(combinations, 6)])]
  }
}
