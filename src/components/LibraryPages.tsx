import { countLabel, t } from '../renderer/language'
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowRight, CloudDownload, FolderOpen, Heart, History, ListMusic, Music2, Pause, Play, Plus, Upload } from 'lucide-react'
import { useSoundCloudImport } from '../store/useSoundCloudImport'
import { canPlay, playback, useCurrentTrack, useIsPlaying } from '../store/usePlayback'
import { trackKey } from '../types/track'
import type { LibraryAction, LibrarySnapshot, LibraryTrack, Playlist } from '../types/library'
import { artistName, Cover, Empty, SearchBox } from './ui'
import { TrackList, TrackMenu, type TrackActions } from './TrackList'
import { Recommendations } from './Recommendations'
import { SoundCloudPlaylistDialog } from './SoundCloudPlaylistDialog'
import { PlaylistMenu } from './PlaylistMenu'

export function PageHeader({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return <div className="page-header"><div><h1>{title}</h1>{children && <p>{children}</p>}</div>
    {actions && <div className="page-actions">{actions}</div>}</div>
}

function TrackCards({ tracks, actions }: { tracks: LibraryTrack[]; actions: TrackActions }) {
  const current = useCurrentTrack()
  const playing = useIsPlaying()
  const cards = tracks.slice(0, 6)
  return <div className="track-cards">{cards.map(track => {
    const key = trackKey(track)
    const active = current && trackKey(current) === key
    const playable = canPlay(track)
    const pausedAction = active && playing
    const label = !playable ? t("Информация") : pausedAction ? t("Пауза") : t("Воспроизвести")
    return <div className="track-card-item" key={key} onContextMenu={event => {
      if (event.target instanceof Element && event.target.closest('.track-menu')) return
      event.preventDefault()
      event.currentTarget.querySelector<HTMLButtonElement>('.track-menu-anchor > button')?.click()
    }}>
      <button type="button" className={'track-card' + (active ? ' is-current' : '')} title={track.title}
        aria-label={label + ' · ' + track.title} aria-current={active || undefined} onClick={() => {
          if (!playable) actions.select(track)
          else if (active) void playback.toggle()
          else actions.play(track, cards)
        }}>
        <span className="track-card-artwork"><Cover track={track} />
          {playable && <span className="search-cover-action" aria-hidden="true">{pausedAction ? <Pause size={20} /> : <Play size={20} />}</span>}
        </span>
        <strong>{track.title}</strong><small>{track.missing ? t("Файл недоступен") : artistName(track)}</small>
      </button>
      <TrackMenu track={track} actions={actions} queue={cards} toggleCurrent={!!pausedAction} />
    </div>
  })}</div>
}

function PlaylistCards({ playlists, open }: { playlists: Playlist[]; open: (id: number) => void }) {
  return <div className="playlist-cards">{playlists.map(playlist => <div key={playlist.id} className="playlist-card-item"
    onContextMenu={event => {
      if (!(event.target instanceof Element) || !event.target.closest('.playlist-card')) return
      event.preventDefault()
      const menu = event.currentTarget.querySelector<HTMLButtonElement>('.playlist-menu-trigger')
      if (menu?.getAttribute('aria-expanded') === 'false') menu.click()
    }}>
    <button type="button" className="playlist-card" onClick={() => open(playlist.id)} title={playlist.name}>
      <Cover track={playlist} />
      <span className="track-text"><strong>{playlist.name}</strong><small>{countLabel(playlist.tracks.length)}</small></span>
    </button>
    <PlaylistMenu playlist={playlist} />
  </div>)}</div>
}

function Section({ title, children, open }: { title: string; children: ReactNode; open?: () => void }) {
  return <section className="home-section"><div className="section-heading"><h2>{title}</h2>
    {open && <button className="text-button" type="button" onClick={open}>{t("Смотреть ")}<ArrowRight size={14} /></button>}
    </div>{children}</section>
}

interface Navigation {
  local: () => void
  history: () => void
  favorites: () => void
  playlists: () => void
  playlist: (id: number) => void
}

export function Home({ library, nav, busy, ready, canImport = true, add, actions }: {
  library: LibrarySnapshot; nav: Navigation; busy: boolean; ready: boolean; canImport?: boolean; add: () => void; actions: TrackActions
}) {
  const recent = library.tracks.filter(track => track.addedOrder !== null)
  const favorite = library.tracks.filter(track => track.favorite)
  const history = listeningHistory(library.tracks)
  return <>
    <PageHeader title={t("Главная")}>{ready ? countLabel(library.tracks.filter(track => !track.metadata.catalogOnly).length) + t(" в медиатеке") : t("Открываем медиатеку…")}</PageHeader>
    {!library.tracks.length && <section className="welcome">
      <div className="welcome-content">
        <h2>{t("Соберите свою коллекцию")}</h2>
        <p>{t("Добавьте аудиофайлы с устройства, чтобы просматривать их в Lumen.")}</p>
        <button data-import-files type="button" className="button primary" disabled={!ready || !canImport || busy} onClick={add}>
          <Plus size={17} />{busy ? t("Добавление…") : t("Добавить файлы")}
        </button>
      </div>
    </section>}
    <Recommendations library={library.tracks} actions={actions} />
    <Section title={t("Недавно добавленные")} open={nav.local}>
      {recent.length ? <TrackCards tracks={recent} actions={actions} />
        : <Empty icon={Music2} title={t("Новых треков пока нет")}>{t("Здесь появится недавно добавленная музыка.")}</Empty>}
    </Section>
    <div className="home-split">
      <Section title={t("Недавно прослушанные")} open={nav.history}>
        {history.length ? <TrackCards tracks={history.slice(0, 3)} actions={actions} /> :
          <Empty icon={History} title={t("История пока пуста")}>{t("Здесь появятся прослушанные треки.")}</Empty>}
      </Section>
      <Section title={t("Любимые треки")} open={nav.favorites}>
        {favorite.length ? <TrackCards tracks={favorite.slice(0, 3)} actions={actions} />
          : <Empty icon={Heart} title={t("Пока нет любимых")}>{t("Добавляйте треки через меню медиатеки.")}</Empty>}
      </Section>
    </div>
    <Section title={t("Плейлисты")} open={nav.playlists}>
      {library.playlists.length ? <PlaylistCards playlists={library.playlists.slice(0, 6)} open={nav.playlist} />
        : <Empty icon={ListMusic} title={t("Пока нет плейлистов")}>{t("Создайте плейлист для своей подборки.")}</Empty>}
    </Section>
  </>
}

function matches(track: LibraryTrack, query: string): boolean {
  return [track.title, track.artist, track.album, track.metadata.genre].join(' ').toLocaleLowerCase().includes(query)
}

const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' })
export function LocalPage({ tracks, busy, ready, add, actions, selected, folderControls }: {
  tracks: LibraryTrack[]; busy: boolean; ready: boolean; add: (folders?: boolean) => void
  actions: TrackActions; selected: string | null; folderControls?: ReactNode
}) {
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('recent')
  const [group, setGroup] = useState<'none' | 'artist' | 'album' | 'genre'>('none')
  const [query, setQuery] = useState('')
  const [dragging, setDragging] = useState(false)
  const local = useMemo(() => tracks.filter(track => track.providerId === 'local'), [tracks])
  const results = useMemo(() => {
    const value = query.trim().toLocaleLowerCase()
    const rows = local.filter(track => matches(track, value) && (filter === 'all'
      || (filter === 'favorites' && track.favorite) || (filter === 'artwork' && !!track.artwork)
      || (filter === 'missing' && track.missing)))
    if (sort === 'duration') rows.sort((a, b) => (a.durationMs ?? Infinity) - (b.durationMs ?? Infinity))
    if (sort === 'title') rows.sort((a, b) => collator.compare(a.title, b.title))
    if (sort === 'artist') rows.sort((a, b) => collator.compare(artistName(a), artistName(b)))
    if (group === 'genre') rows.sort((a, b) => collator.compare(String(a.metadata.genre ?? ''), String(b.metadata.genre ?? '')))
    else if (group !== 'none') rows.sort((a, b) => collator.compare(a[group] ?? '', b[group] ?? ''))
    return rows
  }, [filter, sort, group, query, local])
  return <>
    <PageHeader title={t("Локальная музыка")} actions={<>
      <button className="button" type="button" data-import-folders disabled={!ready || busy} onClick={() => add(true)}>
        <FolderOpen size={16} />{t("Добавить папки")}</button>
      <button className="button primary" type="button" data-import-files disabled={!ready || busy} onClick={() => add()}>
        <Plus size={17} />{busy ? t("Добавление…") : t("Добавить файлы")}
      </button></>}>{countLabel(local.length)}</PageHeader>
    <div className={'drop-zone' + (dragging && !busy ? ' dragging' : '')}
      onDragOver={event => {
        event.preventDefault()
        if (event.dataTransfer.types.includes('Files') && !busy && ready) {
          event.dataTransfer.dropEffect = 'copy'
          setDragging(true)
        }
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
      }}
      onDrop={event => { event.preventDefault(); setDragging(false) }}>
      <span className="empty-icon"><Upload size={19} strokeWidth={1.6} /></span>
      <div><strong>{t("Перетащите файлы или папки сюда")}</strong><small>MP3, FLAC, WAV, M4A, OGG, OPUS, AAC, AIFF</small></div>
    </div>
    {folderControls}
    <div className="toolbar local-toolbar">
      <SearchBox value={query} onChange={setQuery} label={t("Поиск в медиатеке")} inputId="local-search" />
      <select className="select" aria-label={t("Фильтр")} value={filter} onChange={event => setFilter(event.currentTarget.value)}>
        <option value="all">{t("Все треки")}</option><option value="favorites">{t("Любимые")}</option>
        <option value="artwork">{t("С обложкой")}</option><option value="missing">{t("Файл недоступен")}</option>
      </select>
      <select className="select" aria-label={t("Сортировка")} value={sort} onChange={event => setSort(event.currentTarget.value)}>
        <option value="recent">{t("Сначала новые")}</option><option value="title">{t("По названию")}</option>
        <option value="artist">{t("По исполнителю")}</option><option value="duration">{t("По длительности")}</option>
      </select>
      <select className="select" aria-label={t("Группировка")} value={group} onChange={event => {
        const next = event.currentTarget.value
        setGroup(next === 'artist' || next === 'album' || next === 'genre' ? next : 'none')
      }}>
        <option value="none">{t("Без группировки")}</option><option value="artist">{t("Исполнители")}</option><option value="album">{t("Альбомы")}</option>
        <option value="genre">{t("Жанры")}</option>
      </select>
    </div>
    <TrackList tracks={results} actions={actions} selected={selected} groupBy={group}
      empty={local.length ? t("Треки не найдены") : t("В медиатеке пока нет аудиофайлов")} />
  </>
}

export function PlaylistsPage({ playlists, open, update, ready, soundCloudEnabled }: {
  playlists: Playlist[]; open: (id: number) => void; update: (action: LibraryAction) => Promise<number | undefined>; ready: boolean
  soundCloudEnabled: boolean
}) {
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  return <>
    <PageHeader title={t("Плейлисты")} />
    <form className="toolbar playlist-form" onSubmit={async event => {
      event.preventDefault()
      if (pending || !name.trim()) return
      setPending(true)
      const id = await update({ kind: 'createPlaylist', name })
      setPending(false)
      if (id !== undefined) open(id)
    }}>
      <input className="select" maxLength={80} placeholder={t("Название плейлиста")} aria-label={t("Название плейлиста")}
        value={name} onChange={event => setName(event.currentTarget.value)} />
      <button className="button primary" disabled={!ready || pending || !name.trim()}><Plus size={17} />{t("Создать")}</button>
      <button type="button" className="button" disabled={!ready || !soundCloudEnabled}
        title={!soundCloudEnabled ? t('Включите SoundCloud в настройках Lumen.') : undefined}
        onClick={() => setImportOpen(true)}><CloudDownload size={16} />{t('Импортировать плейлист')}</button>
    </form>
    {importOpen && <SoundCloudPlaylistDialog close={() => setImportOpen(false)} open={open} />}
    {playlists.length ? <PlaylistCards playlists={playlists} open={open} /> :
      <Empty icon={ListMusic} title={t("Пока нет плейлистов")}>{t("Треки можно добавлять в плейлист через меню рядом с названием.")}</Empty>}
  </>
}

export function SoundCloudLibrary({ tracks, actions, selected, disabled = false }: {
  tracks: LibraryTrack[]; actions: TrackActions; selected: string | null; disabled?: boolean
}) {
  return <>
    {!disabled && <SoundCloudLinkForm />}
    <TrackList tracks={tracks.filter(track => track.providerId === 'soundcloud' && !track.metadata.catalogOnly)} actions={actions} selected={selected}
      empty={t("Добавленных треков SoundCloud пока нет")} /></>
}

export function SoundCloudLinkForm() {
  const [link, setLink] = useState('')
  const { add, busy, message } = useSoundCloudImport()
  return <>
    <form className="toolbar sc-import" onSubmit={event => { event.preventDefault(); void add(link) }}>
      <input type="url" required maxLength={2048} aria-label={t("Ссылка SoundCloud")} placeholder="https://soundcloud.com/…"
        className="select" value={link} onChange={event => setLink(event.currentTarget.value)} />
      <button className="button primary" disabled={busy || !link.trim()}>{busy ? t("Загрузка…") : t("Добавить")}</button>
    </form>
    {message && <p role="status" className="sc-status">{message}</p>}</>
}

function listeningHistory(tracks: LibraryTrack[]) {
  return tracks.filter(track => track.lastPlayed !== null).sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))
}
