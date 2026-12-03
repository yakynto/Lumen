import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net, protocol, session, shell, Tray } from 'electron'
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import type { DatabaseSync } from 'node:sqlite'
import { ProviderManager } from '../core/ProviderManager'
import { openDatabase } from '../database/database'
import { TrackLibrary } from '../library/TrackLibrary'
import { parsePlaylists } from '../library/playlistTransfer'
import { LocalProvider, audioExtensions } from '../providers/LocalProvider'
import { SoundCloudProvider } from '../providers/SoundCloudProvider'
import { SoundCloudWebSearch } from '../providers/soundcloud/WebSearch'
import { SoundCloudPlaylistImport } from './SoundCloudPlaylistImport'
import { SoundCloudLikesImport } from './SoundCloudLikesImport'
import { SearchService } from '../services/SearchService'
import { RecommendationService } from '../recommendations/RecommendationService'
import { chartPlaybackAvailability, chartProbeCsp, chartProbeURL } from './chartPlaybackProbe'
import { RecommendationCache } from '../recommendations/RecommendationCache'
import { AudioAnalysisService } from '../recommendations/AudioAnalysisService'
import { RegionalTrendingService } from '../recommendations/RegionalTrendingService'
import { audioAnalysisMaxBytes, LocalAudioDecoder } from './LocalAudioDecoder'
import { soundCloudAvailability } from './recommendationAvailability'
import { librarySearch } from '../services/librarySearch'
import { parseSearch } from './searchRequests'
import { fromWidget } from '../providers/soundcloud/metadata'
import { publicLink } from '../providers/soundcloud/links'
import { desktopStatus } from '../services/desktopStatus'
import { channels, type ImportResult } from '../types/desktop'
import { chartLinks } from '../types/recommendations'
import type { BatchImportResult } from '../types/library'
import type { Track } from '../types/track'
import { defaults, settingsWith, type AppSettings } from '../types/settings'
import { ThemeManager } from '../themes/ThemeManager'
import { importAudio } from '../services/importAudio'
import { localTrackKey, parseDropPaths, parseLibraryAction, parseTrackKey, positiveId } from './libraryRequests'
import { currentIdentity, openLocalFile } from '../services/localFile'
import { audioTrackId, serveAudio } from './audioProtocol'
import { artworkHash, assertRequest, assetPath, csp, entryURL, widgetCsp } from './security'
import { registerZapret } from './zapretIPC'
import { ZapretManager } from '../zapret/ZapretManager'
import { zapretChannels } from '../types/zapret'

app.setName('Lumen')
protocol.registerSchemesAsPrivileged([{ scheme: 'lumen', privileges: {
  standard: true, secure: true, supportFetchAPI: true, stream: true,
} }])
let database: DatabaseSync | undefined
let mainWindow: BrowserWindow | null = null
let quitting = false
app.on('before-quit', () => { quitting = true })

function requestSoundCloudLikes(url: string, options: RequestInit): Promise<Response> {
  if (new URL(url).pathname !== '/resolve') return session.defaultSession.fetch(url, options)
  // Electron fetch rejects manual redirects. Read the Location before any follow-up request.
  const { signal } = options
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const request = net.request({ url, redirect: 'manual', credentials: 'omit' })
    const abort = () => { request.abort(); reject(signal?.reason) }
    signal?.addEventListener('abort', abort, { once: true })
    request.once('close', () => signal?.removeEventListener('abort', abort))
    request.once('error', reject)
    request.once('redirect', (status, _method, location) => {
      resolve(new Response(null, { status, headers: { Location: location } }))
    })
    request.once('response', response => {
      const status = response.statusCode
      const stream = response as unknown as Readable
      const body = [204, 205, 304].includes(status) ? null :
        Readable.toWeb(stream) as ReadableStream<Uint8Array>
      if (!body) stream.resume()
      resolve(new Response(body, { status }))
    })
    new Headers(options.headers).forEach((value, name) => request.setHeader(name, value))
    request.end()
  })
}

async function directory(path: string): Promise<string | null> {
  try { return (await lstat(path)).isDirectory() ? await realpath(path) : null }
  catch { return null }
}

async function start(): Promise<void> {
  const root = fileURLToPath(new URL('../renderer/', import.meta.url))
  const db = openDatabase(join(app.getPath('userData'), 'library.sqlite'))
  database = db
  const library = new TrackLibrary(db)
  const stored = db.prepare('SELECT value FROM app_preferences WHERE id=1').get()
  let hasSettings = Boolean(stored)
  let settings = stored ? settingsWith(defaults, JSON.parse(String(stored.value))) : defaults
  const enabled = (id: string) => !settings.disabledProviders.includes(id)
  const language = (ru: string, en: string) => settings.language === 'en' ? en : ru
  const systemLogin = process.platform === 'win32' && app.isPackaged
  const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css',
    '.js': 'text/javascript', '.woff2': 'font/woff2',
    '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' }
  const respond = (bytes: Uint8Array | string, contentType: string, policy = csp) => new Response(typeof bytes === 'string' ? bytes : new Uint8Array(bytes), { headers: {
    'Content-Type': contentType, 'Content-Security-Policy': policy, 'X-Content-Type-Options': 'nosniff',
  } })
  protocol.handle('lumen', async request => {
    if (request.method === 'GET' && request.url === chartProbeURL) {
      return respond('<!doctype html><meta charset="utf-8"><script defer src="https://w.soundcloud.com/player/api.js"></script>', 'text/html; charset=utf-8', chartProbeCsp)
    }
    if (request.method === 'GET' && request.url === 'lumen://widget/index.html') {
      return respond('<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/widget.css"><script defer src="https://w.soundcloud.com/player/api.js"></script><script defer src="/bridge.js"></script></head><body></body></html>', 'text/html', widgetCsp)
    }
    if (request.method === 'GET' && request.url === 'lumen://widget/widget.css')
      return respond('body{margin:0}iframe{display:block;border:0}', 'text/css', widgetCsp)
    if (request.method === 'GET' && request.url === 'lumen://widget/bridge.js')
      return respond(await readFile(join(root, '../widget/bridge.js')), 'text/javascript', widgetCsp)
    const id = audioTrackId(request.url)
    if (id) return enabled('local') ? serveAudio(request, id, library) : new Response(null, { status: 404 })
    if (request.method !== 'GET') return new Response(null, { status: 405 })
    if (request.url === 'lumen://app/startup-theme.css') {
      const response = respond(ThemeManager.startupCss(settings), 'text/css')
      response.headers.set('Cache-Control', 'no-store')
      return response
    }
    const hash = artworkHash(request.url)
    if (hash) {
      const cover = library.artwork(hash)
      return cover ? respond(cover.bytes, cover.mime) : new Response(null, { status: 404 })
    }
    const path = assetPath(request.url)
    if (!path) return new Response(null, { status: 404 })
    try {
      const bytes = await readFile(join(root, path))
      return respond(bytes, mime[extname(path)]!)
    } catch {
      return new Response(null, { status: 404 })
    }
  })
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  const local = new LocalProvider(library)
  const providers = new ProviderManager()
  providers.register(local)
  const webSearch = new SoundCloudWebSearch(
    (url, options) => session.defaultSession.fetch(url.toString(), options),
    librarySearch(library, 'soundcloud'),
  )
  providers.register(new SoundCloudProvider(id => library.find('soundcloud', id), webSearch, 'catalog'))
  const search = new SearchService(providers, () => library.searchRevision)
  const searchHealth = new Map<string, boolean>()
  const providerIds = new Set(providers.list().map(provider => provider.id))
  const recommendationCache = new RecommendationCache(db)
  const audioDecoder = new LocalAudioDecoder()
  const audioAnalysis = new AudioAnalysisService(recommendationCache,
    track => track.providerId === 'local' ? library.localSource(track.trackId) : null,
    (source, identity) => audioDecoder.decode(source, identity), audioAnalysisMaxBytes)
  const request = (url: string, options: RequestInit) => session.defaultSession.fetch(url, options)
  const soundCloudPlaylists = new SoundCloudPlaylistImport(library, request, () => enabled('soundcloud'))
  const soundCloudLikes = new SoundCloudLikesImport(library, requestSoundCloudLikes, () => enabled('soundcloud'),
    () => process.env.LUMEN_SOUNDCLOUD_ACCESS_TOKEN)
  let activeLikes: { id: string; controller: AbortController } | undefined
  const soundCloudAvailable = soundCloudAvailability(recommendationCache, request)
  const recommendations = new RecommendationService(recommendationCache, audioAnalysis, new RegionalTrendingService(request), {
    tracks: () => library.tracks(), chartProvider: 'soundcloud',
    chartPlayable: chartPlaybackAvailability(recommendationCache, soundCloudAvailable),
    providers: () => providers.list().filter(provider => enabled(provider.id) && provider.capabilities.playback).map(provider => provider.id),
    catalogs: () => providers.list().filter(provider => enabled(provider.id) && provider.capabilities.playback &&
      provider.capabilities.search && provider.searchScope === 'catalog').map(provider => provider.id),
    search: (query, ids, signal) => search.search(query, ids.filter(enabled).map(providerId => ({ providerId, cursor: null })), signal),
    available: async (track, signal) => {
      if (!enabled(track.providerId)) return false
      if (track.providerId === 'soundcloud') return soundCloudAvailable(track, signal)
      try { return !!await providers.get(track.providerId).mediaSource?.resolve(track) } catch { return false }
    },
  })
  // The renderer can retain an ID it received, never supply a URL or catalog metadata.
  const catalogResults = new Map<string, Track>()
  function catalogTrack(id: string): Track {
    const result = catalogResults.get(id) ?? library.find('soundcloud', id)
    if (!result) throw new Error('SoundCloud result expired')
    return result
  }
  function rememberCatalog(tracks: readonly Track[]) {
    for (const track of tracks) {
      if (track.providerId !== 'soundcloud') continue
      catalogResults.delete(track.trackId)
      catalogResults.set(track.trackId, track)
    }
    while (catalogResults.size > 5000) catalogResults.delete(catalogResults.keys().next().value!)
  }

  const chrome = (tokens: ReturnType<typeof ThemeManager.resolve>['tokens']) => ({
    color: tokens.titlebar, symbolColor: tokens.text, height: 38,
  })
  const initialTheme = ThemeManager.resolve(settings).tokens
  const window = new BrowserWindow({
    width: 1320, height: 820, minWidth: 680, minHeight: 540, show: false,
    title: 'Lumen', backgroundColor: initialTheme.bg, autoHideMenuBar: true,
    titleBarStyle: 'hidden', titleBarOverlay: chrome(initialTheme),
    webPreferences: {
      preload: fileURLToPath(new URL('../preload/index.cjs', import.meta.url)),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, webviewTag: false,
    },
  })
  mainWindow = window
  let tray: Tray | undefined
  let autoTimer: ReturnType<typeof setTimeout> | undefined
  function showWindow() {
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }
  function syncTray() {
    if (!settings.minimizeToTray && settings.close !== 'tray') {
      if (!window.isVisible() && window.webContents.getURL() === entryURL && tray) showWindow()
      tray?.destroy()
      tray = undefined
      return
    }
    if (!tray) {
      const icon = app.isPackaged ? join(process.resourcesPath, 'lumen.ico') : fileURLToPath(new URL('./lumen.ico', import.meta.url))
      tray = new Tray(icon)
      tray.setToolTip('Lumen')
      tray.on('click', showWindow)
    }
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: language('Открыть Lumen', 'Open Lumen'), click: showWindow },
      { label: language('Выйти', 'Quit'), click: () => app.quit() },
    ]))
  }
  function setLogin(value: boolean) {
    if (systemLogin) app.setLoginItemSettings({ openAtLogin: value, name: 'app.lumen.desktop', path: process.execPath })
  }
  function commitSettings(next: AppSettings) {
    if (settings.login !== next.login) setLogin(next.login)
    const disabledChanged = settings.disabledProviders.join(',') !== next.disabledProviders.join(',')
    const stopScan = settings.autoScan && (!next.autoScan || next.disabledProviders.includes('local'))
    const scanningChanged = settings.autoScan !== next.autoScan ||
      settings.disabledProviders.includes('local') !== next.disabledProviders.includes('local')
    db.prepare(`INSERT INTO app_preferences(id,value) VALUES(1,?)
      ON CONFLICT(id) DO UPDATE SET value=excluded.value`).run(JSON.stringify(next))
    if (settings.theme !== next.theme || settings.background !== next.background) {
      const tokens = ThemeManager.resolve(next).tokens
      window.setBackgroundColor(tokens.bg)
      window.setTitleBarOverlay(chrome(tokens))
    }
    settings = next
    hasSettings = true
    window.webContents.setZoomFactor(settings.scale / 100)
    syncTray()
    if (disabledChanged) activeSearch?.controller.abort()
    if (!enabled('soundcloud')) activeLikes?.controller.abort()
    if (stopScan && autoRunning) activeImport?.abort()
    if (scanningChanged) scheduleScan(1200)
    return settings
  }
  window.webContents.setZoomFactor(settings.scale / 100)
  window.webContents.on('did-finish-load', () => window.webContents.setZoomFactor(settings.scale / 100))
  syncTray()
  window.on('minimize', () => {
    if (tray && settings.minimizeToTray) window.hide()
  })
  window.on('close', event => {
    if (!quitting && tray && settings.close === 'tray') { event.preventDefault(); window.hide() }
  })
  window.setMenu(null)
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/(?:www\.)?soundcloud\.com\/[\w-]/.test(url)) void shell.openExternal(url).catch(() => {})
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.on('will-frame-navigate', event => {
    const parent = event.frame?.parent
    if (!event.isMainFrame && parent?.url === entryURL && event.url === 'lumen://widget/index.html') return
    if (!event.isMainFrame && parent?.url === 'lumen://widget/index.html' &&
        event.url.startsWith('https://w.soundcloud.com/player/?')) return
    event.preventDefault()
  })
  window.webContents.on('will-attach-webview', event => event.preventDefault())
  const validate = (event: Electron.IpcMainInvokeEvent, args: unknown[], length = 0) => {
    const frame = event.senderFrame
    assertRequest(event.sender === window.webContents && frame === window.webContents.mainFrame, frame?.url, args, length)
  }
  registerZapret(window, new ZapretManager(join(app.getPath('userData'), 'zapret.sqlite'), request, async signal => {
    const result = await webSearch.searchPage('Forss', 6, null, signal)
    return { degraded: !!result.degraded, count: result.tracks.length, artwork: result.tracks.find(track => track.artwork)?.artwork ?? null }
  }, () => enabled('soundcloud'), message => {
    if (!window.isDestroyed()) window.webContents.send(zapretChannels.notice, message)
  }), validate)
  ipcMain.handle(channels.recommendations, async (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const [mode] = args
    if (mode !== 'normal' && mode !== 'refresh' && mode !== 'cached') throw new Error('Invalid recommendation request')
    const result = await recommendations.get(mode)
    rememberCatalog(result.tracks)
    return result
  })
  ipcMain.handle(channels.hideRecommendation, (event, ...args: unknown[]) => {
    validate(event, args, 1)
    recommendations.hide(parseTrackKey(args[0]))
  })
  ipcMain.handle(channels.recommendationPlaybackFailed, (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const key = parseTrackKey(args[0])
    if (key.providerId !== 'soundcloud' || !/^\d{1,24}$/.test(key.trackId)) throw new Error('Unknown SoundCloud track')
    recommendations.reportPlaybackFailure(key)
  })
  ipcMain.handle(channels.openChartSource, async (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const [source] = args
    if (source !== 'tuneping' && source !== 'listenbrainz' && source !== 'appleMusic') throw new Error('Unknown chart source')
    await shell.openExternal(chartLinks[source])
  })
  ipcMain.handle(channels.status, async (event, ...args: unknown[]) => {
    validate(event, args)
    const status = desktopStatus(app.getVersion(), library, providers)
    return { ...status, systemLogin, providerStatus: await Promise.all(status.providers.map(async info => {
      const auth = providers.get(info.id).auth
      let connection = 'unneeded'
      if (auth && enabled(info.id)) {
        try { connection = await auth.isAuthenticated() ? 'connected' : 'disconnected' }
        catch { connection = 'unavailable' }
      }
      return { ...info, enabled: enabled(info.id), connection,
        searchAvailable: info.id === 'local' ? true : searchHealth.get(info.id) ?? null }
    })) }
  })
  ipcMain.handle(channels.settings, (event, ...args: unknown[]) => {
    validate(event, args)
    return hasSettings ? settings : null
  })
  ipcMain.handle(channels.updateSettings, (event, ...args: unknown[]) => {
    validate(event, args, 1)
    if (args[0] === 'reset') {
      const result = commitSettings(defaults)
      library.apply({ kind: 'historyEnabled', value: true })
      return result
    }
    return commitSettings(settingsWith(settings, args[0]))
  })
  ipcMain.handle(channels.providerAccess, async (event, ...args: unknown[]) => {
    validate(event, args, 2)
    const [id, command] = args
    if (typeof id !== 'string' || !enabled(id) || (command !== 'signIn' && command !== 'signOut')) throw new Error('Invalid provider action')
    const auth = providers.get(id).auth
    if (!auth) throw new Error('Provider has no account access')
    await auth[command]()
  })
  ipcMain.handle(channels.clearArtwork, (event, ...args: unknown[]) => {
    validate(event, args)
    return library.clearUnusedArtwork()
  })
  ipcMain.handle(channels.transfer, async (event, ...args: unknown[]) => {
    validate(event, args, 2)
    const [kind, direction] = args
    if ((kind !== 'settings' && kind !== 'playlists') || (direction !== 'export' && direction !== 'import')) {
      throw new Error('Invalid backup operation')
    }
    const filters = [{ name: 'JSON', extensions: ['json'] }]
    const format = 'lumen-' + kind
    const limit = 16 * 1024 * 1024
    if (direction === 'export') {
      const result = await dialog.showSaveDialog(window, { defaultPath: format + '.json', filters })
      if (result.canceled || !result.filePath) return null
      const payload = kind === 'settings'
        ? { version: 1, kind: format, settings, historyEnabled: library.historyEnabled() }
        : { version: 1, kind: format, playlists: library.exportPlaylists() }
      const json = JSON.stringify(payload, null, 2)
      if (Buffer.byteLength(json) > limit) throw new Error('Backup too large')
      await writeFile(result.filePath, json, 'utf8')
      return { missing: 0 }
    }
    const result = await dialog.showOpenDialog(window, { properties: ['openFile'], filters })
    if (result.canceled || !result.filePaths[0]) return null
    const path = await realpath(result.filePaths[0])
    const { handle, size } = await openLocalFile(path, await currentIdentity(path))
    let raw: unknown
    try {
      if (size > limit) throw new Error('Backup too large')
      const bytes = Buffer.alloc(size)
      if ((await handle.read(bytes, 0, size, 0)).bytesRead !== size) throw new Error('Incomplete backup')
      raw = JSON.parse(bytes.toString('utf8'))
    } finally { await handle.close() }
    if (kind === 'playlists') return { missing: library.importPlaylists(parsePlaylists(raw)) }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid backup')
    const backup = raw as Record<string, unknown>
    if (backup.version !== 1 || backup.kind !== format || typeof backup.historyEnabled !== 'boolean') throw new Error('Invalid backup')
    const next = commitSettings(settingsWith(defaults, backup.settings))
    library.apply({ kind: 'historyEnabled', value: backup.historyEnabled })
    return { missing: 0, settings: next }
  })
  let activeSearch: { id: number; controller: AbortController } | undefined
  ipcMain.handle(channels.search, async (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const { id, query, targets } = parseSearch(args[0])
    activeSearch?.controller.abort()
    const controller = new AbortController()
    activeSearch = { id, controller }
    try {
      const chosen = targets ?? providers.list().filter(p => p.capabilities.search).map(p => ({ providerId: p.id, cursor: null }))
      const targetsEnabled = chosen.filter(target => enabled(target.providerId))
      const result = await search.search(query, targetsEnabled, controller.signal)
      for (const { providerId } of targetsEnabled) {
        if (providerIds.has(providerId)) searchHealth.set(providerId, !result.failed.includes(providerId))
      }
      rememberCatalog(result.tracks)
      return result
    }
    finally { if (activeSearch?.controller === controller) activeSearch = undefined }
  })
  ipcMain.handle(channels.cancelSearch, (event, ...args: unknown[]) => {
    validate(event, args, 1)
    if (!Number.isSafeInteger(args[0])) throw new Error('Invalid search ID')
    if (activeSearch?.id === args[0]) activeSearch?.controller.abort()
  })
  ipcMain.handle(channels.retainSoundCloud, (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const ids = args[0]
    if (!Array.isArray(ids) || !ids.length || ids.length > 3000 ||
        ids.some(id => typeof id !== 'string' || !/^\d{1,24}$/.test(id))) {
      throw new Error('Invalid SoundCloud result IDs')
    }
    library.retainCatalogTracks([...new Set<string>(ids)].map(catalogTrack))
    return library.snapshot()
  })
  window.webContents.on('did-start-navigation', event => {
    if (event.isMainFrame && !event.isSameDocument) {
      activeSearch?.controller.abort()
      soundCloudPlaylists.reset()
      activeLikes?.controller.abort()
    }
  })
  ipcMain.handle(channels.library, async (event, ...args: unknown[]) => {
    validate(event, args)
    const sources = library.localSources()
    const folders = library.folders()
    const missing = new Set<string>()
    for (let i = 0; i < sources.length; i += 24) {
      await Promise.all(sources.slice(i, i + 24).map(async source => {
        if (!await local.isAvailable(source.path, source.identity)) missing.add(source.trackId)
      }))
    }
    const unavailable = new Set<number>()
    for (const folder of folders) {
      if (await directory(folder.path) !== folder.path) unavailable.add(folder.id)
    }
    // The window can close (and SQLite shut down) during the filesystem checks.
    if (event.sender.isDestroyed()) return
    const snapshot = library.snapshot()
    return { ...snapshot, tracks: snapshot.tracks.map(track => ({
      ...track, missing: track.providerId === 'local' && missing.has(track.trackId),
    })), folders: snapshot.folders.map(folder => ({ ...folder, missing: unavailable.has(folder.id) })) }
  })
  ipcMain.handle(channels.audio, async (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const raw = args[0] as { providerId?: unknown; trackId?: unknown } | null
    const key = raw?.providerId === 'soundcloud' && typeof raw.trackId === 'string' && /^\d{1,24}$/.test(raw.trackId)
      ? { providerId: 'soundcloud', trackId: raw.trackId } : localTrackKey(raw)
    return enabled(key.providerId) ? await providers.get(key.providerId).mediaSource?.resolve(key) ?? null : null
  })
  ipcMain.handle(channels.importSoundCloud, (event, ...args: unknown[]) => {
    validate(event, args, 2)
    if (!enabled('soundcloud')) throw new Error('Provider disabled')
    const url = publicLink(args[0])
    const sounds = args[1]
    if (!Array.isArray(sounds) || !sounds.length || sounds.length > 1000) throw new Error('Invalid SoundCloud collection')
    const tracks = sounds.map(fromWidget)
    const unique = new Map(tracks.map(track => [track.trackId, track]))
    const [, author, kind, slug] = new URL(url).pathname.split('/')
    const result = library.saveCollection([...unique.values()], kind === 'sets' && slug
      ? { url, name: (author + ' / ' + slug).slice(0, 80) } : undefined)
    return result?.count ?? unique.size
  })
  ipcMain.handle(channels.prepareSoundCloudPlaylist, (event, ...args: unknown[]) => {
    validate(event, args, 1)
    return soundCloudPlaylists.prepare(args[0])
  })
  ipcMain.handle(channels.saveSoundCloudPlaylist, (event, ...args: unknown[]) => {
    validate(event, args, 2)
    return soundCloudPlaylists.save(args[0], args[1])
  })
  const validLikesId = (id: unknown): id is string => typeof id === 'string' &&
    /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id)
  ipcMain.handle(channels.importSoundCloudLikes, async (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const input = args[0] as { id?: unknown; link?: unknown; playlistId?: unknown } | null
    if (!input || !validLikesId(input.id) || typeof input.link !== 'string' || input.link.length > 2048) {
      throw new Error('Invalid SoundCloud likes request')
    }
    const playlistId = input.playlistId === null ? null : positiveId(input.playlistId)
    if (activeLikes) return { status: 'cancelled' }
    const { id } = input
    const controller = new AbortController()
    activeLikes = { id, controller }
    try {
      return await soundCloudLikes.run({ id, link: input.link, playlistId }, controller.signal, progress => {
        if (!event.sender.isDestroyed() && !controller.signal.aborted) event.sender.send(channels.soundCloudLikesProgress, id, progress)
      })
    } finally { activeLikes = undefined }
  })
  ipcMain.handle(channels.cancelSoundCloudLikes, (event, ...args: unknown[]) => {
    validate(event, args, 1)
    if (!validLikesId(args[0])) throw new Error('Invalid SoundCloud likes request ID')
    if (activeLikes?.id === args[0]) activeLikes.controller.abort()
  })
  ipcMain.handle(channels.updateLibrary, (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const action = parseLibraryAction(args[0])
    if (action.kind === 'removeFavorites') {
      const removedFavorites = library.apply(action)!
      if (removedFavorites > 0) recommendations.profileChanged()
      return { library: library.snapshot(), removedFavorites }
    }
    if (action.kind === 'addTracksToPlaylists') {
      const addedPlaylistTracks = library.apply(action)!
      return { library: library.snapshot(), addedPlaylistTracks }
    }
    if (action.kind === 'favoritePlaylist') {
      const addedFavorites = library.apply(action)!
      if (addedFavorites > 0) recommendations.profileChanged()
      return { library: library.snapshot(), addedFavorites }
    }
    if ((action.kind === 'forgetFolder' || action.kind === 'removeFolderTracks') && autoRunning) activeImport?.abort()
    const addCatalog = (action.kind === 'favorite' || action.kind === 'playlistTrack') &&
      action.value && action.track.providerId === 'soundcloud' && !library.find('soundcloud', action.track.trackId)
    const playlistId = addCatalog
      ? library.retainCatalogTracks([catalogTrack(action.track.trackId)], action)
      : library.apply(action)
    if (action.kind === 'favorite' || action.kind === 'removeLocal' || action.kind === 'removeSoundCloud' ||
        action.kind === 'removeFolderTracks') recommendations.profileChanged()
    const snapshot = library.snapshot()
    return playlistId === undefined ? { library: snapshot } : { library: snapshot, playlistId }
  })
  ipcMain.handle(channels.openTrackSource, async (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const key = parseTrackKey(args[0])
    if (key.providerId === 'local') {
      const source = library.localSource(localTrackKey(key).trackId)
      if (!source || !await local.isAvailable(source.path, source.identity)) throw new Error('Local file unavailable')
      shell.showItemInFolder(source.path)
      return
    }
    if (key.providerId !== 'soundcloud' || !/^\d{1,24}$/.test(key.trackId)) throw new Error('Unknown track source')
    const track = catalogResults.get(key.trackId) ?? library.find(key.providerId, key.trackId)
    await shell.openExternal(publicLink(track?.metadata.permalink, false))
  })
  ipcMain.handle(channels.playlistCover, async (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const id = positiveId(args[0])
    const choice = await dialog.showOpenDialog(window, {
      title: language('Выбрать обложку плейлиста', 'Choose playlist artwork'), properties: ['openFile'],
      filters: [{ name: language('Изображения PNG и JPEG', 'PNG and JPEG images'), extensions: ['png', 'jpg', 'jpeg'] }],
    })
    if (choice.canceled || !choice.filePaths[0]) return null
    const path = await realpath(choice.filePaths[0])
    const { handle, size } = await openLocalFile(path, await currentIdentity(path))
    let bytes: Buffer
    try {
      if (size < 12 || size > 8 * 1024 * 1024) throw new Error('Cover size is invalid')
      const data = Buffer.alloc(size)
      const { bytesRead } = await handle.read(data, 0, size, 0)
      const png = data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      const jpeg = data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
      if (bytesRead !== size || !(png || jpeg)) throw new Error('Cover format is invalid')
      const image = nativeImage.createFromBuffer(data)
      if (image.isEmpty()) throw new Error('Invalid cover')
      const { width, height } = image.getSize()
      bytes = image.resize(width >= height ? { width: Math.min(width, 768) } : { height: Math.min(height, 768) }).toPNG()
    } finally { await handle.close() }
    library.setPlaylistCover(id, { bytes, mime: 'image/png', hash: createHash('sha256').update(bytes).digest('hex') })
    return library.snapshot()
  })
  ipcMain.handle(channels.fullscreen, async (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const active = args[0]
    if (typeof active !== 'boolean') throw new Error('Invalid fullscreen state')
    if (window.isFullScreen() === active) return
    await new Promise<void>((resolve, reject) => {
      const finish = () => {
        clearTimeout(timeout)
        window.removeListener('enter-full-screen', finish)
        window.removeListener('leave-full-screen', finish)
        window.removeListener('closed', finish)
        resolve()
      }
      const timeout = setTimeout(finish, 1000)
      if (active) window.once('enter-full-screen', finish)
      else window.once('leave-full-screen', finish)
      window.once('closed', finish)
      try { window.setFullScreen(active) }
      catch (error) {
        reject(error)
        finish()
      }
    })
  })
  let importing = false
  let activeImport: AbortController | undefined
  ipcMain.handle(channels.cancelImport, (event, ...args: unknown[]) => {
    validate(event, args)
    activeImport?.abort()
  })
  ipcMain.handle(channels.relocate, async (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const key = localTrackKey(args[0])
    if (importing || !enabled('local')) return 'cancelled'
    const source = library.localSource(key.trackId)
    if (!source || await local.isAvailable(source.path, source.identity) || importing) return 'cancelled'
    importing = true
    try {
      const selection = await dialog.showOpenDialog(window, { title: language('Найти исходный аудиофайл', 'Locate the original audio file'),
        properties: ['openFile'], filters: [{ name: language('Аудиофайлы', 'Audio files'), extensions: audioExtensions }] })
      const path = selection.filePaths[0]
      if (selection.canceled || !path) return 'cancelled'
      await local.import(path, undefined, key.trackId)
      return 'updated'
    } catch { return 'failed' }
    finally { importing = false }
  })
  ipcMain.handle(channels.importFile, async (event, ...args: unknown[]): Promise<ImportResult> => {
    validate(event, args)
    if (importing || !enabled('local')) return { status: 'cancelled' }
    importing = true
    try {
      const selection = await dialog.showOpenDialog(window, { title: language('Добавить аудиофайл', 'Add an audio file'),
        properties: ['openFile'], filters: [{ name: language('Аудиофайлы', 'Audio files'), extensions: audioExtensions }] })
      const path = selection.filePaths[0]
      if (selection.canceled || !path) return { status: 'cancelled' }
      activeImport = new AbortController()
      window.webContents.send(channels.importProgress, { processed: 0, imported: 0, failed: 0, duplicates: 0 })
      const { track } = await local.import(path, activeImport.signal)
      return { status: 'imported', title: track.title }
    } catch {
      return { status: activeImport?.signal.aborted ? 'cancelled' : 'failed' }
    } finally {
      importing = false
      activeImport = undefined
    }
  })
  const cancelled: BatchImportResult = { status: 'cancelled', imported: 0, failed: 0 }
  async function runBatch(getPaths: () => Promise<string[]>, folders: boolean, remember = folders, automatic = false): Promise<BatchImportResult> {
    if (importing || !enabled('local')) return cancelled
    importing = true
    try {
      const paths = await getPaths()
      if (!paths.length) return cancelled
      activeImport = new AbortController()
      if (remember) for (const path of paths) {
        if (activeImport.signal.aborted) break
        const canonical = await directory(path)
        if (canonical) library.rememberFolder(canonical)
      }
      let last = -Infinity
      return await importAudio(local, paths, folders, activeImport.signal, progress => {
        const now = performance.now()
        if (automatic || now - last < 75 || window.isDestroyed()) return
        last = now
        window.webContents.send(channels.importProgress, progress)
      }, automatic ? path => Boolean(library.sourceAtPath(path)) : undefined)
    } finally {
      importing = false
      activeImport = undefined
    }
  }
  let autoRunning = false
  function scheduleScan(delay = 30_000) {
    clearTimeout(autoTimer)
    if (quitting || !settings.autoScan || !enabled('local')) return
    autoTimer = setTimeout(() => { void autoScan() }, delay)
  }
  async function autoScan() {
    if (importing || autoRunning || quitting || !settings.autoScan || !enabled('local')) { scheduleScan(); return }
    autoRunning = true
    try {
      const result = await runBatch(async () => {
        const valid = []
        for (const folder of library.folders()) if (await directory(folder.path) === folder.path) valid.push(folder.path)
        return valid
      }, true, false, true)
      if (result.imported && !window.isDestroyed()) window.webContents.send(channels.libraryChanged)
    } catch (error) { console.error('Automatic library scan:', error) }
    finally { autoRunning = false; scheduleScan() }
  }
  function pick(folders: boolean): Promise<BatchImportResult> {
    return runBatch(async () => {
      const selection = await dialog.showOpenDialog(window, folders ? {
        title: language('Добавить папки', 'Add folders'), properties: ['openDirectory', 'multiSelections'],
      } : {
        title: language('Добавить аудиофайлы', 'Add audio files'), properties: ['openFile', 'multiSelections'],
        filters: [{ name: language('Аудиофайлы', 'Audio files'), extensions: audioExtensions }],
      })
      return selection.canceled ? [] : selection.filePaths
    }, folders)
  }
  ipcMain.handle(channels.importFiles, (event, ...args: unknown[]) => {
    validate(event, args)
    return pick(false)
  })
  ipcMain.handle(channels.importFolders, (event, ...args: unknown[]) => {
    validate(event, args)
    return pick(true)
  })
  ipcMain.handle(channels.rescanFolders, async (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const id = args[0] === null ? null : positiveId(args[0])
    let unavailable = 0
    let available = 0
    const result = await runBatch(async () => {
      const paths: string[] = []
      for (const folder of library.folders().filter(folder => id === null || id === folder.id)) {
        if (await directory(folder.path) === folder.path) paths.push(folder.path)
        else unavailable++
      }
      available = paths.length
      return paths
    }, true, false)
    return unavailable && !available
      ? { ...result, status: 'complete', failed: unavailable }
      : { ...result, failed: result.failed + unavailable }
  })
  ipcMain.handle(channels.drop, (event, ...args: unknown[]) => {
    validate(event, args, 1)
    const paths = parseDropPaths(args[0])
    return runBatch(async () => paths, true)
  })
  window.once('ready-to-show', () => window.show())
  window.on('closed', () => {
    clearTimeout(autoTimer)
    activeImport?.abort()
    recommendations.close()
    soundCloudPlaylists.reset()
    activeLikes?.controller.abort()
    audioDecoder.close()
    tray?.destroy()
    mainWindow = null
  })
  await window.loadURL(entryURL)
  scheduleScan(1200)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore()
    mainWindow?.show()
    mainWindow?.focus()
  })
  app.whenReady().then(start).catch((error: unknown) => {
    console.error(error)
    dialog.showErrorBox('Lumen', 'Не удалось открыть приложение. Проверьте доступ к папке медиатеки и версию Lumen.')
    app.exit(1)
  })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => database?.close())
}
