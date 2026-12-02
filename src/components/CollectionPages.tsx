import { countLabel, locale, t } from '../renderer/language'
import { useState } from 'react'
import { FolderOpen, History, ImagePlus, ListEnd, ListMusic, Pencil, Play, RefreshCw, Shuffle, Trash2, X } from 'lucide-react'
import { profileLink } from '../providers/soundcloud/links'
import { canPlay, playback } from '../store/usePlayback'
import { useLibrary } from '../store/useLibrary'
import type { LibrarySnapshot, LibraryTrack, Playlist } from '../types/library'
import { trackKey } from '../types/track'
import { PageHeader } from './LibraryPages'
import { PlaylistMenu } from './PlaylistMenu'
import { SoundCloudPlaylistDialog } from './SoundCloudPlaylistDialog'
import { TrackList, TrackMenu, type TrackActions } from './TrackList'
import { artistName, Cover, Empty, IconButton, SearchBox } from './ui'

type TrackPageProps = { tracks: LibraryTrack[]; actions: TrackActions; selected: string | null }
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' })
const matches = (track: LibraryTrack, query: string) =>
  [track.title, track.artist, track.album, track.metadata.genre].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())

export function FavoritesPage({ tracks, actions, selected }: TrackPageProps) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('recent')
  const favorites = tracks.filter(track => track.favorite)
  const rows = favorites.filter(track => matches(track, query))
  if (sort === 'title') rows.sort((a, b) => collator.compare(a.title, b.title))
  if (sort === 'artist') rows.sort((a, b) => collator.compare(artistName(a), artistName(b)) || collator.compare(a.title, b.title))
  if (sort === 'duration') rows.sort((a, b) => (a.durationMs ?? Infinity) - (b.durationMs ?? Infinity))
  return <>
    <PageHeader title={t("Любимые треки")}>{countLabel(favorites.length)}{t(" · В медиатеке Lumen")}</PageHeader>
    <div className="toolbar">
      <SearchBox value={query} onChange={setQuery} label={t("Поиск в любимых")} />
      <select className="select" aria-label={t("Сортировка любимых")} value={sort} onChange={event => setSort(event.currentTarget.value)}>
        <option value="recent">{t("Сначала новые в медиатеке")}</option><option value="title">{t("По названию")}</option>
        <option value="artist">{t("По исполнителю")}</option><option value="duration">{t("По длительности")}</option>
      </select>
    </div>
    <TrackList tracks={rows} actions={actions} selected={selected}
      empty={favorites.length ? t("Треки не найдены") : t("Здесь появятся отмеченные треки")} />
  </>
}

export function PlaylistPage({ playlist, tracks, actions, selected, close }: TrackPageProps & { playlist: Playlist; close: () => void }) {
  const update = useLibrary(state => state.update)
  const chooseCover = useLibrary(state => state.choosePlaylistCover)
  const [editing, setEditing] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [name, setName] = useState(playlist.name)
  const [description, setDescription] = useState(playlist.description)
  const [query, setQuery] = useState('')
  const likesSource = profileLink(playlist.sourceUrl)
  const byKey = new Map(tracks.map(track => [trackKey(track), track]))
  const items = playlist.tracks.flatMap(key => {
    const track = byKey.get(trackKey(key))
    return track ? [track] : []
  })
  const playable = items.filter(canPlay)
  const rows = items.filter(track => matches(track, query))

  function play(shuffle: boolean) {
    if (!playable.length) return
    if (playback.state().shuffle !== shuffle) playback.toggleShuffle()
    const first = shuffle ? playable[Math.floor(Math.random() * playable.length)]! : playable[0]!
    actions.play(first, playable)
  }

  return <>
    <PageHeader title={playlist.name} actions={<>
      <PlaylistMenu playlist={playlist} />
      {likesSource && <IconButton icon={RefreshCw} label={t('Обновить лайки SoundCloud')} onClick={() => setRefreshing(true)} />}
      <IconButton icon={Pencil} label={t("Редактировать плейлист")} aria-expanded={editing} onClick={() => {
        setName(playlist.name); setDescription(playlist.description); setEditing(!editing)
      }} />
      <IconButton icon={Trash2} label={t("Удалить плейлист")} onClick={() => {
        if (window.confirm(t('Удалить плейлист «{name}»? Треки останутся в медиатеке.', { name: playlist.name }))) {
          void update({ kind: 'deletePlaylist', id: playlist.id }).then(id => { if (id !== undefined) close() })
        }
      }} />
    </>}>{countLabel(items.length)}{t(" · Плейлист Lumen")}</PageHeader>
    <div className="playlist-detail">
      <Cover track={playlist} className="playlist-detail-cover" />
      <div>
        {playlist.description && <p className="playlist-description">{playlist.description}</p>}
        <div className="toolbar">
          <button className="button primary" disabled={!playable.length} onClick={() => play(false)}><Play size={15} />{t("Воспроизвести")}</button>
          <button className="button" disabled={!playable.length} onClick={() => play(true)}><Shuffle size={15} />{t("Перемешать")}</button>
          <button className="button" disabled={!playable.length} onClick={() => playable.forEach(track => actions.enqueue(track))}>
            <ListEnd size={15} />{t("В очередь")}</button>
        </div>
      </div>
    </div>
    {editing && <form className="playlist-editor" onSubmit={async event => {
      event.preventDefault()
      if (!name.trim()) return
      const id = await update({ kind: 'editPlaylist', id: playlist.id, name, description })
      if (id !== undefined) setEditing(false)
    }}>
      <label>{t("Название")}<input className="select" value={name} maxLength={80} required onChange={event => setName(event.currentTarget.value)} /></label>
      <label>{t("Описание")}<textarea className="select" value={description} maxLength={1000} rows={3}
        onChange={event => setDescription(event.currentTarget.value)} /></label>
      <div className="toolbar">
        <button type="submit" className="button primary" disabled={!name.trim()}>{t("Сохранить")}</button>
        <button type="button" className="button" onClick={() => setEditing(false)}>{t("Отмена")}</button>
        <button type="button" className="button" onClick={() => { void chooseCover(playlist.id) }}><ImagePlus size={15} />{t("Выбрать обложку")}</button>
        {playlist.customCover && <button type="button" className="button" onClick={() => {
          void update({ kind: 'resetPlaylistCover', id: playlist.id })
        }}>{t("Автоматическая обложка")}</button>}
      </div>
    </form>}
    <div className="toolbar">
      <SearchBox value={query} onChange={setQuery} label={t("Поиск в плейлисте")} />
      <button type="button" className="text-button" onClick={close}>{t("Все плейлисты")}</button>
    </div>
    <TrackList tracks={rows} actions={{ ...actions, play: track => actions.play(track, items) }} selected={selected}
      onMove={!query.trim() ? (track, target) => { void update({ kind: 'movePlaylistTrack', id: playlist.id, track, target }) } : undefined}
      onRemove={track => { void update({ kind: 'playlistTrack', id: playlist.id, track, value: false }) }}
      empty={items.length ? t("Треки не найдены") : t("Добавьте треки через меню медиатеки")} />
    {refreshing && likesSource && <SoundCloudPlaylistDialog close={() => setRefreshing(false)}
      refresh={{ id: playlist.id, link: likesSource }} />}
  </>
}

export function ListeningHistoryPage({ library, actions }: { library: LibrarySnapshot; actions: TrackActions }) {
  const date = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' })
  const [visible, setVisible] = useState(60)
  const update = useLibrary(state => state.update)
  const tracks = new Map(library.tracks.map(track => [trackKey(track), track]))
  return <>
    <PageHeader title={t("История")} actions={<>
      <label className="history-toggle"><input type="checkbox" checked={library.historyEnabled} onChange={event => {
        void update({ kind: 'historyEnabled', value: event.currentTarget.checked })
      }} />{t("Записывать прослушивания")}</label>
      <button type="button" className="button" disabled={!library.history.length} onClick={() => {
        if (window.confirm(t("Очистить всю историю прослушивания Lumen?"))) void update({ kind: 'clearHistory' })
      }}><Trash2 size={15} />{t("Очистить историю")}</button>
    </>} />
    {library.history.length ? <div className="track-list" aria-label={t("Прослушивания")}>
      {library.history.slice(0, visible).map(entry => {
        const track = tracks.get(trackKey(entry.track))
        if (!track) return null
        return <div className="track-row history-row" key={entry.id}>
          <button type="button" className="track-identity" onClick={() => actions.select(track)}
            onDoubleClick={() => canPlay(track) && actions.play(track, [track])}>
            <Cover track={track} /><span className="track-text"><strong>{track.title}</strong><small>{artistName(track)}</small></span>
          </button>
          <span className="history-meta"><time dateTime={new Date(entry.listenedAt).toISOString()}>{date.format(entry.listenedAt)}</time>
            <small>{entry.qualified ? t("Прослушиваний: ") + (track.listenCount ?? 0) : t("Запуск из прежней версии")}</small></span>
          <TrackMenu track={track} actions={actions} queue={[track]} />
          <IconButton icon={X} label={t("Убрать запись · ") + track.title}
            onClick={() => { void update({ kind: 'removeHistory', id: entry.id }) }} />
        </div>
      })}
      {library.history.length > visible && <button className="button show-more" onClick={() => setVisible(visible + 60)}>{t("Показать ещё")}</button>}
    </div> : <Empty icon={History} title={t("История пока пуста")} />}
  </>
}

export function ImportFolders({ disabled = false }: { disabled?: boolean }) {
  const { library: { folders }, rescanFolders, update, busy } = useLibrary()
  if (!folders.length) return null
  return <details className="import-folders">
    <summary><FolderOpen size={16} />{t("Импортированные папки · ")}{folders.length}</summary>
    <button className="button" type="button" disabled={busy || disabled} onClick={() => { void rescanFolders(null) }}>
      <RefreshCw size={14} />{t("Пересканировать все")}</button>
    <ul>{folders.map(folder => <li key={folder.id}>
      <span className="truncate" title={folder.name}>{folder.name}</span>
      {folder.missing && <small className="missing-file">{t("Папка недоступна")}</small>}
      <IconButton icon={RefreshCw} label={t("Пересканировать · ") + folder.name} disabled={busy || folder.missing || disabled}
        onClick={() => { void rescanFolders(folder.id) }} />
      <IconButton icon={X} label={t("Забыть папку · ") + folder.name} disabled={busy} onClick={() => {
        void update({ kind: 'forgetFolder', id: folder.id })
      }} />
      <IconButton icon={Trash2} label={t('Убрать папку и треки · ') + folder.name} disabled={busy} onClick={() => {
        if (window.confirm(t('Убрать «{folder}» и её треки из Lumen? Файлы останутся на диске.', { folder: folder.name }))) {
          void update({ kind: 'removeFolderTracks', id: folder.id })
        }
      }} />
    </li>)}</ul>
  </details>
}

export function MissingPlaylist({ close }: { close: () => void }) {
  return <><PageHeader title={t("Плейлисты")} />
    <Empty icon={ListMusic} title={t("Плейлист недоступен")} action={<button type="button" className="button" onClick={close}>{t("Все плейлисты")}</button>} />
  </>
}
