import { BrowserWindow, globalShortcut, ipcMain, screen, systemPreferences, type Display,
  type IpcMainEvent, type IpcMainInvokeEvent, type Rectangle } from 'electron'
import { performance } from 'node:perf_hooks'
import { ThemeManager } from '../themes/ThemeManager'
import { overlayMotionTiming, resolveMotion } from '../types/motion'
import {
  nowPlayingSize, overlayChannels as channels, overlaySizes, overlayURL, validOverlayCommand, validOverlayUpdate,
  type OverlayAppearance, type OverlayArtwork, type OverlayDemand, type OverlayEvent, type OverlayStatus,
  type OverlayTrack, type OverlayUpdate, type OverlayViewCommand,
} from '../types/overlay'
import { overlayAccelerator, type OverlayLocation, type OverlaySettings } from '../types/overlaySettings'
import type { AppSettings } from '../types/settings'
import { entryURL } from './security'
import { overlayBounds } from './overlayGeometry'

type Surface = 'player' | 'toast'
interface OverlayWindow { window: BrowserWindow; ready: boolean }

export class OverlayController {
  private readonly windows = new Map<Surface, OverlayWindow>()
  private readonly handlers: string[] = []
  private readonly listeners: [string, (event: IpcMainEvent, ...args: unknown[]) => void][] = []
  private shortcut: string | undefined
  private demand: OverlayDemand = { revision: 0, full: false, artwork: false }
  private hydrated = 0
  private sourceOnline = false
  private desired = false
  private forceInteractive = false
  private restoreOpacity = false
  private focusedBefore: BrowserWindow | null = null
  private display: Display | undefined
  private dragged: OverlayLocation | null = null
  private moving = false
  private hovered = false
  private resizeTimer?: ReturnType<typeof setTimeout>
  private positionTimer?: ReturnType<typeof setTimeout>
  private hideTimer?: ReturnType<typeof setTimeout>
  private toastTimer?: ReturnType<typeof setTimeout>
  private toastEnd?: ReturnType<typeof setTimeout>
  private track: OverlayTrack | null = null
  private art: OverlayArtwork | null = null
  private notice: OverlayTrack | null = null
  private lastNoticeKey: string | undefined
  private lastShortcutAt = -Infinity
  private settings: AppSettings
  private look: OverlayAppearance
  private capturing = false
  private disposed = false

  constructor(private readonly main: BrowserWindow, settings: AppSettings, private readonly preload: string,
    private readonly commit: (patch: Partial<OverlaySettings>) => void,
    private readonly persistLocation: (location: OverlayLocation) => AppSettings) {
    this.settings = settings
    this.look = this.appearance()
    this.prepareShortcut(settings, false)()
    this.bind()
    main.on('blur', this.stopCapture)
    main.webContents.on('did-start-navigation', this.sourceLoading)
    screen.on('display-added', this.displaysChanged)
    screen.on('display-removed', this.displaysChanged)
    screen.on('display-metrics-changed', this.displaysChanged)
    this.refreshDemand()
  }

  // Reserve the new combination before releasing the old one or persisting settings.
  prepareShortcut(next: AppSettings, strict = true): (commit?: boolean) => void {
    const preference = next.overlay
    const binding = preference.enabled && overlayAccelerator(preference.shortcut) || undefined
    const localConflict = binding && next.hotkeys && Object.values(next.shortcuts).includes(preference.shortcut)
    if (binding === this.shortcut && !localConflict) return () => {}
    const previousConflict = this.settings.hotkeys && Object.values(this.settings.shortcuts).includes(this.settings.overlay.shortcut)
    const unchanged = preference.enabled === this.settings.overlay.enabled &&
      preference.shortcut === this.settings.overlay.shortcut && (!localConflict || previousConflict)
    this.stopCapture()
    let registered: string | undefined
    if (binding && !localConflict) {
      try { if (globalShortcut.register(binding, this.activateShortcut)) registered = binding } catch { /* Unavailable binding. */ }
    }
    if (binding && !registered && strict && !unchanged) throw new Error('LUMEN_OVERLAY_SHORTCUT_CONFLICT')
    return (commit = true) => {
      if (!commit) {
        if (registered) globalShortcut.unregister(registered)
        return
      }
      if (this.shortcut) globalShortcut.unregister(this.shortcut)
      this.shortcut = registered
    }
  }

  apply(settings: AppSettings) {
    const before = this.settings.overlay
    const after = settings.overlay
    this.settings = settings
    this.look = this.appearance()
    const placementChanged = before.monitor !== after.monitor || before.position !== after.position ||
      before.location !== after.location
    if (placementChanged) this.dragged = null
    if (!after.enabled) this.hide()
    if (before.opacity !== after.opacity) this.restoreOpacity = false
    if (before.passthrough !== after.passthrough) this.forceInteractive = false
    const player = this.windows.get('player')
    if (player && this.desired) {
      if (placementChanged || before.scale !== after.scale || before.mode !== after.mode) {
        this.layout(player.window, false, before.mode !== after.mode && !placementChanged, placementChanged)
      }
      this.interactivity()
      this.view('player')
      if (before.autoHide !== after.autoHide || before.passthrough !== after.passthrough) this.resetHideTimer()
    }
    if (!after.nowPlaying) this.dismissToast(false)
    else if (this.notice) this.view('toast')
    this.refreshDemand()
    if (before !== after) this.notifyPreferences()
    this.sendMain(channels.status, this.status())
  }

  notifyPreferences() {
    this.sendMain(channels.preferences, this.settings.overlay)
  }

  private appearance(): OverlayAppearance {
    const { tokens, definition } = ThemeManager.resolve(this.settings)
    return {
      theme: definition.id, scheme: definition.scheme, tokens, language: this.settings.language,
      motion: this.settings.motion, glow: this.settings.glow ? this.settings.glowIntensity : 0,
    }
  }

  private status(): OverlayStatus {
    const primary = screen.getPrimaryDisplay().id
    return {
      shortcut: !this.settings.overlay.enabled ? 'disabled' : this.shortcut ? 'registered' : 'conflict',
      monitors: screen.getAllDisplays().map(display => ({
        id: display.id, label: display.label, primary: display.id === primary,
      })),
    }
  }

  private sourceLoading = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
    // The SoundCloud widget navigates its own frame without replacing the player.
    if (!event.isMainFrame || event.isSameDocument) return
    this.sourceOnline = false
    this.track = null
    this.art = null
    this.lastNoticeKey = undefined
    this.send('player', { kind: 'visible', value: false })
    this.refreshDemand(true)
    this.dismissToast(false)
  }

  private stopCapture = () => {
    if (!this.capturing) return
    this.capturing = false
    globalShortcut.setSuspended(false)
  }

  private bind() {
    const main = (event: IpcMainEvent | IpcMainInvokeEvent, length: number, args: unknown[]) => {
      const contents = this.main.webContents
      if (event.sender !== contents || event.senderFrame !== contents.mainFrame ||
          event.senderFrame?.url !== entryURL || args.length !== length) throw new Error('Invalid overlay source request')
    }
    const surface = (event: IpcMainEvent | IpcMainInvokeEvent, length: number, args: unknown[]) => {
      for (const [kind, { window }] of this.windows) {
        const contents = window.webContents
        if (event.sender === contents && event.senderFrame === contents.mainFrame &&
            event.senderFrame?.url === overlayURL && args.length === length) return kind
      }
      throw new Error('Invalid overlay view request')
    }
    const handle = (channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) => {
      ipcMain.handle(channel, handler)
      this.handlers.push(channel)
    }
    const listen = (channel: string, handler: (event: IpcMainEvent, ...args: unknown[]) => void) => {
      const checked: typeof handler = (event, ...args) => {
        try { handler(event, ...args) } catch (error) { console.warn('Invalid overlay event', error) }
      }
      ipcMain.on(channel, checked)
      this.listeners.push([channel, checked])
    }
    handle(channels.sourceReady, (event, ...args) => {
      main(event, 0, args)
      this.sourceOnline = true
      return this.demand
    })
    handle(channels.read, (event, ...args) => { main(event, 0, args); return this.status() })
    handle(channels.preview, (event, ...args) => {
      main(event, 0, args)
      return this.show(true)
    })
    handle(channels.capture, (event, ...args) => {
      main(event, 1, args)
      if (typeof args[0] !== 'boolean') throw new Error('Invalid overlay capture')
      if (!args[0]) { this.stopCapture(); return }
      if (this.main.isFocused() && this.shortcut) {
        this.capturing = true
        globalShortcut.setSuspended(true)
      }
    })
    handle(channels.viewCommand, (event, ...args) => {
      if (surface(event, 1, args) !== 'player' || !this.desired || !validOverlayCommand(args[0])) {
        throw new Error('Invalid overlay command')
      }
      this.command(args[0])
    })
    listen(channels.publish, (event, ...args) => {
      main(event, 1, args)
      if (!validOverlayUpdate(args[0])) throw new Error('Invalid overlay update')
      if (this.sourceOnline) this.update(args[0])
    })
    listen(channels.viewReady, (event, ...args) => {
      const kind = surface(event, 0, args)
      const target = this.windows.get(kind)!
      target.ready = true
      this.view(kind)
      if (kind === 'player' && this.desired) {
        this.layout(target.window, false)
        this.refreshDemand(true)
      }
      if (kind === 'toast' && this.notice) this.showToast(this.notice)
    })
  }

  private sendMain(channel: string, value: unknown) {
    if (!this.main.isDestroyed() && !this.main.webContents.isDestroyed()) this.main.webContents.send(channel, value)
  }

  private send(kind: Surface, event: OverlayEvent) {
    const target = this.windows.get(kind)
    if (target?.ready && !target.window.isDestroyed()) target.window.webContents.send(channels.viewEvent, event)
  }

  private view(kind: Surface) {
    const { mode, opacity, blur, pinned } = this.settings.overlay
    this.send(kind, { kind: 'view', view: {
      surface: kind, appearance: this.look, mode, blur, pinned, passthrough: this.passthrough,
      opacity: kind === 'toast' ? 100 : this.restoreOpacity ? 100 : opacity,
    } })
  }

  private refreshDemand(force = false) {
    const full = !this.disposed && this.desired && this.windows.get('player')?.ready === true
    const artwork = !this.disposed && (full || this.settings.overlay.nowPlaying)
    if (!force && this.demand.full === full && this.demand.artwork === artwork) return
    this.demand = { revision: this.demand.revision + 1, full, artwork }
    if (this.sourceOnline) this.sendMain(channels.demand, this.demand)
  }

  private update(update: OverlayUpdate) {
    switch (update.kind) {
      case 'snapshot':
        if (this.demand.full && update.revision === this.demand.revision) {
          this.hydrated = update.revision
          this.send('player', update)
        }
        return
      case 'track': {
        if (this.track?.key !== update.track?.key) this.art = null
        if (!update.track) this.lastNoticeKey = undefined
        // A paused track restored from disk has not just started playing.
        if (!this.track && update.phase === 'Paused') this.lastNoticeKey = update.track?.key
        this.track = update.track
        if ((update.phase === 'Playing' || update.phase === 'Buffering') && update.track &&
            update.track.key !== this.lastNoticeKey) {
          this.lastNoticeKey = update.track.key
          this.showToast(update.track)
        }
        break
      }
      case 'art':
        if (update.art.key !== this.track?.key) return
        this.art = update.art
        if (this.notice?.key === update.art.key && this.windows.get('toast')?.window.isVisible()) this.send('toast', update)
        break
    }
    // Both snapshots and updates travel on one ordered IPC channel from the player.
    // Ignore incremental messages from before the requested snapshot.
    if (this.demand.full && this.hydrated === this.demand.revision) this.send('player', update)
  }

  private command(command: OverlayViewCommand) {
    switch (command.kind) {
      case 'hide': this.hide(); return
      case 'hover':
        this.hovered = command.value
        this.resetHideTimer()
        return
      case 'mode': this.commit({ mode: command.mode }); break
      case 'pin': this.commit({ pinned: !this.settings.overlay.pinned }); break
      case 'passthrough': {
        const passthrough = !this.passthrough
        this.forceInteractive = false
        this.commit({ passthrough })
        break
      }
      default: this.sendMain(channels.command, command)
    }
    this.resetHideTimer()
  }

  private get passthrough() { return this.settings.overlay.passthrough && !this.forceInteractive }

  private activateShortcut = () => {
    const now = performance.now()
    const repeated = now - this.lastShortcutAt < 175
    this.lastShortcutAt = now
    if (repeated || this.capturing) return
    if (!this.desired) this.show(false)
    else if (this.passthrough || (this.settings.overlay.opacity === 0 && !this.restoreOpacity)) this.show(true)
    else this.hide()
  }

  private create(kind: Surface) {
    const toast = kind === 'toast'
    const window = new BrowserWindow({
      ...(toast ? nowPlayingSize : overlaySizes[this.settings.overlay.mode]),
      title: toast ? 'Lumen Now Playing' : 'Lumen Overlay', show: false, frame: false,
      transparent: true, backgroundColor: '#00000000', hasShadow: false,
      skipTaskbar: true, fullscreenable: false, maximizable: false, minimizable: false,
      resizable: false, focusable: !toast, movable: !toast, autoHideMenuBar: true,
      webPreferences: {
        preload: this.preload, contextIsolation: true, nodeIntegration: false,
        sandbox: true, webSecurity: true, webviewTag: false,
      },
    })
    const target = { window, ready: false }
    this.windows.set(kind, target)
    window.setMenu(null)
    window.on('page-title-updated', event => event.preventDefault())
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-frame-navigate', event => event.preventDefault())
    window.webContents.on('will-navigate', event => event.preventDefault())
    window.webContents.on('will-attach-webview', event => event.preventDefault())
    window.webContents.on('did-start-loading', () => {
      target.ready = false
      if (!toast) this.refreshDemand()
    })
    window.webContents.on('render-process-gone', () => { if (!window.isDestroyed()) window.destroy() })
    window.on('closed', () => {
      this.windows.delete(kind)
      if (kind === 'player') {
        this.desired = false
        this.refreshDemand()
      } else this.notice = null
    })
    if (toast) {
      window.setAlwaysOnTop(true, 'screen-saver')
      window.setIgnoreMouseEvents(true)
    } else {
      window.webContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.key === 'Escape') {
          event.preventDefault()
          this.hide()
        }
      })
      window.on('will-move', () => {
        this.moving = true
        clearTimeout(this.resizeTimer)
      })
      window.on('move', this.windowMoved)
      window.on('moved', this.windowMoved)
      window.on('close', event => { event.preventDefault(); this.hide() })
    }
    void window.loadURL(overlayURL).catch(error => {
      if (!window.isDestroyed()) { console.error('Lumen Overlay could not load', error); window.destroy() }
    })
    return target
  }

  private show(recover: boolean) {
    if (!this.settings.overlay.enabled || this.disposed) return false
    if (!this.desired) {
      this.focusedBefore = BrowserWindow.getFocusedWindow()
      this.dragged = null
    }
    this.desired = true
    this.forceInteractive = recover
    this.restoreOpacity = (recover || !this.windows.get('player')?.window.isVisible()) && this.settings.overlay.opacity === 0
    const target = this.windows.get('player') ?? this.create('player')
    this.layout(target.window, false, false, !target.window.isVisible())
    this.interactivity()
    this.view('player')
    // Let a foreground application or game keep keyboard focus until the user clicks the panel.
    if (!this.passthrough && (this.focusedBefore || target.window.isFocused())) target.window.show()
    else target.window.showInactive()
    if (!this.settings.overlay.pinned) target.window.moveTop()
    this.refreshDemand(target.ready)
    this.resetHideTimer()
    return true
  }

  private hide() {
    const window = this.windows.get('player')?.window
    const wasFocused = window?.isFocused()
    this.savePosition()
    this.desired = false
    this.hovered = false
    clearTimeout(this.resizeTimer)
    clearTimeout(this.hideTimer)
    this.send('player', { kind: 'visible', value: false })
    window?.hide()
    if (wasFocused && this.focusedBefore && !this.focusedBefore.isDestroyed() &&
        this.focusedBefore.isVisible() && !this.focusedBefore.isMinimized()) this.focusedBefore.focus()
    this.focusedBefore = null
    this.refreshDemand()
  }

  private interactivity() {
    const window = this.windows.get('player')?.window
    if (!window) return
    window.setAlwaysOnTop(this.settings.overlay.pinned, 'screen-saver')
    window.setIgnoreMouseEvents(this.passthrough)
    if (this.passthrough) {
      this.hovered = false
      if (window.isFocused()) window.blur()
    }
    window.setFocusable(!this.passthrough)
  }

  private resetHideTimer() {
    clearTimeout(this.hideTimer)
    const seconds = this.settings.overlay.autoHide
    if (seconds && this.desired && !this.hovered) this.hideTimer = setTimeout(() => this.hide(), seconds * 1000)
  }

  private selectDisplay(selected: number | null | undefined) {
    return screen.getAllDisplays().find(display => display.id === selected)
  }

  private layout(window: BrowserWindow, toast: boolean, animate = false, reposition = false) {
    if (!toast) clearTimeout(this.resizeTimer)
    const { mode, scale, monitor, position, remember, location } = this.settings.overlay
    const saved = toast ? null : this.dragged ?? (remember && (monitor === null || location?.monitor === monitor) ? location : null)
    const display = this.selectDisplay(saved?.monitor) ??
      (reposition || toast ? undefined : this.selectDisplay(this.display?.id)) ??
      this.selectDisplay(monitor) ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const size = toast ? nowPlayingSize : overlaySizes[mode]
    const { zoom, bounds } = overlayBounds(display.workArea, size, toast ? 100 : scale, position,
      saved?.monitor === display.id ? saved : null)
    if (!toast) this.display = display
    window.webContents.setZoomFactor(zoom)
    const from = window.getBounds()
    const profile = this.motionProfile()
    const duration = animate && window.isVisible() && profile.groups.overlays ? overlayMotionTiming(profile) : 0
    if (!duration) { window.setBounds(bounds); return }
    const start = performance.now()
    const interval = 1000 / (profile.fps === 'auto' ? (profile.performance ? 30 : 60) : profile.fps)
    const tick = () => {
      if (!this.desired || window.isDestroyed()) return
      const elapsed = Math.min(1, (performance.now() - start) / duration)
      const amount = 1 - (1 - elapsed) ** 3
      const blend = (key: keyof Rectangle) => Math.round(from[key] + (bounds[key] - from[key]) * amount)
      window.setBounds({ x: blend('x'), y: blend('y'), width: blend('width'), height: blend('height') })
      if (elapsed < 1) this.resizeTimer = setTimeout(tick, interval)
    }
    tick()
  }

  private windowMoved = () => {
    if (!this.moving) return
    clearTimeout(this.positionTimer)
    this.positionTimer = setTimeout(this.savePosition, 140)
  }

  private savePosition = () => {
    if (!this.moving) return
    this.moving = false
    const player = this.windows.get('player')?.window
    if (!player) return
    const bounds = player.getBounds()
    const display = screen.getDisplayMatching(bounds)
    this.display = display
    const location = { monitor: display.id, x: bounds.x - display.workArea.x, y: bounds.y - display.workArea.y }
    this.dragged = location
    if (this.settings.overlay.remember) {
      try {
        this.settings = this.persistLocation(location)
        this.notifyPreferences()
      } catch (error) { console.error('Could not save Lumen Overlay position', error) }
    }
  }

  private displaysChanged = () => {
    const player = this.windows.get('player')?.window
    if (this.desired && player) this.layout(player, false, false, true)
    const toast = this.windows.get('toast')?.window
    if (toast?.isVisible()) this.layout(toast, true)
    this.sendMain(channels.status, this.status())
  }

  private motionProfile() {
    return resolveMotion(this.settings.motion, systemPreferences.getAnimationSettings().prefersReducedMotion)
  }

  private showToast(track: OverlayTrack) {
    if (!this.settings.overlay.nowPlaying || this.disposed) return
    this.notice = track
    clearTimeout(this.toastTimer)
    clearTimeout(this.toastEnd)
    const target = this.windows.get('toast') ?? this.create('toast')
    if (!target.ready) return
    this.layout(target.window, true)
    this.send('toast', { kind: 'toast', track, art: this.art?.key === track.key ? this.art : null })
    target.window.showInactive()
    this.toastTimer = setTimeout(() => this.dismissToast(true), this.settings.overlay.notificationSeconds * 1000)
  }

  private dismissToast(fade: boolean) {
    clearTimeout(this.toastTimer)
    clearTimeout(this.toastEnd)
    this.notice = null
    const toast = this.windows.get('toast')?.window
    if (!toast?.isVisible()) return
    const profile = this.motionProfile()
    if (!fade || !profile.groups.overlays) {
      this.send('toast', { kind: 'visible', value: false })
      toast.hide()
      return
    }
    this.send('toast', { kind: 'dismiss-toast' })
    this.toastEnd = setTimeout(() => {
      if (toast.isDestroyed()) return
      this.send('toast', { kind: 'visible', value: false })
      toast.hide()
    }, overlayMotionTiming(profile) + 35)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.refreshDemand()
    this.stopCapture()
    this.main.off('blur', this.stopCapture)
    if (!this.main.isDestroyed()) this.main.webContents.off('did-start-navigation', this.sourceLoading)
    if (this.shortcut) globalShortcut.unregister(this.shortcut)
    screen.off('display-added', this.displaysChanged)
    screen.off('display-removed', this.displaysChanged)
    screen.off('display-metrics-changed', this.displaysChanged)
    this.savePosition()
    for (const timer of [this.resizeTimer, this.positionTimer, this.hideTimer, this.toastTimer, this.toastEnd]) clearTimeout(timer)
    for (const channel of this.handlers) ipcMain.removeHandler(channel)
    for (const [channel, listener] of this.listeners) ipcMain.removeListener(channel, listener)
    for (const { window } of this.windows.values()) window.destroy()
  }
}
