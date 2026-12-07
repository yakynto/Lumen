import { useEffect, useState, type CSSProperties } from 'react'
import { colorForArtwork, neutralArtworkColor } from '../renderer/artworkColor'

export function ArtworkAtmosphere({ artwork, enabled }: { artwork: string | null | undefined; enabled: boolean }) {
  const [paint, setPaint] = useState(neutralArtworkColor)

  useEffect(() => {
    if (!enabled) return
    let active = true
    const show = (next: string) => { if (active) setPaint(next) }
    if (artwork) void colorForArtwork(artwork).then(show)
    else show(neutralArtworkColor)
    return () => { active = false }
  }, [artwork, enabled])

  if (!enabled) return null
  return <div className="artwork-atmosphere" aria-hidden="true" data-color={paint}>
    <div className="artwork-light" style={{ '--artwork-tint': paint } as CSSProperties} />
  </div>
}
