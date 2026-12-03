import type { Track } from '../types/track'

export function trackPopularity(track: Track, regionalRank: number | null) {
  const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
  const plays = count(track.metadata.playCount)
  const likes = count(track.metadata.likeCount)
  const likeRate = plays && likes !== null && likes <= plays ? likes / plays : null
  const reach = (value: number, scale: number) => Math.min(1, Math.log1p(value) / Math.log1p(scale))
  const components: { score: number; weight: number }[] = []
  if (plays !== null) components.push({ score: reach(plays, 1_000_000), weight: 0.55 })
  if (likes !== null) components.push({ score: reach(likes, 50_000), weight: 0.30 })
  if (likeRate !== null && plays !== null) components.push({
    score: Math.min(1, likeRate / 0.08) * (plays / (plays + 5000)), weight: 0.15,
  })
  const measured = components.length ? components.reduce((sum, item) => sum + item.score * item.weight, 0) /
    components.reduce((sum, item) => sum + item.weight, 0) : null
  const baseline = measured ?? 0.5
  const regional = regionalRank === null ? 0 : 1 / Math.sqrt(regionalRank)
  return { plays, likes, likeRate, measured, regionalRank, score: baseline + (1 - baseline) * 0.2 * regional }
}
