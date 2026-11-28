import { app, BrowserWindow, dialog, ipcMain, protocol, session } from 'electron'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DatabaseSync } from 'node:sqlite'
import { ProviderManager } from '../core/ProviderManager'
import { openDatabase } from '../database/database'
import { TrackLibrary } from '../library/TrackLibrary'
import { LocalProvider, audioExtensions } from '../providers/LocalProvider'
import { SoundCloudProvider } from '../providers/SoundCloudProvider'
import { desktopStatus } from '../services/desktopStatus'
import { channels, type ImportResult } from '../types/desktop'
import { assertRequest, assetPath, csp, entryURL } from './security'

app.setName('Lumen')
protocol.registerSchemesAsPrivileged([{ scheme: 'lumen', privileges: { standard: true, secure: true, supportFetchAPI: true } }])
let database: DatabaseSync | undefined
let mainWindow: BrowserWindow | null = null

async function start(): Promise<void> {
  const root = fileURLToPath(new URL('../renderer/', import.meta.url))
  const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css',
    '.js': 'text/javascript', '.woff2': 'font/woff2' }
  protocol.handle('lumen', async request => {
    const path = assetPath(request.url)
    if (!path || request.method !== 'GET') return new Response(null, { status: 404 })
    try {
      const bytes = await readFile(join(root, path))
      return new Response(new Uint8Array(bytes), { headers: {
        'Content-Type': mime[extname(path)]!, 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff',
      } })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  database = openDatabase(join(app.getPath('userData'), 'library.sqlite'))
  const library = new TrackLibrary(database)
  const local = new LocalProvider(library)
  const providers = new ProviderManager()
  providers.register(local)
  providers.register(new SoundCloudProvider())

  const window = new BrowserWindow({
    width: 1040, height: 670, minWidth: 680, minHeight: 540, show: false,
    title: 'Lumen', backgroundColor: '#06050A', autoHideMenuBar: true,
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#09080e', symbolColor: '#b9b3c8', height: 46 },
    webPreferences: {
      preload: fileURLToPath(new URL('../preload/index.cjs', import.meta.url)),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, webviewTag: false,
    },
  })
  mainWindow = window
  window.setMenu(null)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.on('will-frame-navigate', event => event.preventDefault())
  window.webContents.on('will-attach-webview', event => event.preventDefault())
  const validate = (event: Electron.IpcMainInvokeEvent, args: unknown[]) => {
    const frame = event.senderFrame
    assertRequest(event.sender === window.webContents && frame === window.webContents.mainFrame, frame?.url, args)
  }
  ipcMain.handle(channels.status, (event, ...args: unknown[]) => {
    validate(event, args)
    return desktopStatus(app.getVersion(), library, providers)
  })
  let importing = false
  ipcMain.handle(channels.importFile, async (event, ...args: unknown[]): Promise<ImportResult> => {
    validate(event, args)
    if (importing) return { status: 'cancelled' }
    importing = true
    try {
      const selection = await dialog.showOpenDialog(window, { title: 'Добавить аудиофайл',
        properties: ['openFile'], filters: [{ name: 'Аудиофайлы', extensions: audioExtensions }] })
      const path = selection.filePaths[0]
      if (selection.canceled || !path) return { status: 'cancelled' }
      const track = await local.importSelectedFile(path)
      return { status: 'imported', title: track.title }
    } catch {
      return { status: 'failed' }
    } finally {
      importing = false
    }
  })
  window.once('ready-to-show', () => window.show())
  window.on('closed', () => { mainWindow = null })
  await window.loadURL(entryURL)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore()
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
