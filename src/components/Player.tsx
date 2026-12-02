import { t } from '../renderer/language'
import {
  Cloud, FolderSearch, Heart, ListMusic, Maximize, Minimize, Music2, PanelRightClose, Pause, Play,
  GripVertical, Repeat1, Repeat2, Shuffle, SkipBack, SkipForward, Volume2, VolumeX, X,
} from 'lucide-react'
import type { LibraryTrack } from '../types/library'
import { artistName, Cover, duration, IconButton, ProviderIcon } from './ui'
import { canPlay, playback, usePlayback, useCurrentTrack } from '../store/usePlayback'
import { currentTrack, isRunning } from '../playback/PlaybackEngine'
import { useEffect, useState, type CSSProperties } from 'react'
import { trackKey } from '../types/track'
import { ArtworkAtmosphere } from './ArtworkAtmosphere'
import { useReorderDrag } from './reorderDrag'

const fill = (value: number) => ({ '--range-fill': Math.min(100, Math.max(0, value)) + '%' }) as CSSProperties

function Transport({ selected, start }: { selected: LibraryTrack | undefined; start: (track: LibraryTrack) => void }) {
  const state = usePlayback()
  const { shuffle, repeat, queue, position, active, phase } = state
  const current = currentTrack(state)
  const index = queue.findIndex(entry => entry.id === active)
  const playing = isRunning(phase)
  const { step, toggle, toggleShuffle, toggleRepeat } = playback
  const repeatLabel = { off: t("выключен"), one: t("один трек"), all: t("вся очередь") }[repeat]
  return <div className="transport">
    <IconButton icon={Shuffle} label={t("Перемешивание")} aria-pressed={shuffle} onClick={toggleShuffle} />
    <IconButton icon={SkipBack} label={t("Предыдущий трек")} disabled={!current || (repeat !== 'all' && index < 1 && position <= 3000)} onClick={() => step(-1)} />
    <IconButton icon={playing ? Pause : Play} label={playing ? t("Пауза") : t("Воспроизвести")} className="play-key"
      disabled={!(playing || current && canPlay(current) || selected && canPlay(selected) || !current && queue.length)}
      onClick={() => {
        if (playing || current && canPlay(current) || !current && queue.length) void toggle()
        else if (selected && canPlay(selected)) start(selected)
        else void playback.resume()
      }} />
    <IconButton icon={SkipForward} label={t("Следующий трек")}
      disabled={!queue.length || (repeat !== 'all' && index >= queue.length - 1)} onClick={() => step(1)} />
    <IconButton icon={repeat === 'one' ? Repeat1 : Repeat2} label={t("Повтор · ") + repeatLabel} aria-pressed={repeat !== 'off'} onClick={toggleRepeat} />
  </div>
}

function Progress() {
  const { active, position, duration: total, phase, error } = usePlayback()
  return <div className="progress">
    <span>{duration(position)}</span><input type="range" min={0} max={Math.max(1, total)} step={100}
      value={Math.min(total, position)} disabled={!total || !active || phase === 'Loading' || !!error}
      style={fill(total ? position / total * 100 : 0)}
      onChange={event => playback.seek(Number(event.currentTarget.value))} aria-label={t("Позиция воспроизведения")} />
    <span>{total ? duration(total) : '—:—'}</span>
  </div>
}

export function PlayerBar({ queueOpen, toggleQueue, expand, selected, start, onFavorite }: {
  queueOpen: boolean; toggleQueue: () => void; expand: () => void; selected: LibraryTrack | undefined
  start: (track: LibraryTrack) => void; onFavorite: (track: LibraryTrack) => void
}) {
  const state = usePlayback()
  const current = currentTrack(state)
  const { error, phase } = state
  const track = current ?? selected
  return <footer className="player-bar" aria-label={t("Плеер")}>
    <div className="player-identity">
      <Cover track={track} animated /><span className="track-text"><strong title={track?.title}>{track?.title ?? t("Нет текущего трека")}</strong>
        <small title={error ? t(error) : undefined}>{phase === 'Loading' ? t("Загрузка…") : phase === 'Buffering' ? t("Буферизация…") :
          t(error) || (track ? artistName(track) : t("Выберите трек в медиатеке"))}</small></span>
      <IconButton icon={Heart} label={track?.favorite ? t("Убрать из любимых") : t("В любимые")} disabled={!track}
        aria-pressed={!!track?.favorite} onClick={() => { if (track) onFavorite(track) }} />
    </div>
    <div className="player-center"><Transport selected={selected} start={start} /><Progress /></div>
    <div className="player-tools">
      <Volume />
      {current?.providerId === 'soundcloud' && phase !== 'Error' && phase !== 'Idle' && <SoundCloudWidgetToggle />}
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

function Volume() {
  const { muted, volume } = usePlayback()
  const { mute, setVolume } = playback
  return <div className="volume"><IconButton icon={muted ? VolumeX : Volume2}
    label={muted ? t("Включить звук") : t("Выключить звук")} aria-pressed={muted} onClick={mute} />
    <input type="range" min={0} max={100} value={Math.round(volume * 100)} style={fill(muted ? 0 : volume * 100)}
      onChange={event => setVolume(Number(event.currentTarget.value) / 100)} aria-label={t("Громкость")} /></div>
}

function Queue({ inDrawer = false }: { inDrawer?: boolean }) {
  const { queue, active } = usePlayback()
  const drag = useReorderDrag('queue', playback.move)
  return <section className="queue" aria-label={t("Очередь")}>
    <div className="queue-heading"><h2>{!inDrawer && <ListMusic size={16} />}{inDrawer ? t("Треки") + ' · ' : t("Очередь · ")}{queue.length}</h2>
      {!!queue.length && <button className="text-button" onClick={playback.clear}>{t("Очистить")}</button>}</div>
    {queue.length ? <div className="queue-items">{queue.map(({ id, track }, index) => <div key={id}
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
        onClick={() => { void playback.start(id) }}>{track.title}</button>
      <IconButton icon={X} label={t("Убрать из очереди · ") + track.title} onClick={() => playback.remove(id)} />
    </div>)}</div>
      : <p>{t("Очередь пуста")}</p>}
  </section>
}

export function TrackPanel({ track, glow, queueOnly, close, source, onFavorite, start, relocate }: {
  track: LibraryTrack | undefined; glow: boolean; close: () => void
  queueOnly: boolean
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
    <Queue inDrawer />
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
    <Queue />
    </div>
  </aside>
}

export function FullscreenPlayer({ close, closing, track, glow, start }: {
  close: () => void; closing: boolean; track: LibraryTrack | undefined; glow: boolean; start: (track: LibraryTrack) => void
}) {
  const current = useCurrentTrack()
  const { error, queue } = usePlayback()
  const [queueOpen, setQueueOpen] = useState(false)
  const shown = current ?? track
  return <main className={'full-player' + (closing ? ' full-player-closing' : '')}>
    <ArtworkAtmosphere artwork={shown?.artwork} enabled={glow} />
    <header className="full-header"><span><Music2 size={17} />{t(" Плеер")}</span>
      <div className="full-header-tools">
        <button type="button" className="button full-queue-toggle" aria-expanded={queueOpen} aria-controls="full-queue"
          onClick={() => setQueueOpen(open => !open)}><ListMusic size={16} />{t("Очередь")}<small>{queue.length}</small></button>
        <IconButton id="exit-fullscreen" icon={Minimize} label={t("Выйти из полноэкранного режима (Esc)")} onClick={close} />
      </div>
    </header>
    <div className="full-content">
      <Cover track={shown} animated large className="feature-cover" />
      <div className="full-controls">
        <h1 title={shown?.title}>{shown?.title ?? t("Ничего не играет")}</h1>
        {shown && <p>{artistName(shown)}</p>}
        {error && <p className="playback-status" role="status">{t(error)}</p>}
        <Progress /><Transport selected={track} start={start} /><Volume />
      </div>
      <div id="full-queue" hidden={!queueOpen}>{queueOpen && <Queue />}</div>
    </div>
  </main>
}
