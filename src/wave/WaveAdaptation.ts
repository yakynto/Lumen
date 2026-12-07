import { artistKey } from '../recommendations/recordings'
import type { Track } from '../types/track'
import type { WavePlay } from '../types/wave'
import { trackKey } from '../types/track'
import type { WaveEvidence } from './WaveFeedback'
import { waveMusic } from './WaveProfile'
import { waveLearning, type WaveCategory } from './waveLearningConfig'

const categories = Object.keys(waveLearning.mix) as WaveCategory[]
const counts = () => ({ familiar: 0, similar: 0, experimental: 0 })
const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value))

function dimensions(track: Track): [string, number][] {
  const music = waveMusic(track)
  const artist = artistKey(track)
  return [
    ['track:' + trackKey(track), 0.55],
    ...(artist ? [['artist:' + artist, 0.36] as [string, number]] : []),
    ...music.genres.map((term): [string, number] => ['genre:' + term, 0.3 / music.genres.length]),
    ...music.tags.map((term): [string, number] => ['tag:' + term, 0.24 / music.tags.length]),
  ]
}

function localSlot(at: number, exact = false) {
  const date = new Date(at)
  const weekend = date.getDay() === 0 || date.getDay() === 6
  return String(exact ? date.getDay() : weekend) + ':' + Math.floor(date.getHours() / 6)
}

export function adaptiveScore(evidence: readonly WaveEvidence[], tracks: ReadonlyMap<string, Track>, now: number,
  recent: readonly WavePlay[] = [], useCalendar = true) {
  const short = new Map<string, number>(), long = new Map<string, number>(), context = new Map<string, number>()
  const sessionStart = recent[0]?.at ?? Infinity
  const contextual = (exact: boolean) => {
    const slot = localSlot(now, exact)
    const events = evidence.filter(event => event.kind !== 'dislike' && tracks.has(event.id) && localSlot(event.at, exact) === slot)
    return events.length >= waveLearning.contextMinimum &&
      new Set(events.map(event => new Date(event.at).toDateString())).size >= waveLearning.contextDays ? events : []
  }
  const exact = useCalendar ? contextual(true) : []
  const contextEvents = new Set(!useCalendar ? [] : exact.length ? exact : contextual(false))
  const dimensionsById = new Map<string, [string, number][]>()
  for (const event of evidence) {
    const track = tracks.get(event.id)
    if (!track) continue
    const age = Math.max(0, now - event.at)
    const weight = waveLearning.weights[event.kind]
    const features = dimensionsById.get(event.id) ?? dimensions(track)
    dimensionsById.set(event.id, features)
    const recentWeight = weight * 2 ** (-age / waveLearning.shortHalfLife) * (event.at >= sessionStart ? 1.25 : 1)
    const stableWeight = weight * 2 ** (-age / waveLearning.longHalfLife) * (event.kind === 'skip' ? 0.12 : 1)
    for (const [feature, share] of features) {
      short.set(feature, (short.get(feature) ?? 0) + share * recentWeight)
      long.set(feature, (long.get(feature) ?? 0) + share * stableWeight)
      if (contextEvents.has(event)) context.set(feature, (context.get(feature) ?? 0) + share * stableWeight)
    }
  }
  return (track: Track) => {
    if (!evidence.length) return 0
    const project = (profile: ReadonlyMap<string, number>, features: [string, number][]) =>
      features.reduce((score, [key, share]) => score + Math.tanh((profile.get(key) ?? 0) / 8) * share, 0)
    const features = dimensions(track)
    return clamp(project(short, features) * 0.8, 0.48) + clamp(project(long, features) * 0.30, 0.22) +
      clamp(project(context, features) * 0.12, 0.08)
  }
}

export class WaveMix {
  private readonly played = counts()
  private lastSequence = 0
  private readonly assigned = new Map<string, WaveCategory>()

  observe(recent: readonly WavePlay[], category: (id: string) => WaveCategory | undefined) {
    for (const play of recent) {
      const sequence = play.sequence ?? play.at
      if (sequence <= this.lastSequence) continue
      this.lastSequence = sequence
      const id = trackKey(play.track)
      const kind = this.assigned.get(id) ?? category(id)
      if (kind) this.played[kind]++
    }
  }

  plan(upcoming: readonly (WaveCategory | undefined)[], balance: Record<WaveCategory, number> = waveLearning.mix) {
    const placed = { ...this.played }
    for (const category of upcoming) if (category) placed[category]++
    return {
      pick<T extends { category: WaveCategory }>(ranked: readonly T[]) {
        const total = categories.reduce((sum, kind) => sum + placed[kind], 1)
        const deficit = (kind: WaveCategory) => total * balance[kind] - placed[kind]
        // The list is already ranked within each category. Missing categories leave room for the others.
        return [...categories].sort((a, b) => deficit(b) - deficit(a))
          .map(kind => ranked.find(candidate => candidate.category === kind)).find(Boolean)
      },
      add: (category: WaveCategory) => { placed[category]++ },
    }
  }

  offered(id: string, category: WaveCategory) {
    this.assigned.delete(id)
    this.assigned.set(id, category)
    if (this.assigned.size > 64) this.assigned.delete(this.assigned.keys().next().value!)
  }
}
