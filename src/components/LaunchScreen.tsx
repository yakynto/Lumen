import { EffectsController, Scene } from './EffectsCanvas'
import { t } from '../renderer/language'
import { ThemeSwitchButton } from './ThemeSwitchButton'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import {
  AudioLines, ChartNoAxesColumn, Cloud, FolderClosed, Heart, House, ListMusic, PanelLeftClose, PanelLeftOpen,
  PanelRightOpen, Search, Settings, X,
} from 'lucide-react'
import { useLibrary } from '../store/useLibrary'
import { canPlay, playback, startWave, useCurrentTrack, wavePlayback } from '../store/usePlayback'
import { useWavePreferences } from '../store/useWavePreferences'
import { WaveSettings } from './WaveSettings'
import { usePreferences } from '../store/preferences'
import { displayTrack, useMetadata } from '../store/metadata'
import { MetadataDialog } from './Metadata'
import { useRecommendations } from '../store/useRecommendations'
import { Recommendations } from './Recommendations'
import { trackKey } from '../types/track'
import type { LibraryTrack } from '../types/library'
import {
  Home, LocalPage, PlaylistsPage, SoundCloudLibrary,
} from './LibraryPages'
import { SettingsPage } from './SettingsPage'
import { StatisticsPage } from './StatisticsPage'
import { PlaylistImportReportDialog } from './PlaylistImportReportDialog'
import { AddToPlaylistsDialog, type PlaylistDestination } from './AddToPlaylistsDialog'
import { FavoritesPage, ImportFolders, MissingPlaylist, PlaylistPage } from './CollectionPages'
import { SearchPage } from './SearchPage'
import { FullscreenPlayer, PlayerBar, TrackPanel } from './Player'
import type { TrackActions } from './TrackList'
import { IconButton } from './ui'
import { shortcutOf, showShortcut } from '../types/settings'
import { motion } from '../renderer/MotionController'

const navigation = [
  [{ id: 'home', label: 'Главная', icon: House }, { id: 'search', label: 'Поиск', icon: Search }],
  [{ id: 'soundcloud', label: 'SoundCloud', icon: Cloud }, { id: 'local', label: 'Локальная музыка', icon: FolderClosed },
    { id: 'favorites', label: 'Любимые треки', icon: Heart }, { id: 'playlists', label: 'Плейлисты', icon: ListMusic },
    { id: 'statistics', label: 'Статистика', icon: ChartNoAxesColumn }],
] as const
type Page = typeof navigation[number][number]['id'] | 'settings' | 'playlist' | 'recommendations'
const sideMedia = '(max-width: 1090px)'

function useNarrow() {
  const [narrow, setNarrow] = useState(() => matchMedia(sideMedia).matches)
  useEffect(() => {
    const query = matchMedia(sideMedia)
    const change = () => setNarrow(query.matches)
    query.addEventListener('change', change)
    change()
    return () => query.removeEventListener('change', change)
  }, [])
  return narrow
}

export function LaunchScreen() {
  const [playlistDestination, setPlaylistDestination] = useState<PlaylistDestination | null>(null)
  const waveSettingsOpen = useWavePreferences(state => state.open)
  const waveSettingsRevision = useWavePreferences(state => state.dialogRevision)
  const [importReportId, setImportReportId] = useState<number | null>(null)
  const { status, library, busy, message, refresh, importBatch, handleDrop, update, progress, cancelling,
    cancelImport, relocate, retainSoundCloud } = useLibrary()
  const playingTrack = useCurrentTrack()
  const { panel, collapsed, glow, glowIntensity, setPanel, setCollapsed, hotkeys, shortcuts, disabledProviders } = usePreferences()
  const ambientEnabled = glow && glowIntensity > 0
  const localEnabled = !disabledProviders.includes('local')
  const searchProviders = status?.providers.filter(provider => !disabledProviders.includes(provider.id))
  const [page, setPage] = useState<Page>('home')
  const [openStatisticsHistory, setOpenStatisticsHistory] = useState(false)
  const [playlistId, setPlaylistId] = useState<number>()
  const [selection, setSelected] = useState<LibraryTrack | null>(null)
  useMetadata(state => selection?.searchOnly ? state.revision : 0)
  const selected = selection && trackKey(selection)
  const playingKey = playingTrack && trackKey(playingTrack)
  useEffect(() => { setSelected(null) }, [playingKey])
  const [query, setQuery] = useState('')
  const [soundCloudQuery, setSoundCloudQuery] = useState('')
  const [fullscreen, setFullscreen] = useState(false)
  const [fullscreenMounted, mountFullscreen] = useState(false)
  const fullscreenRequest = useRef({ active: false, pending: Promise.resolve() })
  const fullscreenNode = useRef<HTMLElement>(null)
  const shell = useRef<HTMLDivElement>(null)
  const [shellBounds, setShellBounds] = useState<{ narrow: boolean; style: CSSProperties }>()
  const [drawer, setDrawer] = useState(false)
  const [queueDrawer, setQueueDrawer] = useState(false)
  const viewportNarrow = useNarrow()
  const narrow = shellBounds?.narrow ?? viewportNarrow
  const panelOpen = narrow ? drawer : panel
  const rightPanel = useRef<HTMLDivElement>(null)
  const rightPanelToggle = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLElement>(null)
  const shortcutFocus = useRef(false)
  const playIntent = useRef(0)
  const { tracks, playlists } = library
  const libraryReady = Boolean(status)
  const current = tracks.find(item => trackKey(item) === selected) ??
    (selection?.searchOnly ? displayTrack(selection) : playingTrack)
  const playlist = playlists.find(item => item.id === playlistId)
  const onPlaylistPage = page === 'playlist' || page === 'playlists'
  function showPanel(value: boolean) {
    if (!value && rightPanel.current?.contains(document.activeElement)) {
      rightPanelToggle.current?.querySelector('button')?.focus({ preventScroll: true })
    }
    if (!narrow) { setPanel(value); return }
    setDrawer(value)
  }
  function go(next: Page) {
    setOpenStatisticsHistory(false)
    setPage(next)
    if (narrow && drawer) showPanel(false)
  }
  function openPlaylist(id: number) {
    setPlaylistId(id)
    go('playlist')
  }
  function favorite(track: LibraryTrack) {
    void update({ kind: 'favorite', track: { providerId: track.providerId, trackId: track.trackId }, value: !track.favorite })
  }
  function source(id: string) {
    if (id === 'local') return t("Локально")
    return status?.providers.find(provider => provider.id === id)?.name ?? id
  }
  const actions: TrackActions = {
    select: track => { setSelected(track); setQueueDrawer(false); showPanel(true) },
    favorite, sourceName: source,
    addToPlaylists: (items, complete) => setPlaylistDestination(current => current ?? { tracks: items, complete }),
    play: (track, order = tracks) => {
      setSelected(null)
      const intent = ++playIntent.current
      wavePlayback.stop()
      const waveIntent = wavePlayback.intent
      const queue = order.filter(canPlay)
      const ids = [track, ...queue].filter(item => item.searchOnly).map(item => item.trackId)
      if (!ids.length) { void playback.play(track, queue); return }
      void retainSoundCloud([...new Set(ids)]).then(saved => {
        if (saved && intent === playIntent.current && waveIntent === wavePlayback.intent) void playback.play(track, queue)
      })
    },
    enqueue: (track, next) => {
      if (!track.searchOnly) { playback.enqueue(track, next); return }
      void retainSoundCloud([track.trackId]).then(saved => {
        if (saved) playback.enqueue(track, next)
      })
    },
    relocate: track => { void relocate(track) },
    openSource: track => {
      void window.lumen.openTrackSource({ providerId: track.providerId, trackId: track.trackId })
        .catch(() => useLibrary.setState({ message: t("Не удалось открыть источник трека.") }))
    },
    remove: track => {
      const local = track.providerId === 'local'
      if (window.confirm(t('Убрать «{title}» из медиатеки и плейлистов?', { title: track.title }) +
        (local ? t(" Исходный аудиофайл останется на диске.") : ''))) {
        void update({ kind: local ? 'removeLocal' : 'removeSoundCloud', track })
      }
    },
  }
  const fullscreenReturnFocus = useRef('enter-fullscreen')
  function setFull(active: boolean, returnFocus = 'enter-fullscreen') {
    const request = fullscreenRequest.current
    if (request.active === active) return
    request.active = active
    if (active) {
      fullscreenReturnFocus.current = returnFocus
      const element = shell.current
      if (element && !shellBounds) setShellBounds({
        narrow,
        style: {
          width: element.clientWidth, height: element.clientHeight,
          '--player-height': getComputedStyle(element).getPropertyValue('--player-height'),
        } as CSSProperties,
      })
    } else {
      setFullscreen(false)
    }
    request.pending = request.pending.then(async () => {
      if (request.active !== active) return
      await window.lumen.fullscreen(active)
      if (request.active !== active) return
      if (active) mountFullscreen(true)
      else setShellBounds(undefined)
      setFullscreen(active)
    }).catch(() => {
      if (request.active !== active) return
      request.active = !active
      if (!active) mountFullscreen(true)
      else setShellBounds(undefined)
      setFullscreen(!active)
      useLibrary.setState({ message: t("Не удалось изменить режим окна.") })
    })
  }
  useLayoutEffect(() => {
    if (fullscreen || !fullscreenMounted) return
    document.getElementById(fullscreenReturnFocus.current)?.focus({ preventScroll: true })
    const exit = motion.finishOpacity(fullscreenNode.current, 'fullscreen')
    if (!exit) { mountFullscreen(false); return }
    let active = true
    void exit.then(() => { if (active) mountFullscreen(false) })
    return () => { active = false }
  }, [fullscreen, fullscreenMounted])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    if (libraryReady && page === 'home') void useRecommendations.getState().load()
  }, [libraryReady, page])
  useEffect(() => {
    const check = () => { void refresh() }
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [refresh])
  useEffect(() => window.lumen.onDrop(event => { void handleDrop(event) }), [handleDrop])
  useEffect(() => window.lumen.onImportProgress(progress => useLibrary.setState({ progress })), [])
  useEffect(() => window.lumen.onLibraryChanged(() => { void refresh() }), [refresh])
  useEffect(() => window.lumen.zapret.onNotice(message => useLibrary.setState({ message })), [])
  const pageStage = onPlaylistPage ? 'playlists' : page
  useLayoutEffect(() => { main.current?.scrollTo(0, 0) }, [pageStage])
  useEffect(() => {
    if (fullscreen && fullscreenReturnFocus.current !== 'open-fullscreen-layout') document.getElementById('exit-fullscreen')?.focus()
    else if (page === 'search' && shortcutFocus.current) {
      shortcutFocus.current = false
      document.getElementById('global-search')?.focus()
    }
  }, [page, fullscreen])
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('.add-to-playlists-dialog:modal')) return
      if (event.key === 'Escape' && document.querySelector('.wave-settings:modal, .theme-editor-dialog:modal, .speed-popover:popover-open')) return
      if (event.key === 'Escape' && fullscreenRequest.current.active) setFull(false)
      else if (event.key === 'Escape' && narrow && drawer) showPanel(false)
      else if (!fullscreen && hotkeys && shortcuts.search && shortcutOf(event) === shortcuts.search && !event.defaultPrevented &&
        !event.isComposing && !event.repeat && ((event.ctrlKey || event.altKey) || !(event.target instanceof HTMLElement &&
          (event.target.isContentEditable || event.target.closest('input, textarea, select'))))) {
        event.preventDefault()
        setDrawer(false)
        if (page === 'search') document.getElementById('global-search')?.focus()
        else { shortcutFocus.current = true; setPage('search') }
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [drawer, fullscreen, narrow, page, hotkeys, shortcuts.search])

  let content
  switch (page) {
    case 'home':
      content = <Home library={library} actions={actions} busy={busy} ready={!!status} canImport={localEnabled} add={() => { void importBatch() }}
        startWave={() => { playIntent.current++; setSelected(null); startWave() }}
        nav={{ local: () => go('local'), history: () => { go('statistics'); setOpenStatisticsHistory(true) }, favorites: () => go('favorites'),
          statistics: () => go('statistics'), playlists: () => go('playlists'), playlist: openPlaylist,
          recommendations: () => go('recommendations') }} />
      break
    case 'recommendations':
      content = <Recommendations library={library.tracks} actions={actions} onBack={() => go('home')} />
      break
    case 'search':
      content = <SearchPage key="all" tracks={tracks} revision={library.searchRevision} providers={searchProviders} query={query} setQuery={setQuery}
        actions={actions} selected={selected} />
      break
    case 'local':
      content = <LocalPage tracks={tracks} actions={actions} selected={selected} ready={!!status && localEnabled} busy={busy}
        add={folders => { void importBatch(folders) }} folderControls={<ImportFolders disabled={!localEnabled} />} />
      break
    case 'soundcloud':
      content = <SearchPage key="soundcloud" fixedSource="soundcloud" tracks={tracks} revision={library.searchRevision}
        providers={searchProviders} query={soundCloudQuery} setQuery={setSoundCloudQuery} actions={actions} selected={selected}>
        <SoundCloudLibrary disabled={disabledProviders.includes('soundcloud')} tracks={tracks} actions={actions} selected={selected} />
      </SearchPage>
      break
    case 'statistics':
      content = <StatisticsPage library={library} actions={actions} openHistory={openStatisticsHistory} />
      break
    case 'favorites':
      content = <FavoritesPage tracks={tracks} actions={actions} selected={selected} />
      break
    case 'playlists':
    case 'playlist':
      content = <PlaylistsPage playlists={playlists} open={openPlaylist} update={update} ready={!!status}
        selectedId={page === 'playlist' ? playlistId : undefined} soundCloudEnabled={!disabledProviders.includes('soundcloud')}>
        {page === 'playlist' && (playlist ? <PlaylistPage key={playlist.id} playlist={playlist} tracks={tracks}
          actions={actions} selected={selected} close={() => go('playlists')} /> : <MissingPlaylist close={() => go('playlists')} />)}
      </PlaylistsPage>
      break
    case 'settings':
      content = <SettingsPage track={current} removeTrack={actions.remove}
        openFullscreen={() => { void setFull(true, 'open-fullscreen-preview') }}
        openLayout={() => { void setFull(true, 'open-fullscreen-layout') }} />
      break
  }
  return <><div id="lumen-wallpaper" className="theme-wallpaper" aria-hidden="true"><span className="theme-wallpaper-image" /></div>
  <EffectsController full={fullscreen} />
  <Scene full={false} visible={!fullscreen} />
  <div ref={shell} className={'shell' + (collapsed ? ' collapsed' : '')} inert={fullscreen || undefined}
    style={shellBounds?.style}
    data-audio-drop={status && !busy && localEnabled && !fullscreen ? '' : undefined}
    onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }}>
    <header className="titlebar">
      <div className="title-context">
        <div className="brand">
          <ThemeSwitchButton />
          <span>Lumen</span>
        </div>
      </div>
      <button type="button" className="title-search" aria-label={t("Открыть поиск") + (hotkeys && shortcuts.search ? ' (' + showShortcut(shortcuts.search, '') + ')' : '')} onClick={() => {
        if (page === 'search') document.getElementById('global-search')?.focus()
        else { shortcutFocus.current = true; go('search') }
      }}><Search size={14} /><span>{t("Поиск")}</span>{hotkeys && shortcuts.search && <kbd>{showShortcut(shortcuts.search, '')}</kbd>}</button>
      <div className="title-tools" ref={rightPanelToggle}>
        <IconButton icon={PanelRightOpen} label={panelOpen && (!narrow || !queueDrawer) ? t("Свернуть правую панель") : t("Открыть правую панель")}
          aria-expanded={panelOpen && (!narrow || !queueDrawer)} onClick={() => {
            setQueueDrawer(false)
            showPanel(narrow && queueDrawer ? true : !panelOpen)
          }} />
      </div>
    </header>
    <div className="workspace" data-track-panel={panel} data-drawer-panel={drawer}>
      <aside className="sidebar" aria-label={t("Боковая панель")}>
        <div className="nav-scroll">
          <nav aria-label={t("Разделы Lumen")}>
            {navigation.map((group, index) => <div className="nav-group" key={group[0].id}>
              {index > 0 && <h2>{t("Медиатека")}</h2>}
              {group.map(({ id, label, icon: Icon }) => <button key={id} type="button" title={t(label)} aria-label={t(label)}
                aria-current={pageStage === id || (id === 'home' && page === 'recommendations') ? 'page' : undefined} className="nav-item" onClick={() => go(id)}>
                <Icon size={17} strokeWidth={1.65} /><span>{t(label)}</span>
              </button>)}
            </div>)}
          </nav>
        </div>
        <div className="sidebar-bottom">
          <button type="button" className="nav-item" title={t("Настройки")} aria-label={t("Настройки")}
            aria-current={page === 'settings' ? 'page' : undefined} onClick={() => go('settings')}>
            <Settings size={17} strokeWidth={1.65} /><span>{t("Настройки")}</span>
          </button>
          <button type="button" className="nav-item collapse-button" title={collapsed ? t("Развернуть меню") : t("Свернуть меню")}
            aria-label={collapsed ? t("Развернуть меню") : t("Свернуть меню")} onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}<span>{t("Свернуть меню")}</span>
          </button>
        </div>
      </aside>
      <main ref={main} className="main-view">
        <div className="page-content"><div className="page-stage" key={pageStage}>
          {!status && message ? <div className="load-error">{typeof message === 'string' ? message : message.text}
          <button type="button" className="button" onClick={() => { void refresh() }}>{t("Повторить")}</button></div> : content}</div></div>
      </main>
      <button type="button" className="drawer-shade" aria-label={t("Закрыть правую панель")}
        inert={!narrow || !panelOpen} onClick={() => showPanel(false)} />
      <div className="track-panel-slot" ref={rightPanel} inert={!panelOpen}>
        <TrackPanel open={panelOpen && !fullscreen} track={current} source={source} onFavorite={favorite} glow={ambientEnabled} queueOnly={narrow && queueDrawer} start={actions.play}
          relocate={actions.relocate} close={() => showPanel(false)} />
      </div>
      <div className="app-notice" role="status">
        {progress ? <div><AudioLines size={16} /><span>{cancelling ? t("Останавливаем импорт…") :
          t('Обработано: {processed} · добавлено: {imported}', { processed: progress.processed, imported: progress.imported })}</span>
          <button type="button" className="button" disabled={cancelling} onClick={() => { void cancelImport() }}>{t("Отменить")}</button>
        </div> : status && message && <div><AudioLines size={16} />
          <span>{typeof message === 'string' ? message : message.text}</span>
          {typeof message !== 'string' && <button type="button" className="button"
            onClick={() => setImportReportId(message.skippedPlaylistId)}>{t('Посмотреть пропущенные')}</button>}
          <IconButton icon={X} label={t("Закрыть уведомление")} onClick={() => useLibrary.setState({ message: '' })} /></div>}
      </div>
    </div>
    <MetadataDialog />
    <PlayerBar selected={current} start={actions.play} onFavorite={favorite} fullscreen={fullscreen}
      queueOpen={panelOpen && (!narrow || queueDrawer)} toggleQueue={() => {
      if (narrow) {
        setQueueDrawer(true)
        showPanel(!(panelOpen && queueDrawer))
        return
      }
      showPanel(!panelOpen)
      if (!panelOpen) {
        const panel = rightPanel.current?.querySelector<HTMLElement>('.track-panel')
        const queue = panel?.querySelector('.queue')
        if (panel && queue) {
          const viewport = panel.getBoundingClientRect()
          const bounds = queue.getBoundingClientRect()
          if (bounds.top < viewport.top) panel.scrollTop += bounds.top - viewport.top
          else if (bounds.bottom > viewport.bottom) panel.scrollTop += Math.min(bounds.top - viewport.top, bounds.bottom - viewport.bottom)
        }
      }
    }} expand={() => { void setFull(true) }} />
  </div>
  {importReportId !== null && <PlaylistImportReportDialog playlistId={importReportId} close={() => setImportReportId(null)} />}
  {playlistDestination && <AddToPlaylistsDialog {...playlistDestination} playlists={playlists} close={() => setPlaylistDestination(null)} />}
  {waveSettingsOpen && <WaveSettings key={waveSettingsRevision} />}
  {fullscreenMounted && <FullscreenPlayer rootRef={fullscreenNode} track={current} glow={ambientEnabled} closing={!fullscreen} start={actions.play}
    startEditing={fullscreenReturnFocus.current === 'open-fullscreen-layout'} close={() => { void setFull(false) }} onFavorite={favorite} />}</>
}
