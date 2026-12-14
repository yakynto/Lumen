export const layoutParts = ['cover', 'title', 'artist', 'favorite', 'progress', 'elapsed', 'duration', 'play', 'previous',
  'next', 'shuffle', 'repeat', 'volume', 'speed', 'queue', 'logo', 'wave-badge', 'wave-dislike', 'wave-rebuild', 'wave-settings', 'lyrics'] as const
export type LayoutPart = typeof layoutParts[number]
export const layoutPresets = ['Classic', 'Horizontal', 'Minimal', 'Cinematic', 'Lyrics'] as const
export type LayoutPreset = typeof layoutPresets[number]
export interface LayoutItem {
  x: number
  y: number
  width: number
  height: number
  scale: number
  opacity: number
  hidden: boolean
  locked: boolean
  group?: string
  color: 'auto' | 'theme' | string
  fontSize?: number
  lineHeight?: number
  alignment?: 'start' | 'center' | 'end'
  inactiveColor?: string
  weight?: number
  radius?: number
  thickness?: number
  iconSize?: number
}
export type LayoutOverrides = Partial<Record<LayoutPart, Partial<LayoutItem>>>
// Saved adaptive layouts store only overrides. Keep the original frames for unversioned designs.
export interface LayoutDesign { base: LayoutPreset; classicReference?: true; adaptive?: true; presetVersion?: 2; items: LayoutOverrides }
export function builtinLayout(base: LayoutPreset): LayoutDesign {
  if (base === 'Classic') return { base, classicReference: true, items: {} }
  if (base === 'Lyrics') return { base, adaptive: true, items: {} }
  return { base, adaptive: true, presetVersion: 2, items: {} }
}
export interface NamedLayout { id: string; name: string; design: LayoutDesign }
export const layoutLimit = 48
export const layoutFileLimit = 64 * 1024
const color = /^#[a-f\d]{6}$/i
const identifier = /^[a-z\d-]{1,48}$/i
const numeric = {
  x: [0, 100], y: [0, 100], width: [.1, 100], height: [.1, 100], scale: [25, 200], opacity: [0, 100],
  fontSize: [8, 120], weight: [100, 900], radius: [0, 120], thickness: [2, 36], iconSize: [8, 96], lineHeight: [1, 2.4],
} as const
export const layoutRanges = numeric
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const invalid = () => { throw new Error('Invalid Lumen Layout document') }

export function readLayoutDesign(input: unknown): LayoutDesign {
  if (!record(input)) return invalid()
  const { base, items, classicReference, adaptive, presetVersion } = input
  if (!layoutPresets.some(preset => preset === base) || !record(items)) return invalid()
  if (classicReference !== undefined && (base !== 'Classic' || classicReference !== true)) return invalid()
  if (adaptive !== undefined && (base === 'Classic' || adaptive !== true)) return invalid()
  if (presetVersion !== undefined && (presetVersion !== 2 || !adaptive || base === 'Lyrics')) return invalid()
  const result: LayoutOverrides = {}
  for (const [part, value] of Object.entries(items)) {
    if (!layoutParts.some(id => id === part) || !record(value)) return invalid()
    const item: Partial<LayoutItem> = {}
    for (const [key, field] of Object.entries(value)) {
      if (Object.hasOwn(numeric, key)) {
        const property = key as keyof typeof numeric
        const [min, max] = numeric[property]
        if (typeof field !== 'number' || !Number.isFinite(field) || field < min || field > max) return invalid()
        item[property] = field
      } else if (key === 'hidden' || key === 'locked') {
        if (typeof field !== 'boolean') return invalid()
        item[key] = field
      } else if (key === 'color') {
        if (typeof field !== 'string' || (field !== 'auto' && field !== 'theme' && !color.test(field))) return invalid()
        item.color = field
      } else if (key === 'alignment') {
        if (part !== 'lyrics' || (field !== 'start' && field !== 'center' && field !== 'end')) return invalid()
        item.alignment = field
      } else if (key === 'inactiveColor') {
        if (part !== 'lyrics' || typeof field !== 'string' || (field !== 'auto' && !color.test(field))) return invalid()
        item.inactiveColor = field
      } else if (key === 'group') {
        if (typeof field !== 'string' || !identifier.test(field)) return invalid()
        item.group = field
      } else return invalid()
    }
    result[part as LayoutPart] = item
  }
  return { base: base as LayoutPreset, ...(classicReference ? { classicReference } : {}), ...(adaptive ? { adaptive } : {}),
    ...(presetVersion ? { presetVersion } : {}), items: result }
}

export function readLayoutFile(input: unknown): Omit<NamedLayout, 'id'> {
  if (!record(input) || input.version !== 1 || input.kind !== 'lumen-layout' ||
      typeof input.name !== 'string' || !input.name.trim() || input.name.length > 64 || /[\u0000-\u001f]/.test(input.name)) return invalid()
  return { name: input.name.trim(), design: readLayoutDesign(input.design) }
}

export function layoutFile(layout: Omit<NamedLayout, 'id'>) {
  return { kind: 'lumen-layout', version: 1, name: layout.name, design: layout.design }
}

export function readNamedLayout(input: unknown): NamedLayout {
  if (!record(input) || typeof input.id !== 'string' || !identifier.test(input.id) ||
      layoutPresets.some(preset => preset !== 'Lyrics' && preset === input.id)) return invalid()
  return { id: input.id, ...readLayoutFile({ kind: 'lumen-layout', version: 1, name: input.name, design: input.design }) }
}
