import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useStore } from 'zustand'
import { neutralArtworkColor, sampleArtwork } from '../renderer/artworkColor'
import { motion } from '../renderer/MotionController'
import { playback } from '../store/usePlayback'
import { usePreferences } from '../store/preferences'
import type { Track } from '../types/track'
import { Cover } from './ui'

export function TrackCardCover({ track, active }: { track: Pick<Track, 'artwork'>; active: boolean }) {
  const [leaving, setLeaving] = useState(active)
  useEffect(() => {
    if (active) { setLeaving(true); return }
    if (!leaving) return
    const timer = setTimeout(() => setLeaving(false), motion.duration('cover') + 50)
    return () => clearTimeout(timer)
  }, [active, leaving])

  return <Cover track={track}>
    {(active || leaving) && <TrackCoverEffects active={active} artwork={track.artwork} />}
  </Cover>
}

function TrackCoverEffects({ active, artwork }: { active: boolean; artwork: string | null }) {
  const layer = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [sample, setSample] = useState<{ artwork: string; color: string }>()
  const playing = useStore(playback.store, state => active && state.phase === 'Playing')
  const glow = usePreferences(state => state.glow)

  useEffect(() => {
    if (!active || !layer.current) return
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting))
    observer.observe(layer.current)
    return () => observer.disconnect()
  }, [active])

  useEffect(() => {
    if (!active || !visible || !glow || !artwork) return
    let current = true
    void sampleArtwork(artwork).then(({ color, monochrome }) => {
      if (current) setSample({ artwork, color: monochrome ? '#bfcbd9' : color })
    })
    return () => { current = false }
  }, [active, artwork, glow, visible])

  const color = sample?.artwork === artwork && sample.color !== neutralArtworkColor ? sample.color : undefined
  return <span ref={layer} className="current-cover-effect" aria-hidden="true"
    data-current={active} data-running={playing && visible} data-glow={glow}
    style={color ? { '--current-artwork-color': color } as CSSProperties : undefined}>
    <span className="current-cover-halo"><i /></span>
    <span className="current-cover-meter"><i /><i /><i /><i /></span>
  </span>
}
