import { useEffect, useState, type CSSProperties } from 'react'
import { colorForArtwork, neutralArtworkColor } from '../renderer/artworkColor'

export const fullscreenMotionMs = 180

export function motionAllowed(): boolean {
  return document.documentElement.dataset.animations !== 'false' &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function ArtworkAtmosphere({ artwork, enabled }: { artwork: string | null | undefined; enabled: boolean }) {
  const [paint, setPaint] = useState({ front: neutralArtworkColor, rear: neutralArtworkColor })

  useEffect(() => {
    if (!enabled) return
    let active = true
    const show = (next: string) => {
      if (active) setPaint(previous => previous.front === next ? previous : { front: next, rear: previous.front })
    }
    if (artwork) void colorForArtwork(artwork).then(show)
    else show(neutralArtworkColor)
    return () => { active = false }
  }, [artwork, enabled])

  if (!enabled) return null
  const tint = (color: string) => ({ '--artwork-tint': color }) as CSSProperties
  return <div className="artwork-atmosphere" aria-hidden="true" data-color={paint.front}>
    {paint.front !== paint.rear && <div key={'rear-' + paint.front} className="artwork-light artwork-light-out" style={tint(paint.rear)} />}
    <div key={paint.front} className="artwork-light artwork-light-in" style={tint(paint.front)} />
  </div>
}
