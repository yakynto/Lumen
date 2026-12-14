import { create } from 'zustand'
import { builtinLayout, layoutLimit, layoutPresets, readNamedLayout, type LayoutPreset, type NamedLayout } from '../types/fullscreenLayout'

const storageKey = 'lumen-fullscreen-layouts-v1'
interface LayoutLibrary { active: string; layouts: NamedLayout[] }

// Keep the new built-in selection outside the ID namespace of saved layouts.
export const layoutPresetSelection = (preset: LayoutPreset) => preset === 'Lyrics' ? '@Lyrics' : preset
const selectedPreset = (selection: unknown) => layoutPresets.find(preset => layoutPresetSelection(preset) === selection)

function restore(): LayoutLibrary {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (!Array.isArray(raw?.layouts) || raw.layouts.length > layoutLimit) throw new Error('Invalid layout library')
    const layouts: NamedLayout[] = raw.layouts.map(readNamedLayout)
    if (new Set(layouts.map(item => item.id)).size !== layouts.length) throw new Error('Duplicate layouts')
    const active = selectedPreset(raw.active) || layouts.some(layout => layout.id === raw.active)
      ? raw.active : 'Classic'
    return { active, layouts }
  } catch { return { active: 'Classic', layouts: [] } }
}

export const useFullscreenLayouts = create<LayoutLibrary>(restore)

function persist(next: LayoutLibrary) {
  localStorage.setItem(storageKey, JSON.stringify(next))
  useFullscreenLayouts.setState(next)
}

export function selectFullscreenLayout(active: string) {
  const { layouts } = useFullscreenLayouts.getState()
  if (selectedPreset(active) || layouts.some(layout => layout.id === active)) persist({ active, layouts })
}

export function activeLayout({ active, layouts }: LayoutLibrary) {
  return layouts.find(layout => layout.id === active)?.design ?? builtinLayout(selectedPreset(active) ?? 'Classic')
}

export function saveFullscreenLayout(layout: Omit<NamedLayout, 'id'>, id?: string, activate = true) {
  const current = useFullscreenLayouts.getState()
  const existing = current.layouts.find(item => item.id === id)
  if (!existing && current.layouts.length >= layoutLimit) throw new Error('Too many layouts')
  const entry = readNamedLayout({ ...layout, id: existing?.id ?? crypto.randomUUID() })
  const layouts = existing ? current.layouts.map(item => item === existing ? entry : item) : [...current.layouts, entry]
  persist({ active: activate ? entry.id : current.active, layouts })
}

export function deleteFullscreenLayout(id: string) {
  const current = useFullscreenLayouts.getState()
  const entry = current.layouts.find(layout => layout.id === id)
  if (!entry) return
  persist({ active: current.active === id ? layoutPresetSelection(entry.design.base) : current.active,
    layouts: current.layouts.filter(layout => layout.id !== id) })
}
