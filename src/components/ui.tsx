import { t } from '../renderer/language'
import { useEffect, useLayoutEffect, useState } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Cloud, Disc3, HardDrive, Radio, Search, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Track } from '../types/track'
import { featureArtwork } from '../renderer/artworkColor'
import { motion } from '../renderer/MotionController'

export function IconButton({ icon: Icon, label, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon
  label: string
}) {
  return <button type="button" aria-label={label} title={label} {...props} className={'icon-button ' + className}>
    <Icon size={17} strokeWidth={1.65} />
  </button>
}

export function ProviderIcon({ provider, size = 13 }: { provider: string; size?: number }) {
  const Icon = provider === 'soundcloud' ? Cloud : provider === 'local' ? HardDrive : Radio
  return <Icon size={size} strokeWidth={1.65} aria-hidden="true" />
}

export function Cover({ track, className = '', animated = false, large = false, children }: {
  track?: Pick<Track, 'artwork'> | undefined; className?: string; animated?: boolean; large?: boolean; children?: ReactNode
}) {
  if (animated) return <AnimatedCover url={track?.artwork ?? null} className={className} large={large}>{children}</AnimatedCover>
  return <StaticCover url={track?.artwork ?? null} className={className}>{children}</StaticCover>
}

function StaticCover({ url, className, children }: { url: string | null; className: string; children?: ReactNode }) {
  const [broken, setBroken] = useState<string>()
  const show = url && url !== broken
  return <div className={'cover ' + className}>
    {show ? <img className="cover-image" src={url} alt="" draggable={false} onError={() => setBroken(url)} />
      : <Disc3 size={20} strokeWidth={1.4} aria-hidden="true" />}
    {children}
  </div>
}

function AnimatedCover({ url, className, large, children }: { url: string | null; className: string; large: boolean; children?: ReactNode }) {
  const [broken, setBroken] = useState<string>()
  const [fallback, setFallback] = useState<string>()
  const preferred = url && large && url !== fallback ? featureArtwork(url) : url
  const candidate = preferred && url && url !== broken ? preferred : null
  const [request, setRequest] = useState({ url: candidate, id: 1 })
  const [layers, setLayers] = useState<{ url: string | null; id: number }[]>([{ url: null, id: 0 }])
  if (request.url !== candidate) setRequest({ url: candidate, id: request.id + 1 })
  const front = layers.at(-1)!
  const promote = () => setLayers(previous => {
    const current = previous.at(-1)
    if (current?.id === request.id || (!current?.url && !request.url)) return previous
    return motion.allows('track') ? [...previous.slice(-3), request] : [request]
  })

  useLayoutEffect(() => {
    if (!request.url) promote()
  }, [request])

  useEffect(() => {
    if (layers.length < 2) return
    const timer = setTimeout(() => setLayers(previous => previous === layers ? [front] : previous), motion.duration('cover') + 30)
    return () => clearTimeout(timer)
  }, [layers, front])

  const artwork = request.url && request.id !== front.id ? [...layers, request] : layers

  return <div className={'cover cover-changing ' + className}>
    {artwork.map(layer => {
      const ready = layers.includes(layer)
      const rear = ready && layer !== front
      return layer.url ? <img key={layer.id} className={'cover-image cover-layer ' + (rear ? 'cover-rear' : 'cover-front')} data-ready={ready}
        src={layer.url} alt="" draggable={false} onError={() => {
          if (layer !== request) return
          if (layer.url !== url && url) setFallback(url)
          else setBroken(layer.url ?? undefined)
        }} onLoad={() => { if (layer === request) promote() }} /> :
        <span key={layer.id} className={'cover-placeholder cover-layer' + (rear ? ' cover-rear' : '')} data-ready="true">
          <Disc3 size={20} strokeWidth={1.45} aria-hidden="true" />
        </span>
    })}
    {children}
  </div>
}

export function Empty({ icon: Icon, title, children, action }: {
  icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode
}) {
  return <div className="empty">
    <span className="empty-icon"><Icon size={18} strokeWidth={1.6} /></span>
    <div><strong>{title}</strong>{children && <p>{children}</p>}</div>
    {action}
  </div>
}

export function SearchBox({ value, onChange, label, inputId, onEnter }: {
  value: string; onChange: (value: string) => void; label: string; inputId?: string; onEnter?: () => void
}) {
  return <div className="search-box">
    <Search size={17} strokeWidth={1.65} aria-hidden="true" />
    <input id={inputId} type="search" maxLength={256} aria-label={label} placeholder={label}
      value={value} onChange={event => onChange(event.currentTarget.value)}
      onKeyDown={event => {
        if (!onEnter || event.key !== 'Enter' || event.nativeEvent.isComposing || event.repeat) return
        event.preventDefault()
        onEnter()
      }} />
    {value && <IconButton icon={X} label={t("Очистить поиск")} onClick={() => {
      onChange('')
      if (inputId) document.getElementById(inputId)?.focus()
    }} />}
  </div>
}

export function duration(ms: number | null | undefined): string {
  if (ms == null) return '—'
  const seconds = Math.floor(ms / 1000)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

export const artistName = (track: Track) => track.artist || t("Неизвестный исполнитель")
