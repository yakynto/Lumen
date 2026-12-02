import type { MusicFeatures, TrackSimilarityService } from './TrackSimilarityService'

export class MusicTasteProfile {
  readonly directions: MusicFeatures[][] = []
  readonly evidence: number

  constructor(seeds: readonly MusicFeatures[], private readonly similarity: TrackSimilarityService) {
    for (const seed of seeds) {
      if (!seed.acoustic && !seed.genres.length && seed.tags.length < 3) continue
      const groups = this.directions.map(group => group.reduce((sum, member) => sum + similarity.compare(seed, member), 0) / group.length)
      const best = Math.max(0, ...groups)
      if (best >= 0.62) this.directions[groups.indexOf(best)]!.push(seed)
      else this.directions.push([seed])
    }
    this.evidence = this.directions.reduce((sum, direction) => sum + direction.length, 0)
  }

  match(features: MusicFeatures): { score: number; direction: number } {
    let score = 0, direction = -1
    for (const [i, group] of this.directions.entries()) {
      const matches = group.map(seed => this.similarity.compare(features, seed)).sort((a, b) => b - a).slice(0, 3)
      const value = matches[0]! * 0.75 + matches.reduce((sum, n) => sum + n, 0) / matches.length * 0.25
      if (value > score) { score = value; direction = i }
    }
    return { score, direction }
  }

  queries(): string[] {
    const groups = this.directions.map(group => {
      const genres = [...new Set(group.flatMap(seed => seed.genres))]
      const tags = [...new Set(group.flatMap(seed => seed.tags))]
      if (!genres.length && tags.length >= 3) return [tags.slice(0, 3).join(' ')]
      return [...genres, ...genres.slice(0, 2).flatMap(genre => tags.slice(0, 2).map(tag => genre + ' ' + tag))]
    })
    const queries: string[] = []
    for (let i = 0; i < Math.max(0, ...groups.map(group => group.length)) && queries.length < 12; i++) {
      for (const group of groups) if (group[i] && queries.length < 12) queries.push(group[i]!)
    }
    return [...new Set(queries)]
  }
}
