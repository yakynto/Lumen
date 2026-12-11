import { useEffect, useState, type CSSProperties } from 'react'
import { colorForArtwork, neutralArtworkColor } from '../renderer/artworkColor'

export function ArtworkAtmosphere({ artwork, enabled, fallbackColor = neutralArtworkColor }: {
  artwork: string | null | undefined; enabled: boolean; fallbackColor?: string
}) {
  const [paint, setPaint] = useState(fallbackColor)

  useEffect(() => {
    if (!enabled) return
    let active = true
    const show = (next: string) => { if (active) setPaint(next) }
    if (artwork) void colorForArtwork(artwork).then(color => show(color === neutralArtworkColor ? fallbackColor : color))
    else show(fallbackColor)
    return () => { active = false }
  }, [artwork, enabled, fallbackColor])

  if (!enabled) return null
  return <div className="artwork-atmosphere" aria-hidden="true" data-color={paint}>
    <div className="artwork-light" style={{ '--artwork-tint': paint } as CSSProperties} />
  </div>
}
