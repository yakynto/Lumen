import { create } from 'zustand'
import type { RecommendationResult } from '../types/recommendations'
import { trackKey, type TrackKey } from '../types/track'

interface State {
  result: RecommendationResult | null
  loading: boolean
  failed: boolean
  load(force?: boolean): Promise<void>
  hide(track: TrackKey): Promise<void>
}

let generation = 0

export const useRecommendations = create<State>((set, get) => ({
  result: null, loading: true, failed: false,
  load: async (force = false) => {
    const id = ++generation
    set({ loading: true, failed: false })
    try {
      if (!get().result) {
        const cached = await window.lumen.recommendations('cached')
        if (id !== generation) return
        set({ result: cached })
      }
      const result = await window.lumen.recommendations(force ? 'refresh' : 'normal')
      if (id === generation) set({ result })
    } catch { if (id === generation) set({ failed: true }) }
    finally { if (id === generation) set({ loading: false }) }
  },
  hide: async track => {
    await window.lumen.hideRecommendation(track)
    const result = get().result
    if (result) set({ result: { ...result, tracks: result.tracks.filter(item => trackKey(item) !== trackKey(track)) } })
  },
}))
