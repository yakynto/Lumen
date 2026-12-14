import { create } from 'zustand'
import type { MetadataLabel } from '../types/metadata'
import { trackKey, type Track, type TrackKey } from '../types/track'
import { usePreferences } from './preferences'

const labels = new Map<string, MetadataLabel>()
const originals = new WeakMap<Track, Track>()
export const useMetadata = create<{ revision: number; dialog: TrackKey | null }>(() => ({ revision: 0, dialog: null }))
export function openMetadata(track: TrackKey) {
  useMetadata.setState({ dialog: { providerId: track.providerId, trackId: track.trackId } })
}

export function displayTrack<T extends Track>(track: T): T {
  const raw = (originals.get(track) ?? track) as T
  const label = labels.get(trackKey(track))
  if (!label) return raw
  const options = usePreferences.getState().metadata
  const artist = options.artists ? label.artist ?? raw.artist : raw.artist
  const title = options.titles ? label.title ?? raw.title : raw.title
  const lyricsKey = options.lyrics ? label.lyricsKey : ''
  if (track.artist === artist && track.title === title && track.metadata.lyricsKey === lyricsKey) return track
  const result = { ...raw, artist, title, metadata: { ...raw.metadata, lyricsKey } }
  originals.set(result, raw)
  return result
}

export function bindMetadata(refresh: (key?: string) => void) {
  let loading = 0
  let pending: MetadataLabel[] = []
  function apply(label: MetadataLabel) {
    if (label.artist) labels.set(trackKey(label), label)
    else labels.delete(trackKey(label))
  }
  function update(key?: string) {
    useMetadata.setState(state => ({ revision: state.revision + 1 }))
    refresh(key)
  }
  async function load() {
    const sequence = ++loading
    pending = []
    const values = await window.lumen.metadataLabels()
    if (loading !== sequence) return
    labels.clear()
    values.forEach(apply)
    pending.forEach(apply)
    pending = []
    loading = 0
    update()
  }
  window.lumen.onMetadataChanged(label => {
    if (!label) { void load(); return }
    if (loading) pending.push(label)
    apply(label)
    update(trackKey(label))
  })
  usePreferences.subscribe((state, before) => {
    const a = state.metadata, b = before.metadata
    if (a.artists !== b.artists || a.titles !== b.titles || a.lyrics !== b.lyrics || a.statistics !== b.statistics) update()
  })
  void load()
}
