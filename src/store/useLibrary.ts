import { create } from 'zustand'
import type { StartupStatus } from '../types/desktop'

interface State {
  status: StartupStatus | null
  busy: boolean
  message: string
  refresh(): Promise<void>
  importFile(): Promise<void>
}

export const useLibrary = create<State>((set, get) => ({
  status: null, busy: false, message: '',
  refresh: async () => {
    try {
      set({ status: await window.lumen.status(), message: '' })
    } catch {
      set({ message: 'Не удалось прочитать медиатеку.' })
    }
  },
  importFile: async () => {
    if (get().busy) return
    set({ busy: true, message: '' })
    try {
      const result = await window.lumen.importFile()
      if (result.status === 'imported') {
        set({ status: await window.lumen.status(), message: 'В медиатеке · ' + result.title })
      } else if (result.status === 'failed') {
        set({ message: 'Не удалось прочитать файл. Выберите другой аудиофайл.' })
      }
    } catch {
      set({ message: 'Не удалось обновить медиатеку.' })
    } finally {
      set({ busy: false })
    }
  },
}))
