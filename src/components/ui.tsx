import { t } from '../renderer/language'
import { useEffect, useState } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Cloud, Disc3, HardDrive, Radio, Search, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Track } from '../types/track'
import { featureArtwork } from '../renderer/artworkColor'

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

export function Cover({ track, className = '', animated = false, large = false }: {
  track?: Pick<Track, 'artwork'> | undefined; className?: string; animated?: boolean; large?: boolean
}) {
  if (animated) return <AnimatedCover url={track?.artwork ?? null} className={className} large={large} />
  return <StaticCover url={track?.artwork ?? null} className={className} />
}

function StaticCover({ url, className }: { url: string | null; className: string }) {
  const [broken, setBroken] = useState<string>()
  const show = url && url !== broken
  return <div className={'cover ' + className}>
    {show ? <img className="cover-image" src={url} alt="" draggable={false} onError={() => setBroken(url)} />
      : <Disc3 size={20} strokeWidth={1.4} aria-hidden="true" />}
  </div>
}

function AnimatedCover({ url, className, large }: { url: string | null; className: string; large: boolean }) {
  const [picture, setPicture] = useState<{ current: string | null; rear: string | null }>({ current: null, rear: null })
  const [broken, setBroken] = useState<string>()
  const [fallback, setFallback] = useState<string>()
  const preferred = url && large && url !== fallback ? featureArtwork(url) : url
  const candidate = preferred && url && url !== broken ? preferred : null
  const front = candidate ? picture.current : null
  const rear = front === candidate ? picture.rear : front

  useEffect(() => {
    if (!candidate) setPicture(previous => previous.current ? { current: null, rear: null } : previous)
  }, [candidate])

  useEffect(() => {
    if (!picture.rear) return
    const timer = setTimeout(() => setPicture(previous => ({ ...previous, rear: null })), 230)
    return () => clearTimeout(timer)
  }, [picture])

  return <div className={'cover cover-changing ' + className}>
    {!front && <Disc3 size={20} strokeWidth={1.45} aria-hidden="true" />}
    {rear && candidate && <img className="cover-image cover-rear" src={rear} alt="" draggable={false} />}
    {candidate && <img key={candidate} className="cover-image cover-front" data-ready={candidate === front}
      src={candidate} alt="" draggable={false} onError={() => {
        if (candidate !== url && url) setFallback(url)
        else setBroken(candidate)
      }}
      onLoad={() => setPicture(previous => previous.current === candidate ? previous : { current: candidate, rear: previous.current })} />}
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
