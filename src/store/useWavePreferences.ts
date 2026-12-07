import { create } from 'zustand'
import type { WavePreferences, WaveSettings } from '../types/wave'

interface State {
  open: boolean
  dialogRevision: number
  data: WavePreferences | null
  load(): Promise<void>
  save(settings: WaveSettings): Promise<void>
}

let pending: Promise<void> | undefined
export const useWavePreferences = create<State>(set => ({
  open: false, dialogRevision: 0, data: null,
  load: () => pending ??= window.lumen.wavePreferences()
    .then(data => set({ data })).finally(() => { pending = undefined }),
  save: async settings => {
    await pending?.catch(() => {})
    set({ data: await window.lumen.saveWaveSettings(settings) })
  },
}))

export function openWaveSettings() {
  useWavePreferences.setState(state => ({ open: true, dialogRevision: state.dialogRevision + 1 }))
}

let profileTimer: ReturnType<typeof setTimeout> | undefined
export function refreshWaveProfile() {
  if (profileTimer || !useWavePreferences.getState().data) return
  profileTimer = setTimeout(() => {
    profileTimer = undefined
    void useWavePreferences.getState().load().catch(() => {})
  }, 1200)
}
