import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ComponentType } from 'react'
import { colorForArtwork, neutralArtworkColor } from '../renderer/artworkColor'
import type { FullscreenAppearance, FullscreenStyle } from '../types/settings'
import { ArtworkAtmosphere } from './ArtworkAtmosphere'
import { Cover } from './ui'

type BackdropProps = {
  artwork: string | null | undefined
  glow: boolean
  appearance: FullscreenAppearance
}

function BlurredArtwork({ artwork, glow, appearance }: BackdropProps) {
  return <>
    <ArtworkAtmosphere artwork={artwork} enabled={glow && appearance.fullscreenBackgroundSource === 'artwork'} />
    {artwork && <div className="full-backdrop" aria-hidden="true" data-glow={glow}>
      <Cover track={{ artwork }} animated className="full-backdrop-art" />
      {appearance.fullscreenBackgroundSource === 'theme' && <span className="full-backdrop-tint" />}
    </div>}
  </>
}

function AmbientGlow({ artwork, appearance }: BackdropProps) {
  const [color, setColor] = useState(neutralArtworkColor)
  const field = useRef<HTMLDivElement>(null)
  const { fullscreenGlowIntensity, fullscreenGlowSize, fullscreenGlowBlur } = appearance
  const useArtwork = appearance.fullscreenBackgroundSource === 'artwork'
  useEffect(() => {
    if (!useArtwork) return
    let active = true
    if (artwork) void colorForArtwork(artwork).then(next => { if (active) setColor(next) })
    else setColor(neutralArtworkColor)
    return () => { active = false }
  }, [artwork, useArtwork])

  useLayoutEffect(() => {
    const area = field.current!
    const root = area.parentElement
    if (!root) return
    const native = root.querySelector(':scope > .full-stage .feature-cover')
    const placed = root.querySelector('[data-layout-part="cover"] .feature-cover')
    const item = placed?.closest('.layout-item')
    if (!native && !placed) return
    const align = () => {
      const bounds = area.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      const cover = native && !native.hasAttribute('data-layout-suppressed') ? native : placed
      const rect = cover?.getBoundingClientRect()
      area.toggleAttribute('data-layout-cover-hidden', !rect?.width)
      if (!rect?.width) return
      // Normalize transformed preview pixels to the coordinate space of its fullscreen canvas.
      const ratioX = area.clientWidth / bounds.width
      const ratioY = area.clientHeight / bounds.height
      area.style.setProperty('--ambient-x', (rect.left + rect.width / 2 - bounds.left) * ratioX + 'px')
      area.style.setProperty('--ambient-y', (rect.top + rect.height / 2 - bounds.top) * ratioY + 'px')
      area.style.setProperty('--ambient-cover', rect.width * ratioX + 'px')
    }
    const observer = new ResizeObserver(align)
    observer.observe(area)
    if (native) observer.observe(native)
    if (placed) observer.observe(placed)
    const movement = new MutationObserver(align)
    if (native) movement.observe(native, { attributes: true, attributeFilter: ['data-layout-suppressed'] })
    if (item) movement.observe(item, { attributes: true, attributeFilter: ['style', 'hidden'] })
    item?.addEventListener('transitionend', align)
    root.addEventListener('scroll', align, { capture: true, passive: true })
    align()
    return () => {
      observer.disconnect()
      movement.disconnect()
      item?.removeEventListener('transitionend', align)
      root.removeEventListener('scroll', align, true)
    }
  }, [])

  return <div className="full-ambient-field" ref={field} aria-hidden="true">
    <div className="full-ambient-light" style={{
      '--ambient-tint': useArtwork ? color : 'var(--fullscreen-theme-tint)',
      '--ambient-strength': fullscreenGlowIntensity / 100,
      '--ambient-size': fullscreenGlowSize / 100,
      '--ambient-softness': fullscreenGlowBlur / 100,
    } as CSSProperties} />
  </div>
}

export const fullscreenBackdrops: Record<FullscreenStyle, { component: ComponentType<BackdropProps>; followsCover?: true }> = {
  'blurred-artwork': { component: BlurredArtwork },
  'ambient-glow': { component: AmbientGlow, followsCover: true },
}
