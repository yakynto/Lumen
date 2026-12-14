import { openMetadata } from '../store/metadata'
import { rt } from './LyricsRecognitionSettings'
import { t } from '../renderer/language'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AudioLines, Clock3, ExternalLink, EyeOff, FolderOpen, FolderSearch, GripVertical, Heart, Info, ListEnd, ListPlus,
  MoreHorizontal, Music2, Pause, Play, Trash2, X } from 'lucide-react'
import { trackKey, type TrackKey } from '../types/track'
import type { LibraryTrack } from '../types/library'
import { artistName, Cover, duration, Empty, IconButton, ProviderIcon } from './ui'
import { canPlay, playback, startWave, useCurrentTrack, useIsPlaying } from '../store/usePlayback'
import { useReorderDrag } from './reorderDrag'
import { motion } from '../renderer/MotionController'

export function menuPlacement(button: HTMLButtonElement) {
  const bounds = button.getBoundingClientRect()
  const gutter = 8
  const gap = 5
  const below = window.innerHeight - bounds.bottom - gap - gutter
  const above = bounds.top - gap - 42
  const opensUp = below < 300 && above > below
  const width = Math.min(224, window.innerWidth - gutter * 2)
  return {
    left: Math.max(gutter, Math.min(bounds.right - width, window.innerWidth - width - gutter)), width,
    maxHeight: Math.max(60, opensUp ? above : below),
    ...(opensUp ? { bottom: window.innerHeight - bounds.top + gap } : { top: bounds.bottom + gap }),
  }
}

export interface TrackActions {
  select: (track: LibraryTrack) => void
  favorite: (track: LibraryTrack) => void
  addToPlaylists: (tracks: readonly TrackKey[], complete?: () => void) => void
  sourceName: (id: string) => string
  play: (track: LibraryTrack, queue?: LibraryTrack[]) => void
  enqueue: (track: LibraryTrack, next?: boolean) => void
  relocate: (track: LibraryTrack) => void
  remove: (track: LibraryTrack) => void
  openSource: (track: LibraryTrack) => void
}

export interface TrackSelection {
  active: boolean
  keys: ReadonlySet<string>
  choose: (key: string, range: boolean) => void
}

export function TrackMenu({ track, actions, queue, onRemove, onHide, toggleCurrent = false }: {
  track: LibraryTrack; actions: TrackActions; queue: LibraryTrack[]; toggleCurrent?: boolean
  onRemove?: ((track: LibraryTrack) => void) | undefined
  onHide?: ((track: LibraryTrack) => void) | undefined
}) {
  const [position, setPosition] = useState<ReturnType<typeof menuPlacement> | null>(null)
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = () => anchor.current?.querySelector('button')
  useLayoutEffect(() => {
    if (open || !position) return
    const fade = motion.finishOpacity(menu.current, 'overlays')
    if (!fade) { setPosition(null); return }
    let active = true
    void fade.then(() => { if (active) setPosition(null) })
    return () => { active = false }
  }, [open, position])
  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !anchor.current?.contains(event.target) && !menu.current?.contains(event.target)) {
        setOpen(false)
      }
    }
    const closeOnScroll = (event: Event) => {
      if (!(event.target instanceof Node) || !menu.current?.contains(event.target)) setOpen(false)
    }
    const closeOnResize = () => setOpen(false)
    document.addEventListener('pointerdown', closeOutside)
    window.addEventListener('scroll', closeOnScroll, true)
    window.addEventListener('resize', closeOnResize)
    menu.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      window.removeEventListener('scroll', closeOnScroll, true)
      window.removeEventListener('resize', closeOnResize)
    }
  }, [open])
  const run = (action: () => void) => {
    setOpen(false)
    trigger()?.focus({ preventScroll: true })
    action()
  }
  return <div className="track-menu-anchor" ref={anchor}>
    <IconButton icon={MoreHorizontal} label={t("Действия · ") + track.title} aria-expanded={open} onClick={event => {
      if (!open) setPosition(menuPlacement(event.currentTarget))
      setOpen(!open)
    }} />
    {position && createPortal(<div ref={menu} className="track-menu" style={position} data-open={open} inert={!open}
      role="group" aria-label={t("Действия с треком")}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          setOpen(false)
          trigger()?.focus({ preventScroll: true })
          return
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
          (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
        event.preventDefault()
        buttons[next]?.focus()
      }}>
      <button type="button" onClick={() => run(() => openMetadata(track))}><Music2 size={15} />{rt('Информация о композиции', 'Song information')}</button>
      <button type="button" onClick={() => run(() => actions.select(track))}><Info size={15} />{t("Информация")}</button>
      <button type="button" onClick={() => run(() => actions.favorite(track))}><Heart size={15} />
        {track.favorite ? t("Убрать из любимых") : t("В любимые")}</button>
      {canPlay(track) && <>
        {toggleCurrent
          ? <button type="button" onClick={() => run(playback.toggle)}><Pause size={15} />{t("Пауза")}</button>
          : <button type="button" onClick={() => run(() => actions.play(track, queue))}><Play size={15} />{t("Воспроизвести")}</button>}
        <button className="menu-divider" type="button" onClick={() => run(() => actions.enqueue(track, true))}><ListPlus size={15} />{t("Играть следующим")}</button>
        <button type="button" onClick={() => run(() => actions.enqueue(track))}><ListEnd size={15} />{t("Добавить в очередь")}</button>
      </>}
      {track.providerId === 'local' && track.missing && <button type="button" onClick={() => run(() => actions.relocate(track))}>
        <FolderSearch size={15} />{t("Найти файл")}</button>}
      {track.providerId === 'local' && !track.missing && <button type="button" onClick={() => run(() => actions.openSource(track))}>
        <FolderOpen size={15} />{t("Открыть расположение файла")}</button>}
      {track.providerId === 'soundcloud' && typeof track.metadata.permalink === 'string' &&
        <button type="button" onClick={() => run(() => actions.openSource(track))}>
          <ExternalLink size={15} />{t("Открыть на SoundCloud")}</button>}
      <button type="button" onClick={() => run(() => startWave({ kind: 'track',
        track: { providerId: track.providerId, trackId: track.trackId } }, track.title))}>
        <AudioLines size={15} />{t('Запустить волну по треку')}
      </button>
      {(track.artist || track.metadata.artistCredit) && <button type="button" onClick={() => run(() => startWave({ kind: 'artist',
        track: { providerId: track.providerId, trackId: track.trackId } },
      typeof track.metadata.artistCredit === 'string' ? track.metadata.artistCredit : track.artist ?? ''))}>
        <AudioLines size={15} />{t('Запустить волну по исполнителю')}
      </button>}
      <button className="menu-divider track-menu-add-playlist" type="button"
        onClick={() => run(() => actions.addToPlaylists([track]))}>
        <ListPlus size={15} aria-hidden="true" />{t('Добавить в плейлист')}
      </button>
      {onRemove && <button type="button" onClick={() => run(() => onRemove(track))}><X size={15} />{t("Убрать из плейлиста")}</button>}
      {onHide && <button type="button" onClick={() => run(() => onHide(track))}><EyeOff size={15} />{t("Скрыть рекомендацию")}</button>}
      {!track.searchOnly && ['local', 'soundcloud'].includes(track.providerId) && <button className="menu-divider" type="button" onClick={() => run(() => actions.remove(track))}>
        <Trash2 size={15} />{t("Убрать из медиатеки")}</button>}
    </div>, document.body)}
  </div>
}

export function groupTracks(tracks: LibraryTrack[], groupBy?: 'none' | 'artist' | 'album' | 'genre') {
  const groups = new Map<string, LibraryTrack[]>()
  for (const track of tracks) {
    const key = groupBy === 'artist' ? artistName(track) : groupBy === 'album' ? track.album || t("Без альбома") :
      groupBy === 'genre' ? String(track.metadata.genre || t("Жанр не указан")) : ''
    const group = groups.get(key) ?? []
    group.push(track)
    groups.set(key, group)
  }
  return groups
}

export function TrackList({ tracks, actions, selected, empty = t("Треки не найдены"), groupBy, limit = 120, onMove, onRemove,
  selection, showFavorite = false }: {
  tracks: LibraryTrack[]; actions: TrackActions; selected: string | null; empty?: string
  groupBy?: 'none' | 'artist' | 'album' | 'genre'; limit?: number
  onMove?: ((track: LibraryTrack, target: LibraryTrack) => void) | undefined
  onRemove?: ((track: LibraryTrack) => void) | undefined
  selection?: TrackSelection
  showFavorite?: boolean
}) {
  const [visible, setVisible] = useState(limit)
  const drag = useReorderDrag<string>('playlist', (from, to) => {
    const source = tracks.find(track => trackKey(track) === from)
    const target = tracks.find(track => trackKey(track) === to)
    if (source && target) onMove?.(source, target)
  })
  const current = useCurrentTrack()
  const activeKey = current && trackKey(current)
  const playing = useIsPlaying()
  if (!tracks.length) return <Empty icon={Music2} title={empty} />
  const groups = groupTracks(tracks.slice(0, visible), groupBy)
  return <div className={'track-list' + (onMove ? ' reorderable' : '') + (showFavorite ? ' track-list-with-favorite' : '')} aria-label={t("Треки")}>
    <div className="track-header track-grid">
      <span>#</span><span>{t("Название")}</span><span className="track-album">{t("Альбом")}</span>
      <span className="track-source">{t("Источник")}</span>{showFavorite && <span />}
      <span className="column-time"><Clock3 size={14} aria-label={t("Длительность")} /></span><span />
    </div>
    {[...groups].map(([group, rows]) => <div key={group} className="track-group">
      {group && <h3 className="group-title">{group}</h3>}
      {rows.map((track, index) => {
        const key = trackKey(track)
        const active = activeKey === key
        const choosing = selection?.active
        const label = active && playing ? t("Пауза") : t("Воспроизвести")
        return <div key={key}
        className={'track-row track-grid' + (!choosing && selected === key ? ' is-selected' : '') + (active ? ' is-current' : '') +
          (choosing ? ' track-row-choosing' : '') + (choosing && selection.keys.has(key) ? ' is-checked' : '') + drag.classFor(key)}
        {...(onMove ? drag.row(key) : {})}
        onClick={selection && (event => {
          if (event.detail > 1 || (!selection.active && !event.ctrlKey && !event.shiftKey)) return
          if (!(event.target instanceof Element) || event.target.closest('input, a, .track-menu-anchor, .track-menu')) return
          selection.choose(key, event.shiftKey)
        })}
        onContextMenu={event => {
          event.preventDefault()
          if (event.target instanceof Element && event.target.closest('.track-menu')) return
          event.currentTarget.querySelector<HTMLButtonElement>('.track-menu-anchor > button')?.click()
        }}>
        <span className="track-row-controls">
        {onMove && <button type="button" className="playlist-grip" {...drag.handle(key)}
          title={t("Перетащите или нажмите Alt+↑ / Alt+↓")}
          aria-label={t("Изменить порядок · ") + track.title}
          onKeyDown={event => {
            if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
            event.preventDefault()
            const target = tracks[index + (event.key === 'ArrowUp' ? -1 : 1)]
            if (target) onMove(track, target)
          }}><GripVertical size={13} /></button>}
        {choosing ? <input className="track-select-check" type="checkbox" checked={selection.keys.has(key)}
          aria-label={t('Выбрать трек · ') + track.title} onChange={event => {
            selection.choose(key, event.nativeEvent instanceof MouseEvent && event.nativeEvent.shiftKey)
          }} /> : canPlay(track) ? <button type="button" className={'track-play' + (active ? ' active-track' : '')}
          aria-label={label + ' · ' + track.title} title={label} onClick={event => {
            if (selection && (event.ctrlKey || event.shiftKey)) return
            if (active) playback.toggle()
            else actions.play(track, tracks)
          }}>
          <span className="track-number">{index + 1}</span>{active && playing ? <Pause size={14} /> : <Play size={14} />}
        </button> : <span className="track-number">{index + 1}</span>}
        </span>
        <button type="button" className="track-identity" onClick={event => {
          if (selection && (selection.active || event.ctrlKey || event.shiftKey)) return
          actions.select(track)
        }} onDoubleClick={event => {
          if (selection && (selection.active || event.ctrlKey || event.shiftKey)) return
          if (canPlay(track)) actions.play(track, tracks)
        }} title={track.title}>
          <Cover track={track} /><span className="track-text"><strong>{track.title}</strong>
            <small className={track.missing ? 'missing-file' : undefined}>{track.missing ? t("Файл недоступен") : artistName(track)}</small></span>
        </button>
        <span className="track-album truncate" title={track.album ?? ''}>{track.album || '—'}</span>
        {track.providerId === 'soundcloud' && typeof track.metadata.permalink === 'string'
          ? <a className="track-source source-label" href={track.metadata.permalink} target="_blank" rel="noreferrer"
            title={t("Открыть на SoundCloud · ") + track.title}><ProviderIcon provider={track.providerId} /><span className="truncate">SoundCloud</span></a>
          : <span className="track-source source-label"><ProviderIcon provider={track.providerId} /><span className="truncate">{actions.sourceName(track.providerId)}</span></span>}
        {(showFavorite || onRemove) && <IconButton className="track-row-favorite" icon={Heart}
          label={(track.favorite ? t("Убрать из любимых") : t("В любимые")) + (showFavorite ? ' · ' + track.title : '')}
          aria-pressed={track.favorite} onClick={event => {
            event.stopPropagation()
            actions.favorite(track)
          }} />}
        <span className="column-time">{duration(track.durationMs)}</span>
        <TrackMenu track={track} actions={actions} queue={tracks} onRemove={onRemove} />
      </div>})}
    </div>)}
    {tracks.length > visible && <button className="button show-more" onClick={() => setVisible(visible + limit)}>{t("Показать ещё (")}{tracks.length - visible})
    </button>}
  </div>
}
