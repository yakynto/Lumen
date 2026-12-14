import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { usePreferences } from '../store/preferences'
import { useCurrentTrack } from '../store/usePlayback'
import { trackKey } from '../types/track'
import { kinds, type Kind } from '../types/effects'
import { colorForArtwork } from '../renderer/artworkColor'
import { effectsManager } from '../renderer/effects/manager'
import '../renderer/effects/effects.css'

// An editor preview can need artwork or the live accent without enabling a scene layer.
const usePreview = create<{ kind: Kind | null }>(() => ({ kind: null }))

export function EffectsCanvas({ preview }: { preview?: Kind }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const layer = usePreferences(s => s.effects.mix.layer)
  useLayoutEffect(() => {
    if (preview) usePreview.setState({ kind: preview })
    const detach = effectsManager.attach(ref.current!, preview)
    return () => {
      detach()
      if (preview) usePreview.setState({ kind: null })
    }
  }, [preview])
  return <canvas aria-hidden="true" ref={ref} className={preview ? 'fx-preview' : 'fx-scene'} data-layer={layer} />
}

export function Scene({ full, visible }: { full: boolean; visible: boolean }) {
  const mix = usePreferences(s => s.effects.mix)
  const mode = usePreferences(s => s.motion.mode)
  if (!visible || mode === 'off' || mix.area === (full ? 'main' : 'full') ||
    !(mix.seasons || kinds.some(k => mix.layers[k].enabled && mix.layers[k].opacity))) return null
  return <EffectsCanvas />
}

export function EffectsController({ full }: { full: boolean }) {
  const mix = usePreferences(s => s.effects.mix)
  const motion = usePreferences(s => s.motion)
  const theme = usePreferences(s => s.theme)
  const accent = usePreferences(s => s.accent)
  const custom = usePreferences(s => s.customThemes)
  const current = useCurrentTrack()
  const key = current ? trackKey(current) : ''
  const sequence = useRef({ key, index: 0 })
  const [ink, setInk] = useState('#97acff')
  const [cover, setCover] = useState('')
  const preview = usePreview(s => s.kind)
  const needed = (k: Kind) => mix.layers[k].enabled || mix.seasons || k === preview
  const wantsAccent = kinds.some(k => mix.layers[k].palette === 'accent' && needed(k))
  const artwork = motion.mode !== 'off' && kinds.some(k => mix.layers[k].palette === 'artwork' && needed(k)) && current?.artwork
  useEffect(() => {
    const probe = document.createElement('canvas').getContext('2d')!
    const sample = () => {
      probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
      setInk(String(probe.fillStyle))
    }
    sample()
    const timer = wantsAccent ? setInterval(() => { if (!document.hidden) sample() }, 800) : setTimeout(sample, 900)
    return () => clearTimeout(timer)
  }, [theme, accent, custom, wantsAccent])
  useEffect(() => {
    let live = true
    if (artwork) void colorForArtwork(artwork).then(value => { if (live) setCover(value) }, () => { if (live) setCover('') })
    else setCover('')
    return () => { live = false }
  }, [artwork])
  useLayoutEffect(() => {
    if (key && key !== sequence.current.key) sequence.current = { key, index: sequence.current.index + 1 }
    effectsManager.configure({ full, mix, motion, accent: ink, artwork: cover || ink,
      track: sequence.current.index, local: current?.providerId === 'local' })
  }, [full, mix, motion, key, current?.providerId, ink, cover])
  return null
}
