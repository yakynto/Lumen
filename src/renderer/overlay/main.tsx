import { createRoot } from 'react-dom/client'
import { memo, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { create } from 'zustand'
import { AudioLines, ChevronLeft, ChevronRight, Cloud, Disc3, HardDrive, Heart, Layers, ListMusic, MousePointer2, Pause,
  Pin, Play, RefreshCw, Repeat1, Repeat2, Shuffle, SkipBack, SkipForward, ThumbsDown,
  Volume2, VolumeX, X, type LucideIcon } from 'lucide-react'
import { overlayMotionTiming, resolveMotion } from '../../types/motion'
import { overlayQueueLimit, type OverlayArtwork, type OverlayClock, type OverlayEvent, type OverlayModel, type OverlayQueue,
  type OverlayTrack, type OverlayView, type OverlayViewCommand } from '../../types/overlay'
import { overlayModes } from '../../types/overlaySettings'
import { playbackRates } from '../../types/playbackSpeed'
import { progressKey, usePlaybackProgress } from '../usePlaybackProgress'
import './overlay.css'

interface State {
  view: OverlayView | null
  visible: boolean
  track: OverlayTrack | null
  art: OverlayArtwork | null
  clock: OverlayClock
  model: OverlayModel | null
  queue: OverlayQueue
  toast: 'hidden' | 'open' | 'closing'
  error: number
}
const emptyClock = { active: null, position: 0, duration: 0 }
const emptyQueue: OverlayQueue = { count: 0, offset: 0, entries: [] }
const useOverlay = create<State>(() => ({
  view: null, visible: false, track: null, art: null, clock: emptyClock, model: null,
  queue: emptyQueue, toast: 'hidden', error: 0,
}))

function receive(event: OverlayEvent) {
  switch (event.kind) {
    case 'view':
      document.documentElement.lang = event.view.appearance.language
      document.documentElement.dataset.theme = event.view.appearance.theme
      document.documentElement.style.colorScheme = event.view.appearance.scheme
      useOverlay.setState({ view: event.view })
      break
    case 'visible':
      useOverlay.setState(event.value ? { visible: true } :
        { visible: false, track: null, art: null, clock: emptyClock, model: null, queue: emptyQueue, toast: 'hidden', error: 0 })
      break
    case 'snapshot': useOverlay.setState({ ...event.state, visible: true }); break
    case 'track': useOverlay.setState(state => ({
      track: event.track, art: state.art?.key === event.track?.key ? state.art : null,
    })); break
    case 'art': useOverlay.setState(state => state.track?.key === event.art.key ? { art: event.art } : state); break
    case 'model': useOverlay.setState({ model: event.model }); break
    case 'clock': useOverlay.setState({ clock: event.clock }); break
    case 'queue': useOverlay.setState({ queue: event.queue }); break
    case 'toast': useOverlay.setState({ track: event.track, art: event.art, toast: 'open' }); break
    case 'dismiss-toast': useOverlay.setState({ toast: 'closing' }); break
    case 'error': useOverlay.setState({ error: Date.now() }); break
  }
}

const api = window.lumenOverlay
const send = (command: OverlayViewCommand) => { void api.command(command).catch(() => {
  if (command.kind !== 'hover' && useOverlay.getState().visible) receive({ kind: 'error' })
}) }
const tr = (en: boolean, ru: string, english: string) => en ? english : ru
const number = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  return (hours ? hours + ':' + String(minutes).padStart(2, '0') : String(minutes)) + ':' + String(seconds % 60).padStart(2, '0')
}

function Button({ icon: Icon, label, action, pressed, disabled, primary, className }: {
  icon: LucideIcon; label: string; action: () => void; pressed?: boolean; disabled?: boolean;
  primary?: boolean; className?: string
}) {
  return <button type="button" className={className} title={label} aria-label={label} aria-pressed={pressed} disabled={disabled}
    data-primary={primary || undefined} onClick={action}><Icon size={16} strokeWidth={1.7} aria-hidden="true" /></button>
}

function Cover({ src }: { src: string | null }) {
  const [images, setImages] = useState<{ front: string; back?: string }>()
  useEffect(() => {
    if (!images || (src && (images.front !== src || !images.back))) return
    const timer = setTimeout(() => setImages(src ? { front: src } : undefined), src ? 800 : 400)
    return () => clearTimeout(timer)
  }, [src, images])
  return <div className="overlay-cover" aria-hidden="true">
    <Disc3 size={24} strokeWidth={1.3} />
    {images?.back && images.back !== src && <img className="cover-back" key={images.back} src={images.back} alt="" draggable={false} />}
    {images?.front && images.front !== src && <img className="cover-back" key={images.front} src={images.front} alt="" draggable={false} />}
    {src && <img src={src} key={src} alt="" draggable={false} data-ready={images?.front === src}
      onLoad={() => setImages(previous => previous?.front === src ? previous :
        previous?.front ? { front: src, back: previous.front } : { front: src })}
      onError={() => setImages(undefined)} />}
  </div>
}

function Identity({ track, en, children }: { track: OverlayTrack | null; en: boolean; children?: ReactNode }) {
  return <div className="overlay-identity" key={track?.key ?? 'empty'}>
    <strong title={track?.title}>{track?.title ?? tr(en, 'Нет текущего трека', 'No track playing')}</strong>
    <span title={track?.artist ?? undefined}>{track ? track.artist || tr(en, 'Неизвестный исполнитель', 'Unknown artist') :
      tr(en, 'Выберите музыку в Lumen', 'Choose music in Lumen')}</span>
    {children}
  </div>
}

const progressOptions = {
  store: useOverlay, fill: '--fill', format: number, unknownDuration: '–:––',
  read: ({ clock, model }: State) => {
    const active = model?.active ?? null
    const matching = clock.active === active
    return {
      active, position: matching ? clock.position : 0, duration: matching ? clock.duration : 0,
      playing: matching && (clock.playing ?? model?.phase === 'Playing'),
      rate: clock.rate ?? (model?.speed ? model.rate : 1), revision: clock.revision ?? 0,
      enabled: matching && !!clock.duration && active !== null && model?.phase !== 'Loading' && model?.phase !== 'Error',
    }
  },
}

const Progress = memo(function Progress({ active, en }: { active: number | null; en: boolean }) {
  const { inputRef, elapsedRef, durationRef, gesture } = usePlaybackProgress<State, HTMLTimeElement>(progressOptions)
  const dragging = useRef(false)
  const seek = (value: number) => {
    if (active === null) return
    gesture.current('seek', value)
    send({ kind: 'seek', id: active, value })
  }
  const cancel = () => {
    if (!dragging.current) return
    dragging.current = false
    gesture.current('cancel')
  }
  const label = tr(en, 'Позиция воспроизведения', 'Playback position')
  return <div className="overlay-progress">
    <input ref={inputRef} type="range" min={0} step="any" defaultValue={0} aria-label={label}
      onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId)
        dragging.current = true
        gesture.current('drag', event.currentTarget.valueAsNumber)
      }}
      onPointerUp={event => {
        dragging.current = false
        seek(event.currentTarget.valueAsNumber)
      }}
      onPointerCancel={cancel}
      onBlur={cancel}
      onKeyDown={event => progressKey(event, seek)}
      onChange={event => {
        if (dragging.current) gesture.current('drag', event.currentTarget.valueAsNumber)
        else seek(event.currentTarget.valueAsNumber)
      }} />
    <div><time ref={elapsedRef} /><time ref={durationRef} /></div>
  </div>
})

function Transport({ en, compact, model }: { en: boolean; compact: boolean; model: OverlayModel | null }) {
  const playing = model?.phase === 'Playing' || model?.phase === 'Buffering' || model?.phase === 'Loading'
  const loop = model?.repeat
  const repeat = loop === 'one' ? tr(en, 'один трек', 'one track') :
    loop === 'all' ? tr(en, 'вся очередь', 'entire queue') : tr(en, 'выключен', 'off')
  return <div className="overlay-transport">
    {!compact && <Button icon={Shuffle} label={tr(en, 'Перемешивание', 'Shuffle')} disabled={!model || model.wave}
      pressed={!!model?.shuffle && !model.wave} action={() => send({ kind: 'shuffle' })} />}
    <Button icon={SkipBack} label={tr(en, 'Предыдущий трек', 'Previous track')} disabled={!model?.canPrevious}
      action={() => send({ kind: 'previous' })} />
    <Button icon={playing ? Pause : Play} label={playing ? tr(en, 'Пауза', 'Pause') : tr(en, 'Воспроизвести', 'Play')}
      primary disabled={!model?.canToggle} action={() => send({ kind: 'toggle' })} />
    <Button icon={SkipForward} label={tr(en, 'Следующий трек', 'Next track')} disabled={!model?.canNext}
      action={() => send({ kind: 'next' })} />
    {!compact && <Button icon={loop === 'one' ? Repeat1 : Repeat2} label={tr(en, 'Повтор', 'Repeat') + ' · ' + repeat}
      disabled={!model || model.wave} pressed={!!loop && loop !== 'off' && !model?.wave} action={() => send({ kind: 'repeat' })} />}
  </div>
}

function PlaybackTools({ en, model }: { en: boolean; model: OverlayModel | null }) {
  const active = model?.active
  const volume = Math.round((model?.volume ?? 0) * 100)
  return <div className="overlay-tools">
    <Button icon={Heart} className="overlay-favorite"
      label={model?.favorite ? tr(en, 'Убрать из любимых', 'Remove from liked songs') : tr(en, 'В любимые', 'Like')}
      disabled={!active} pressed={!!model?.favorite} action={() => { if (active) send({ kind: 'favorite', id: active }) }} />
    {model?.wave && <Button icon={ThumbsDown} label={model.disliked ? tr(en, 'Отменить дизлайк', 'Remove dislike') :
      tr(en, 'Дизлайк в Wave', 'Dislike in Wave')} pressed={model.disliked} disabled={!active}
      action={() => { if (active) send({ kind: 'dislike', id: active }) }} />}
    <div className="overlay-volume">
      <Button icon={model?.muted ? VolumeX : Volume2} label={model?.muted ? tr(en, 'Включить звук', 'Unmute') : tr(en, 'Выключить звук', 'Mute')}
        action={() => send({ kind: 'mute' })} pressed={!!model?.muted} disabled={!model} />
      <input type="range" min={0} max={100} value={volume} aria-label={tr(en, 'Громкость', 'Volume')}
        aria-valuetext={volume + '%'} style={{ '--fill': (model?.muted ? 0 : volume) + '%' } as CSSProperties} disabled={!model}
        onChange={event => send({ kind: 'volume', value: event.currentTarget.valueAsNumber / 100 })} />
    </div>
    {model?.speed && <select aria-label={tr(en, 'Скорость воспроизведения', 'Playback speed')} value={model.rate}
      onChange={event => send({ kind: 'rate', value: Number(event.currentTarget.value) })}>
      {playbackRates.map(rate => <option value={rate} key={rate}>{rate}×</option>)}
    </select>}
  </div>
}

const Queue = memo(function Queue({ en, active, queue }: { en: boolean; active: number | null; queue: OverlayQueue }) {
  return <section className="overlay-queue" aria-label={tr(en, 'Очередь воспроизведения', 'Playback queue')}>
    <div className="overlay-queue-header">
      <h2>{tr(en, 'Очередь', 'Queue')} <span>{queue.count}</span></h2>
      {queue.count > overlayQueueLimit && <div>
        <Button icon={ChevronLeft} label={tr(en, 'Предыдущая страница', 'Previous page')} disabled={!queue.offset}
          action={() => send({ kind: 'queuePage', offset: queue.offset - overlayQueueLimit })} />
        <Button icon={ChevronRight} label={tr(en, 'Следующая страница', 'Next page')}
          disabled={queue.offset + overlayQueueLimit >= queue.count}
          action={() => send({ kind: 'queuePage', offset: queue.offset + overlayQueueLimit })} />
      </div>}
    </div>
    {queue.entries.length ? <ol key={queue.offset}>{queue.entries.map(entry => <li key={entry.id}>
      <button type="button" aria-current={entry.id === active || undefined} onClick={() => send({ kind: 'playEntry', id: entry.id })}>
        <span title={entry.title}>{entry.title}</span>
        <small title={entry.artist ?? undefined}>{entry.artist}</small>
        {entry.id === active && <AudioLines size={13} aria-hidden="true" />}
      </button>
    </li>)}</ol> : <p>{tr(en, 'Очередь пуста', 'The queue is empty')}</p>}
  </section>
})

function WaveActions({ model, en }: { model: OverlayModel | null; en: boolean }) {
  const searching = model?.waveStatus === 'searching'
  const waiting = model?.waveStatus === 'waiting'
  return <div className="overlay-wave-actions">
    <button type="button" className="overlay-wave-control" aria-pressed={!!model?.wave}
      title={model?.wave ? tr(en, 'Остановить Lumen Wave', 'Stop Lumen Wave') : tr(en, 'Запустить Lumen Wave', 'Start Lumen Wave')}
      onClick={() => send({ kind: 'wave' })}><AudioLines size={14} />Lumen Wave</button>
    {model?.wave && <Button icon={RefreshCw} label={tr(en, 'Перестроить очередь Wave', 'Rebuild Wave queue')}
      action={() => send({ kind: 'rebuild' })} />}
    {(searching || waiting) && <span role="status">{searching ? tr(en, 'Подбор треков…', 'Finding tracks…') : tr(en, 'Ожидание…', 'Waiting…')}</span>}
    {model?.waveDirection && !searching && !waiting && <span title={model.waveDirection}>{model.waveDirection}</span>}
    {model?.speed && <label className="overlay-pitch" title={tr(en, 'Сохранять высоту тона', 'Preserve pitch')}>
      <input type="checkbox" checked={model.pitch} onChange={event => send({ kind: 'pitch', value: event.currentTarget.checked })} />
      {tr(en, 'Тон', 'Pitch')}
    </label>}
  </div>
}

function useSurfaceStyle(view: OverlayView | null, art: OverlayArtwork | null): CSSProperties {
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  if (!view) return {}
  const { appearance, opacity, blur } = view
  const profile = resolveMotion(appearance.motion, reduced)
  const { tokens } = appearance
  const trackDuration = profile.groups.track ? Math.round((profile.reduce ? 150 : 280) * 100 / profile.speed) : 0
  return {
    '--overlay-bg': tokens.player, '--overlay-surface': tokens.surface, '--overlay-text': tokens.text,
    '--overlay-muted': tokens.muted, '--overlay-play': tokens.play, '--overlay-ink': tokens['play-ink'],
    '--overlay-accent': tokens.accent, '--overlay-hover': tokens.hover, '--overlay-edge': tokens.line,
    '--artwork-tint': appearance.theme === 'monochrome' ? tokens.accent : art?.tint ?? tokens.accent,
    '--overlay-opacity': opacity / 100, '--overlay-glow': appearance.glow / 100,
    '--overlay-blur': blur ? (3 + blur * .26) + 'px' : '0px',
    '--overlay-art-opacity': Math.min(.34, blur / 300),
    '--overlay-fade': (profile.groups.overlays ? overlayMotionTiming(profile) : 0) + 'ms',
    '--overlay-theme': (profile.groups.themes ? Math.round((profile.performance || profile.reduce ? 120 :
      profile.ultra ? 400 : 250) * 100 / profile.speed) : 0) + 'ms',
    '--overlay-track': trackDuration + 'ms',
    '--overlay-control': (profile.groups.controls ? Math.round(120 * 100 / profile.speed) : 0) + 'ms',
    '--overlay-favorite-motion': (profile.groups.favorites ? Math.round(140 * 100 / profile.speed) : 0) + 'ms',
  } as CSSProperties
}

function Overlay() {
  const view = useOverlay(state => state.view)
  const visible = useOverlay(state => state.visible)
  const track = useOverlay(state => state.track)
  const art = useOverlay(state => state.art)
  const model = useOverlay(state => state.model)
  const queue = useOverlay(state => state.queue)
  const toast = useOverlay(state => state.toast)
  const error = useOverlay(state => state.error)
  const [failure, setFailure] = useState(0)
  const style = useSurfaceStyle(view, art)
  useEffect(() => {
    if (!error) return
    setFailure(error)
    const timer = setTimeout(() => setFailure(0), 3500)
    return () => { clearTimeout(timer); setFailure(0) }
  }, [error])
  if (!view) return null
  const en = view.appearance.language === 'en'
  if (view.surface === 'toast') {
    if (!track || toast === 'hidden') return null
    const SoundSource = track.provider === 'soundcloud' ? Cloud : track.provider === 'local' ? HardDrive : AudioLines
    const source = track.provider === 'soundcloud' ? 'SoundCloud' :
      track.provider === 'local' ? tr(en, 'Локальная музыка', 'Local music') : track.provider
    return <article className="now-playing overlay-surface" key={track.key} data-toast={toast} style={style} aria-label="Lumen Now Playing">
      <Cover src={art?.src ?? null} />
      <Identity track={track} en={en}>
        <span className="now-source"><SoundSource size={11} />{source}</span>
      </Identity>
    </article>
  }
  if (!visible) return null
  const compact = view.mode === 'compact'
  const expanded = view.mode === 'expanded'
  const nextMode = overlayModes[(overlayModes.indexOf(view.mode) + 1) % overlayModes.length]!
  const modeName = { compact: tr(en, 'Компактный', 'Compact'), standard: tr(en, 'Стандартный', 'Standard'),
    expanded: tr(en, 'Расширенный', 'Expanded') }
  return <main className="overlay-player overlay-surface" aria-label="Lumen Overlay" data-mode={view.mode} style={style}
    onPointerEnter={() => send({ kind: 'hover', value: true })} onPointerLeave={() => send({ kind: 'hover', value: false })}>
    {view.blur > 0 && art?.src && <img aria-hidden="true" alt="" className="overlay-backdrop" src={art.src} draggable={false} />}
    <header className="overlay-header">
      <span className="overlay-brand"><AudioLines size={14} />Lumen Overlay</span>
      <Button icon={Layers} label={tr(en, 'Режим', 'Mode') + ' · ' + modeName[view.mode] + ' → ' + modeName[nextMode]}
        action={() => send({ kind: 'mode', mode: nextMode })} />
      <Button icon={ListMusic} label={expanded ? tr(en, 'Скрыть очередь', 'Hide queue') : tr(en, 'Открыть очередь', 'Open queue')}
        pressed={expanded} action={() => send({ kind: 'mode', mode: expanded ? 'standard' : 'expanded' })} />
      <Button icon={Pin} label={tr(en, 'Закрепить поверх окон', 'Keep above other windows')} pressed={view.pinned}
        action={() => send({ kind: 'pin' })} />
      <Button icon={MousePointer2} label={tr(en, 'Сквозные клики', 'Click-through')} pressed={view.passthrough}
        action={() => send({ kind: 'passthrough' })} />
      <Button icon={X} label={tr(en, 'Скрыть (Esc)', 'Hide (Esc)')} action={() => send({ kind: 'hide' })} />
    </header>
    <div className="overlay-current">
      <Cover src={art?.src ?? null} />
      <Identity track={track} en={en}>
        {model?.wave && <span className="overlay-wave"><AudioLines size={11} />Lumen Wave</span>}
      </Identity>
      {compact && <Transport compact en={en} model={model} />}
    </div>
    {!compact && <>
      <Progress key={model?.active ?? 'idle'} en={en} active={model?.active ?? null} />
      <Transport compact={false} en={en} model={model} />
      <PlaybackTools en={en} model={model} />
    </>}
    {expanded && <><WaveActions en={en} model={model} /><Queue en={en} active={model?.active ?? null} queue={queue} /></>}
    {!!failure && <div className="overlay-error" role="status">{tr(en, 'Не удалось выполнить действие.', 'Could not complete the action.')}</div>}
  </main>
}

const unsubscribe = api.onEvent(receive)
window.addEventListener('pagehide', unsubscribe, { once: true })
createRoot(document.getElementById('overlay-root')!).render(<Overlay />)
api.ready()
