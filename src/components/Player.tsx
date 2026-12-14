import { Scene } from './EffectsCanvas'
import { t } from '../renderer/language'
import { ThemeSwitchButton } from './ThemeSwitchButton'
import {
  Cloud, FolderSearch, Heart, ListMusic, Maximize, Minimize, PanelRightClose, Pause, Play,
  GripVertical, Pencil, Repeat1, Repeat2, Shuffle, SkipBack, SkipForward, Volume2, VolumeX, X,
  Image, ImageOff, LocateFixed,
} from 'lucide-react'
import type { LibraryTrack } from '../types/library'
import { artistName, Cover, duration, IconButton, ProviderIcon } from './ui'
import { canPlay, playback, usePlayback, useCurrentTrack } from '../store/usePlayback'
import { currentTrack, isRunning, queueNavigation, type PlayerState } from '../playback/PlaybackEngine'
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { progressKey, usePlaybackProgress } from '../renderer/usePlaybackProgress'
import { usePreferences } from '../store/preferences'
import { trackKey } from '../types/track'
import { ArtworkAtmosphere } from './ArtworkAtmosphere'
import { useQueueNavigation } from './useQueueNavigation'
import { useReorderDrag } from './reorderDrag'
import type { FullscreenAppearance } from '../types/settings'
import { fullscreenBackdrops } from './FullscreenBackdrop'
import demoCover from '../renderer/assets/vinyl.jpg'
import { WaveBadge, WaveControls } from './WaveControls'
import { PlaybackSpeedControl } from './PlaybackSpeedControl'
import { LayoutCanvas, layoutSlot, type LayoutSlot } from './LayoutCanvas'
import { LayoutEditor } from './LayoutEditor'
import { lt } from './LayoutLibrary'
import { activeLayout, useFullscreenLayouts } from '../store/fullscreenLayouts'
import { builtinLayout, layoutParts, type LayoutDesign } from '../types/fullscreenLayout'
import { changeItems, resolvedItem } from '../renderer/layoutGeometry'
import { classicLayout, useClassicReference } from './classicLayoutReference'
import { FullscreenLyrics, LyricsControl, LyricsIcon } from './LyricsControl'

const fill = (value: number) => ({ '--range-fill': Math.min(100, Math.max(0, value)) + '%' }) as CSSProperties

const plainSlot: LayoutSlot = (_id, content) => content

function Transport({ selected, start, preview = false, slot = plainSlot }: {
  selected: LibraryTrack | undefined; start?: (track: LibraryTrack) => void; preview?: boolean; slot?: LayoutSlot
}) {
  const state = usePlayback()
  const { mode, queue, phase } = state
  const wave = mode === 'wave'
  const shuffle = !wave && state.shuffle
  const repeat = wave ? 'off' : state.repeat
  const current = currentTrack(state)
  const { canPrevious, canNext } = queueNavigation(state)
  const playing = isRunning(phase)
  const { step, toggle, toggleShuffle, toggleRepeat } = playback
  const repeatLabel = { off: t("выключен"), one: t("один трек"), all: t("вся очередь") }[repeat]
  return <div className="transport">
    {slot('shuffle', <IconButton icon={Shuffle} label={t("Перемешивание")} className="transport-mode" aria-pressed={shuffle}
      disabled={wave} onClick={preview ? undefined : toggleShuffle} />)}
    {slot('previous', <IconButton icon={SkipBack} label={t("Предыдущий трек")} disabled={!canPrevious} onClick={preview ? undefined : () => step(-1)} />)}
    {slot('play', <IconButton icon={playing ? Pause : Play} label={playing ? t("Пауза") : t("Воспроизвести")} className="play-key"
      disabled={!(playing || current && canPlay(current) || selected && canPlay(selected) || !current && queue.length)}
      onClick={preview ? undefined : () => {
        if (playing || current && canPlay(current) || !current && queue.length) void toggle()
        else if (selected && canPlay(selected)) start?.(selected)
        else void playback.resume()
      }} />)}
    {slot('next', <IconButton icon={SkipForward} label={t("Следующий трек")}
      disabled={!canNext} onClick={preview ? undefined : () => step(1)} />)}
    {slot('repeat', <IconButton icon={repeat === 'one' ? Repeat1 : Repeat2} label={t("Повтор · ") + repeatLabel} className="transport-mode" disabled={wave}
      aria-pressed={repeat !== 'off'} onClick={preview ? undefined : toggleRepeat} />)}
  </div>
}

const progressOptions = {
  store: playback.store, fill: '--range-fill', format: duration, unknownDuration: '—:—',
  read: ({ active, position, duration, phase, error, playbackRate, progressRevision }: PlayerState<LibraryTrack>) => ({
    active, position, duration, playing: phase === 'Playing', rate: playbackRate, revision: progressRevision,
    enabled: !!duration && active !== null && phase !== 'Loading' && !error,
  }),
}

const Progress = memo(function Progress({ label, preview = false, slot = plainSlot }: { label: string; preview?: boolean; slot?: LayoutSlot }) {
  const { inputRef, elapsedRef, durationRef } = usePlaybackProgress(progressOptions, !preview)
  return <div className="progress">
    {slot('elapsed', <span ref={elapsedRef} />)}{slot('progress', <input ref={inputRef} type="range" min={0} step="any" defaultValue={0} readOnly={preview}
      onKeyDown={preview ? undefined : event => progressKey(event, playback.seek)}
      onChange={preview ? undefined : event => playback.seek(Number(event.currentTarget.value))}
      aria-label={label} />)}
    {slot('duration', <span ref={durationRef} />)}
  </div>
})

export function PlayerBar({ queueOpen, toggleQueue, expand, selected, start, onFavorite, fullscreen }: {
  queueOpen: boolean; toggleQueue: () => void; expand: () => void; selected: LibraryTrack | undefined
  start: (track: LibraryTrack) => void; onFavorite: (track: LibraryTrack) => void; fullscreen: boolean
}) {
  const state = usePlayback()
  const current = currentTrack(state)
  const { error, phase } = state
  const track = current ?? selected
  const identity = track && trackKey(track)
  const glow = usePreferences(state => state.glow)
  const wave = state.mode === 'wave'
  return <footer className="player-bar" data-wave={wave} aria-label={t("Плеер")}>
    <ArtworkAtmosphere artwork={track?.artwork} enabled={glow && !!track} fallbackColor="transparent" />
    <div className="player-identity">
      <Cover track={track} animated /><span className="track-text"><strong key={'title-' + identity} className="motion-track-copy"
        title={track?.title}>{track?.title ?? t("Нет текущего трека")}</strong>
        <span className="player-subtitle">
          <small key={'artist-' + identity} className="motion-track-copy" title={error ? t(error) : undefined}>{phase === 'Loading' ? t("Загрузка…") : phase === 'Buffering' ? t("Буферизация…") :
            t(error) || (track ? artistName(track) : t("Выберите трек в медиатеке"))}</small>
          {wave && <span className="player-wave-badge" title="Lumen Wave"><WaveBadge /></span>}
        </span>
      </span>
      <IconButton icon={Heart} label={track?.favorite ? t("Убрать из любимых") : t("В любимые")} disabled={!track}
        aria-pressed={!!track?.favorite} onClick={() => { if (track) onFavorite(track) }} />
    </div>
    <div className="player-center"><Transport selected={selected} start={start} /><Progress label={t("Позиция воспроизведения")} /></div>
    <div className="player-tools">
      <div className="player-wave-slot">{wave && <WaveControls track={current} />}</div>
      <div className="volume-tools"><Volume /><PlaybackSpeedControl providerId={track?.providerId ?? 'local'} active={!fullscreen} /></div>
      <div className="player-cloud-slot">
        {current?.providerId === 'soundcloud' && phase !== 'Error' && phase !== 'Idle' && <SoundCloudWidgetToggle />}
      </div>
      <LyricsControl track={current} fullscreen={fullscreen} />
      <IconButton icon={ListMusic} label={t("Очередь")} onClick={toggleQueue} aria-expanded={queueOpen} />
      <IconButton id="enter-fullscreen" icon={Maximize} label={t("Полноэкранный плеер")} onClick={expand} />
    </div>
  </footer>
}

function SoundCloudWidgetToggle() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])
  return <IconButton icon={Cloud} label={open ? t("Закрыть плеер SoundCloud") : t("Открыть плеер SoundCloud")}
    aria-controls="soundcloud-playback-widget" aria-expanded={open} onClick={() => setOpen(!open)} />
}

function Volume({ preview = false }: { preview?: boolean }) {
  const { muted, volume } = usePlayback()
  const { mute, setVolume } = playback
  return <div className="volume"><IconButton icon={muted ? VolumeX : Volume2}
    label={muted ? t("Включить звук") : t("Выключить звук")} aria-pressed={muted} onClick={preview ? undefined : mute} />
    <input type="range" min={0} max={100} value={Math.round(volume * 100)} style={fill(muted ? 0 : volume * 100)}
      readOnly={preview} onChange={preview ? undefined : event => setVolume(Number(event.currentTarget.value) / 100)}
      aria-label={t("Громкость")} /></div>
}

function Queue({ inDrawer = false, open = true }: { inDrawer?: boolean; open?: boolean }) {
  const { queue, active } = usePlayback()
  const drag = useReorderDrag('queue', playback.move)
  const navigation = useQueueNavigation(open, active, queue)
  return <section className="queue" aria-label={t("Очередь")}>
    <div className="queue-heading"><h2>{!inDrawer && <ListMusic size={16} />}{inDrawer ? t("Треки") + ' · ' : t("Очередь · ")}{queue.length}</h2>
      {navigation.outside && <IconButton className="queue-return" icon={LocateFixed} label={t("К текущему треку")} onClick={navigation.reveal} />}
      {!!queue.length && <button className="text-button" onClick={playback.clear}>{t("Очистить")}</button>}</div>
    {queue.length ? <div className="queue-items" ref={navigation.list}>{queue.map(({ id, track }, index) => <div key={id} ref={id === active ? navigation.current : undefined}
      className={'queue-row' + (id === active ? ' current-entry' : '') + drag.classFor(id)} {...drag.row(id)}>
      <span className="queue-grip" role="button" tabIndex={0} {...drag.handle(id)}
        title={t("Перетащите или нажмите Alt+↑ / Alt+↓")} aria-label={t("Изменить порядок · ") + track.title}
        onKeyDown={event => {
          if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
          event.preventDefault()
          const target = queue[index + (event.key === 'ArrowUp' ? -1 : 1)]
          if (target) playback.move(id, target.id)
        }}>
        <GripVertical size={14} /></span>
      <button className="truncate" type="button" title={track.title} aria-current={id === active || undefined}
        onClick={() => { playback.leaveWave(); void playback.start(id) }}>{track.title}</button>
      <IconButton icon={X} label={t("Убрать из очереди · ") + track.title} onClick={() => playback.remove(id)} />
    </div>)}</div>
      : <p>{t("Очередь пуста")}</p>}
  </section>
}

export function TrackPanel({ open, track, glow, queueOnly, close, source, onFavorite, start, relocate }: {
  track: LibraryTrack | undefined; glow: boolean; close: () => void
  open: boolean; queueOnly: boolean
  source: (id: string) => string; onFavorite: (track: LibraryTrack) => void
  start: (track: LibraryTrack) => void; relocate: (track: LibraryTrack) => void
}) {
  const state = usePlayback()
  const activeTrack = currentTrack(state)
  const inQueue = activeTrack ?? track
  const same = activeTrack && track && trackKey(activeTrack) === trackKey(track)
  const playing = same && isRunning(state.phase)
  if (queueOnly) return <aside className="track-panel track-panel-queue" aria-label={t("Очередь")}>
    <div className="panel-heading"><h2>{t("Очередь")}</h2>
      <IconButton icon={PanelRightClose} label={t("Свернуть правую панель")} onClick={close} /></div>
    {inQueue && <div className="queue-preview">
      <Cover track={inQueue} animated /><span className="track-text">
        <strong title={inQueue.title}>{inQueue.title}</strong>
        <small>{artistName(inQueue)}</small>
      </span>
    </div>}
    <Queue open={open} inDrawer />
  </aside>
  return <aside className="track-panel" aria-label={t("Текущий трек и очередь")}>
    <ArtworkAtmosphere artwork={(activeTrack ?? track)?.artwork} enabled={glow} />
    <div className="track-panel-body">
    <div className="panel-heading"><h2>{track ? t("О треке") : t("Сейчас играет")}</h2>
      <IconButton icon={PanelRightClose} label={t("Свернуть правую панель")} onClick={close} /></div>
    <Cover track={track} animated large className="feature-cover" />
    {track ? <>
      <div className="selected-heading"><div className="track-text"><strong title={track.title}>{track.title}</strong>
        <small>{artistName(track)}</small></div>
      <IconButton icon={Heart} label={track.favorite ? t("Убрать из любимых") : t("В любимые")} aria-pressed={track.favorite}
        onClick={() => onFavorite(track)} /></div>
      {track.missing ? <button type="button" className="button track-panel-action" onClick={() => relocate(track)}>
        <FolderSearch size={16} />{t(" Найти файл")}</button> : canPlay(track) &&
        <button type="button" className="button track-panel-action" onClick={() => same ? playback.toggle() : start(track)}>
          {playing ? <Pause size={15} /> : <Play size={15} />}{playing ? t("Пауза") : t("Воспроизвести")}</button>}
      <section className="track-info"><h2>{t("Информация")}</h2>
        <dl>
          <div><dt>{t("Альбом")}</dt><dd title={track.album ?? ''}>{track.album || '—'}</dd></div>
          <div><dt>{t("Источник")}</dt><dd className="source-label"><ProviderIcon provider={track.providerId} />{source(track.providerId)}</dd></div>
          <div><dt>{t("Длительность")}</dt><dd>{duration(track.durationMs)}</dd></div>
          {typeof track.metadata.codec === 'string' && <div><dt>{t("Кодек")}</dt><dd title={track.metadata.codec}>{track.metadata.codec}</dd></div>}
          {typeof track.metadata.sampleRate === 'number' && <div><dt>{t("Частота")}</dt><dd>{track.metadata.sampleRate}{t(" Гц")}</dd></div>}
          {typeof track.metadata.genre === 'string' && <div><dt>{t("Жанр")}</dt><dd title={track.metadata.genre}>{track.metadata.genre}</dd></div>}
          {typeof track.metadata.year === 'number' && <div><dt>{t("Год")}</dt><dd>{track.metadata.year}</dd></div>}
          {typeof track.metadata.bitrate === 'number' && <div><dt>{t("Битрейт")}</dt><dd>{Math.round(track.metadata.bitrate / 1000)}{t(" кбит/с")}</dd></div>}
        </dl>
      </section>
    </> : <div className="selected-heading"><div className="track-text">
      <strong>{t("Нет текущего трека")}</strong><small>{t("Выберите трек, чтобы увидеть детали.")}</small>
    </div></div>}
    <Queue open={open} />
    </div>
  </aside>
}

export function FullscreenPreview({ appearance, glow, track }: { appearance: FullscreenAppearance; glow: boolean; track: LibraryTrack | undefined }) {
  const frame = useRef<HTMLDivElement>(null)
  const interfaceScale = usePreferences(state => state.scale)
  const [dimensions, setDimensions] = useState({ width: 0, height: 0, ratio: 0 })
  useLayoutEffect(() => {
    const element = frame.current!
    const fit = () => {
      const width = Math.max(1, Math.round(screen.width * 100 / interfaceScale))
      const height = Math.max(1, Math.round(screen.height * 100 / interfaceScale))
      setDimensions({ width, height, ratio: element.clientWidth / width })
    }
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    window.addEventListener('resize', fit)
    fit()
    return () => { observer.disconnect(); window.removeEventListener('resize', fit) }
  }, [interfaceScale])
  const { width, height, ratio } = dimensions
  return <div className="fullscreen-preview" ref={frame} style={{ height: height * ratio }} inert aria-hidden="true">
    {ratio > 0 && <div className="fullscreen-preview-canvas" style={{ width, height, transform: `scale(${ratio})` }}>
      <FullscreenLayout glow={glow} appearance={appearance} track={track} preview />
    </div>}
  </div>
}

export function FullscreenPlayer(props: {
  rootRef: RefObject<HTMLElement | null>;
  close: () => void; closing: boolean; track: LibraryTrack | undefined; glow: boolean; start: (track: LibraryTrack) => void
  onFavorite: (track: LibraryTrack) => void; startEditing?: boolean
}) {
  const appearance = usePreferences()
  return <FullscreenLayout {...props} appearance={appearance} />
}

function FullscreenLayout({ rootRef, close, closing, track, glow, start, onFavorite, appearance, preview = false, startEditing = false }: {
  rootRef?: RefObject<HTMLElement | null>
  close?: () => void; closing?: boolean; track?: LibraryTrack | undefined; glow: boolean
  start?: (track: LibraryTrack) => void; onFavorite?: (track: LibraryTrack) => void
  appearance: FullscreenAppearance; preview?: boolean; startEditing?: boolean
}) {
  const current = useCurrentTrack()
  const { error, queue, mode } = usePlayback()
  const [queueOpen, setQueueOpen] = useState(false)
  const layoutLibrary = useFullscreenLayouts()
  const storedDesign = activeLayout(layoutLibrary)
  const [edit, setEdit] = useState<LayoutDesign>()
  const [lyricsOpen, setLyricsOpen] = useState<boolean | null>(null)
  const [lyricsOnly, setLyricsOnly] = useState(false)
  const storedLyrics = !resolvedItem(storedDesign, 'lyrics').hidden
  const showLyrics = lyricsOpen ?? storedLyrics
  const temporary = showLyrics && !storedLyrics
  const lyricsDesign = temporary ? builtinLayout('Lyrics') : storedDesign
  const onlyLyrics = showLyrics && lyricsOnly && !edit
  const displayDesign = onlyLyrics ? changeItems(lyricsDesign, {
    ...Object.fromEntries(layoutParts.filter(part => part !== 'lyrics').map(part => [part, { hidden: true }])),
    lyrics: { x: 50, y: 50, width: 84, height: 94, scale: 100 },
  }) : showLyrics ? lyricsDesign : changeItems(storedDesign, { lyrics: { hidden: true } })
  const positioned = !!edit || temporary || layoutLibrary.active !== 'Classic'
  const hasClassic = !positioned || !!edit || displayDesign.classicReference === true
  const fullRoot = useRef<HTMLElement>(null)
  const openedOnMount = useRef(false)
  const { fullscreenScale, fullscreenCover, fullscreenText, fullscreenControls, fullscreenProgress, fullscreenStyle } = appearance
  const stage = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(fullscreenScale / 100)
  const shown = current ?? track
  const identity = shown && trackKey(shown)
  const artwork = shown ?? (preview ? { artwork: demoCover } : undefined)
  useLayoutEffect(() => {
    if (!hasClassic) return
    const frame = stage.current!
    const block = content.current!
    const fit = () => {
      const style = getComputedStyle(frame)
      const width = frame.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const height = frame.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
      setScale(Math.min(fullscreenScale / 100, width / block.offsetWidth, height / block.offsetHeight))
    }
    const observer = new ResizeObserver(fit)
    observer.observe(frame)
    observer.observe(block)
    fit()
    return () => observer.disconnect()
  }, [hasClassic, fullscreenScale, fullscreenCover, fullscreenText, fullscreenControls, fullscreenProgress])
  const reference = useClassicReference(fullRoot, hasClassic && positioned, appearance, identity, mode === 'wave')
  function beginEdit() {
    setQueueOpen(false)
    setLyricsOnly(false)
    setEdit(temporary ? lyricsDesign : layoutLibrary.active === 'Classic' ? classicLayout : storedDesign)
  }
  useLayoutEffect(() => {
    if (startEditing && !closing && !openedOnMount.current) {
      const frame = requestAnimationFrame(() => { openedOnMount.current = true; beginEdit() })
      return () => cancelAnimationFrame(frame)
    }
  }, [startEditing, closing])
  const endEdit = () => {
    setEdit(undefined)
    document.getElementById('edit-fullscreen-layout')?.focus({ preventScroll: true })
  }
  const Root = preview ? 'div' : 'main'
  const { component: Backdrop, followsCover } = fullscreenBackdrops[fullscreenStyle]
  const backdrop = <Backdrop key={edit ? 'editor' : positioned ? displayDesign.base : 'classic'}
    artwork={artwork?.artwork} glow={glow} appearance={appearance} />
  const cover = <Cover track={artwork} animated large className="feature-cover" />
  const title = shown?.title ?? t("Ничего не играет")
  const text = preview ? <p className="full-track-title">{title}</p> :
    <h1 key={'title-' + (shown && trackKey(shown))} className="full-track-title motion-track-copy" title={shown?.title}>{title}</h1>
  const artist = (shown || preview || edit) && <p key={'artist-' + (shown && trackKey(shown))}
    className={preview ? undefined : 'motion-track-copy'}>{shown ? artistName(shown) : 'Lumen'}</p>
  const favorite = (current || edit) && <IconButton icon={Heart} className="full-favorite" aria-pressed={!!current?.favorite}
    disabled={!current} label={current?.favorite ? t("Убрать из любимых") : t("В любимые")}
    onClick={() => { if (current) onFavorite?.(current) }} />
  const queueButton = <button type="button" className="button full-queue-toggle" aria-expanded={queueOpen}
    aria-controls={preview ? undefined : 'full-queue'}
    onClick={preview ? undefined : () => setQueueOpen(open => !open)}><ListMusic size={17} />{t("Очередь")}<small>{queue.length}</small></button>
  const queuePanel = !preview && <div id="full-queue" hidden={!queueOpen}>{queueOpen && <Queue />}</div>
  const controls = <div className="full-controls layout-controls">
    {layoutSlot('cover', cover)}
    {layoutSlot('title', text)}
    {layoutSlot('artist', artist)}
    {layoutSlot('favorite', favorite)}
    <Progress label={t("Позиция воспроизведения")} preview={preview} slot={layoutSlot} />
    <Transport selected={track} {...(start ? { start } : {})} preview={preview} slot={layoutSlot} />
    {layoutSlot('volume', <Volume preview={preview} />)}
    {layoutSlot('speed', <PlaybackSpeedControl providerId={shown?.providerId ?? 'local'} active={!closing && !edit && !preview} />)}
    {layoutSlot('queue', queueButton)}
    {layoutSlot('logo', <ThemeSwitchButton />)}
    {layoutSlot('lyrics', <FullscreenLyrics track={current} preview={preview || !!edit} />)}
    {!preview && (mode === 'wave' || edit) && <>
      {layoutSlot('wave-badge', <WaveBadge />)}
      <WaveControls track={mode === 'wave' ? current : undefined} slot={layoutSlot} />
    </>}
    {error && !edit && <p className="playback-status layout-playback-status" role="status">{t(error)}</p>}
  </div>
  const classicStage = <div className="full-stage" ref={stage}>
    <div className="full-content" ref={content} style={{
      zoom: scale,
      '--full-cover-size': fullscreenCover / 100,
      '--full-text-size': fullscreenText / 100,
      '--full-control-size': fullscreenControls / 100,
      '--full-progress-size': fullscreenProgress / 100,
    } as CSSProperties}>
      {cover}
      <div className="full-controls">
        {preview ? text : <div className={current ? 'full-title-with-favorite' : undefined}>{text}{current && favorite}</div>}
        {(shown || preview) && artist}
        {error && <p className="playback-status" role="status">{t(error)}</p>}
        <Progress label={t("Позиция воспроизведения")} preview={preview} />
        <Transport selected={track} {...(start ? { start } : {})} preview={preview || !!edit} />
        <div className="volume-tools"><Volume preview={preview || !!edit} />
          {!preview && <PlaybackSpeedControl providerId={shown?.providerId ?? 'local'} active={!closing && !edit} />}
        </div>
      </div>
    </div>
  </div>
  const nativeWave = !preview && hasClassic && mode === 'wave'
  const editButton = !preview && <IconButton id="edit-fullscreen-layout" icon={Pencil} label={lt('Редактировать расположение', 'Edit layout')}
    aria-pressed={!!edit} onClick={edit ? endEdit : beginEdit} />
  return <Root ref={node => { fullRoot.current = node; if (rootRef) rootRef.current = node }} inert={closing || undefined}
    data-fullscreen-style={fullscreenStyle} data-background-source={appearance.fullscreenBackgroundSource}
    data-lyrics-only={onlyLyrics || undefined}
    data-lyrics-stage={showLyrics && !edit && (temporary || layoutLibrary.active === 'Lyrics') ?
      mode === 'wave' ? 'wave' : 'player' : undefined}
    className={'full-layout ' + (preview ? 'full-preview-player' : 'full-player') + (closing ? ' full-player-closing' : '')}>
    {!followsCover && backdrop}
    {!preview && <Scene full visible={!closing} />}
    <header className="full-header">
      {!preview && hasClassic && <ThemeSwitchButton />}
      {!preview && !edit && <div className="full-lyrics-tools">
        <IconButton icon={LyricsIcon} label={t('Текст песни')} aria-expanded={showLyrics} disabled={!current && !showLyrics} onClick={() => {
          setQueueOpen(false)
          setLyricsOnly(false)
          setLyricsOpen(!showLyrics)
        }} />
        {showLyrics && <IconButton icon={onlyLyrics ? Image : ImageOff}
          label={onlyLyrics ? lt('Показать обложку', 'Show artwork') : lt('Только текст песни', 'Lyrics only')}
          aria-pressed={onlyLyrics} onClick={() => { setQueueOpen(false); setLyricsOnly(value => !value) }} />}
      </div>}
      {nativeWave ? <div className="wave-full-actions">{editButton}<WaveBadge /><WaveControls track={current} /></div> : editButton}
      <IconButton id={preview ? undefined : 'exit-fullscreen'} icon={Minimize} label={t("Выйти из полноэкранного режима (Esc)")} onClick={close} />
    </header>
    {hasClassic && classicStage}
    {edit ? <LayoutEditor initial={edit} reference={reference} appearance={appearance} finish={endEdit} newLayout={temporary}>{controls}</LayoutEditor> :
      positioned && <LayoutCanvas design={displayDesign} reference={reference} appearance={appearance}>{controls}</LayoutCanvas>}
    {followsCover && backdrop}
    {hasClassic && !onlyLyrics && <div className="full-footer full-classic-footer">
      {queueButton}
      {!positioned && queuePanel}
    </div>}
    {positioned && <div className="full-footer layout-queue-popup">
      {queuePanel}
    </div>}
  </Root>
}
