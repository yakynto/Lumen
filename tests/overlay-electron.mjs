import { app, BrowserWindow, dialog, globalShortcut, ipcMain, screen } from 'electron'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { checkMovingProgress } from './progress-electron.mjs'

const profile = process.env.LUMEN_TEST_PROFILE
const restart = process.env.LUMEN_TEST_OVERLAY === 'restart'
app.setPath('userData', profile)
if (restart) app.commandLine.appendSwitch('force-device-scale-factor', '1.25')
const timeout = setTimeout(() => { console.error('Overlay test timed out'); app.exit(1) }, 33000)
const read = async (window, script) => {
  try { return await window.webContents.executeJavaScript(script, true) }
  catch (error) { throw new Error('Renderer call failed: ' + script + '\n' + error.message, { cause: error }) }
}
const call = (window, value) => read(window, 'window.lumenOverlay.command(' + JSON.stringify(value) + ')')
async function wait(check, label) {
  const end = Date.now() + 5000
  do {
    const result = await check()
    if (result) return result
    await delay(50)
  } while (Date.now() < end)
  assert.fail(label)
}
const item = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
const check = (window, condition) => wait(() => read(window, 'Boolean(' + condition + ')'), condition)
const click = (window, selector) => read(window, item(selector) + '.click()')
const settings = (window, patch) => read(window, 'window.lumen.updateSettings(' + JSON.stringify(patch) + ')')
const playerWindow = () => BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Lumen Overlay')
const toastWindow = () => BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Lumen Now Playing')
const mouseMethods = `[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);`
async function windowsInput(method, script) {
  await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Add-Type -Name OverlayInput -Namespace LumenTest -MemberDefinition @'
      ${method}
'@
    ${script}`], { windowsHide: true })
}
async function shortcut(letter) {
  const key = letter.charCodeAt(0)
  await windowsInput('[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);',
    `foreach ($key in 17,16,${key}) { [LumenTest.OverlayInput]::keybd_event($key, 0, 0, [UIntPtr]::Zero) }
    Start-Sleep -Milliseconds 60
    foreach ($key in ${key},16,17) { [LumenTest.OverlayInput]::keybd_event($key, 0, 2, [UIntPtr]::Zero) }`)
}
async function clickThrough(overlay) {
  const bounds = overlay.getBounds()
  const underneath = new BrowserWindow({ ...bounds, show: false, frame: false })
  try {
    await underneath.loadURL('data:text/html,<title>Overlay click-through test</title>')
    await read(underneath, "window.addEventListener('click', () => { document.title = 'Clicked underneath' })")
    underneath.show()
    await wait(() => underneath.isFocused(), 'Fixture window has mouse focus below the pinned overlay')
    const point = screen.dipToScreenPoint({ x: bounds.x + 120, y: bounds.y + 75 })
    const previous = screen.dipToScreenPoint(screen.getCursorScreenPoint())
    await windowsInput(mouseMethods,
      `[LumenTest.OverlayInput]::SetCursorPos(${point.x}, ${point.y}) | Out-Null
      [LumenTest.OverlayInput]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
      [LumenTest.OverlayInput]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 80
      [LumenTest.OverlayInput]::SetCursorPos(${previous.x}, ${previous.y}) | Out-Null`)
    await wait(() => underneath.getTitle() === 'Clicked underneath', 'The native mouse click passed through')
  } finally { underneath.destroy() }
}
async function dragWindow(overlay) {
  const bounds = overlay.getBounds()
  const from = screen.dipToScreenPoint({ x: bounds.x + 82, y: bounds.y + 35 })
  const to = screen.dipToScreenPoint({ x: bounds.x + 125, y: bounds.y + 65 })
  const previous = screen.dipToScreenPoint(screen.getCursorScreenPoint())
  overlay.focus()
  await wait(() => overlay.isFocused(), 'Overlay owns focus before the drag')
  await windowsInput(mouseMethods,
    `[LumenTest.OverlayInput]::SetCursorPos(${from.x}, ${from.y}) | Out-Null
    Start-Sleep -Milliseconds 60
    [LumenTest.OverlayInput]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
    foreach ($step in 1..5) {
      [LumenTest.OverlayInput]::SetCursorPos(${from.x} + ($step * (${to.x} - ${from.x}) / 5),
        ${from.y} + ($step * (${to.y} - ${from.y}) / 5)) | Out-Null
      Start-Sleep -Milliseconds 40
    }
    [LumenTest.OverlayInput]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 60
    [LumenTest.OverlayInput]::SetCursorPos(${previous.x}, ${previous.y}) | Out-Null`)
  await wait(() => overlay.getBounds().x > bounds.x + 20, 'Frameless overlay moved when dragged by its header')
  return overlay.getBounds()
}

app.once('browser-window-created', (_event, main) => {
  let clocks = 0
  ipcMain.on('lumen:overlay:publish', (_event, update) => { if (update.kind === 'clock') clocks++ })
  const mouse = new WeakMap()
  const passThrough = BrowserWindow.prototype.setIgnoreMouseEvents
  BrowserWindow.prototype.setIgnoreMouseEvents = function (enabled, options) {
    mouse.set(this, enabled)
    if (options) return passThrough.call(this, enabled, options)
    return passThrough.call(this, enabled)
  }
  main.webContents.once('did-finish-load', async () => {
    try {
      await check(main, item('.nav-item[aria-label="Настройки"]'))
      if (restart) {
        const saved = (await read(main, 'window.lumen.settings()')).overlay
        assert.equal(saved.mode, 'expanded')
        assert.equal(saved.shortcut, 'Ctrl+Shift+KeyJ')
        assert.equal(saved.scale, 140)
        assert.equal(saved.opacity, 0)
        assert.ok(saved.location)
        await shortcut('J')
        const overlay = await wait(playerWindow, 'Restored shortcut opens overlay')
        await check(overlay, item('.overlay-player[data-mode="expanded"]'))
        assert.equal(await read(overlay, 'getComputedStyle(document.querySelector(".overlay-player")).opacity'), '1')
        const workArea = screen.getDisplayMatching(overlay.getBounds()).workArea
        assert.equal(overlay.getBounds().x, workArea.x + saved.location.x)
        assert.equal(overlay.getBounds().y, workArea.y + saved.location.y)
        const zoom = Math.min(1.4, (workArea.width - 24) / 376, (workArea.height - 24) / 495)
        assert.ok(Math.abs(overlay.webContents.getZoomFactor() - zoom) < .02, 'Zoom follows the available work area')
        console.log('PASS · Custom shortcut, mode, scale, zero-opacity recovery and dragged position restored at 125% DPI')
      } else {
        assert.equal(await read(main, 'window.lumen.overlay.status().then(value => value.shortcut)'), 'registered')
        assert.equal(playerWindow(), undefined)
        await click(main, '.nav-item[aria-label="Настройки"]')
        await click(main, '[data-category="overlay"]')
        await check(main, item('#settings-overlay:not([hidden])'))
        await settings(main, { motion: { mode: 'off' } })
        assert.ok(globalShortcut.register('Ctrl+Shift+U', () => {}))
        try {
          await assert.rejects(() => settings(main, { overlay: { shortcut: 'Ctrl+Shift+KeyU' } }), /LUMEN_OVERLAY_SHORTCUT_CONFLICT/)
          assert.ok(globalShortcut.isRegistered('Ctrl+Shift+L'))
        } finally { globalShortcut.unregister('Ctrl+Shift+U') }
        await assert.rejects(() => settings(main, { overlay: { shortcut: 'Ctrl+KeyK' } }), /LUMEN_OVERLAY_SHORTCUT_CONFLICT/)
        main.minimize()
        await wait(() => main.isMinimized(), 'Main window minimized')
        await shortcut('L')
        const overlay = await wait(playerWindow, 'Default shortcut opens overlay')
        await check(overlay, item('.overlay-player[data-mode="standard"]'))
        assert.equal(overlay.isAlwaysOnTop(), true)
        assert.equal(main.isMinimized(), true)
        assert.deepEqual(await read(overlay, '[typeof window.lumen, typeof require, typeof document.createElement]'),
          ['undefined', 'undefined', 'function'])
        await assert.rejects(() => call(overlay, { kind: 'volume', value: 10 }), /Invalid overlay command/)
        await shortcut('L')
        await wait(() => !overlay.isVisible(), 'Global shortcut closes overlay')
        assert.equal(main.isMinimized(), true)
        main.restore()
        main.focus()
        await read(main, 'window.lumen.overlay.preview()')
        await wait(() => overlay.isVisible(), 'Overlay settings preview')
        overlay.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
        await wait(() => !overlay.isVisible() && main.isFocused(), 'Escape hides overlay and restores the previous window')
        console.log('PASS · Windows shortcut toggles minimized Lumen, occupied accelerators, Escape, focus and isolated preload')

        const example = await readFile(new URL('./fixtures/Tone.wav', import.meta.url))
        const tone = example.subarray(44)
        const extended = Buffer.concat([example.subarray(0, 44), ...Array(160).fill(tone)])
        extended.writeUInt32LE(extended.length - 8, 4)
        extended.writeUInt32LE(extended.length - 44, 40)
        const first = join(profile, 'Overlay A.wav')
        const second = join(profile, 'Overlay B.wav')
        await writeFile(first, extended)
        const secondTone = Buffer.from(extended)
        secondTone.writeInt16LE(250, 44)
        await writeFile(second, secondTone)
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [first, second] })
        await click(main, '.nav-item[aria-label="Локальная музыка"]')
        await check(main, item('[data-import-files]:enabled'))
        await click(main, '[data-import-files]')
        await check(main, item('.track-identity[title="Overlay A"]'))
        await check(main, item('.track-identity[title="Overlay B"]'))
        const playTrack = title => read(main, item('.track-identity[title="' + title + '"]') +
          '.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))')
        await playTrack('Overlay A')
        await check(main, 'navigator.mediaSession.playbackState === "playing"')
        main.minimize()
        await shortcut('L')
        await check(overlay, item('.overlay-identity strong') + '?.textContent === "Overlay A"')
        await checkMovingProgress(script => read(overlay, script), '.overlay-progress input', '--fill')
        await click(overlay, '[aria-label="Пауза"]')
        await check(main, 'navigator.mediaSession.playbackState === "paused"')
        await call(overlay, { kind: 'rate', value: 1.25 })
        await check(main, item('audio') + '?.playbackRate === 1.25')
        await call(overlay, { kind: 'volume', value: .42 })
        await check(main, item('.player-bar .volume input') + '?.value === "42"')
        const debug = overlay.webContents.debugger
        debug.attach('1.3')
        try {
          await debug.sendCommand('DOM.enable')
          await debug.sendCommand('CSS.enable')
          const { root } = await debug.sendCommand('DOM.getDocument')
          const { nodeId } = await debug.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: '.overlay-favorite' })
          for (const pressed of [false, true]) {
            for (const forcedPseudoClasses of [[], ['hover'], ['hover', 'active'], ['focus-visible']]) {
              await debug.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses })
              assert.equal(await read(overlay, `(() => {
                const button = document.querySelector('.overlay-favorite')
                const heart = button.querySelector('svg')
                const style = getComputedStyle(button)
                return style.backgroundColor === 'rgba(0, 0, 0, 0)' &&
                  style.width === '29px' && style.height === '29px' && heart.getBoundingClientRect().width === 16 &&
                  getComputedStyle(heart).fill === (${pressed} ? style.color : 'rgba(0, 0, 0, 0)')
              })()`), true, 'Heart style in ' + forcedPseudoClasses.join(', ') + ' with aria-pressed=' + pressed)
            }
            if (!pressed) {
              await click(overlay, '.overlay-favorite')
              await check(overlay, item('.overlay-favorite[aria-pressed=true]'))
            }
          }
        } finally { debug.detach() }
        await check(main, item('.player-bar [aria-label="Убрать из любимых"]') + '?.getAttribute("aria-pressed") === "true"')
        const heartDuration = 'parseFloat(getComputedStyle(document.querySelector(".overlay-favorite svg")).transitionDuration)'
        await check(overlay, heartDuration + ' === 0')
        await settings(main, { motion: { mode: 'standard' } })
        await check(overlay, heartDuration + ' > 0')
        await settings(main, { motion: { mode: 'off' } })
        await click(overlay, '[aria-label="Перемешивание"]')
        await check(main, item('.player-bar [aria-label="Перемешивание"]') + '?.getAttribute("aria-pressed") === "true"')
        await click(overlay, '[aria-label="Повтор · выключен"]')
        await check(main, item('.player-bar [aria-label="Повтор · один трек"]'))
        await read(overlay, `(() => {
          const slider = document.querySelector('.overlay-progress input');
          slider.value = '2500';
          slider.dispatchEvent(new PointerEvent('pointerup', {bubbles:true}));
        })()`)
        await check(main, item('audio') + '?.currentTime >= 2.45')
        await read(main, item('.player-bar .play-key') + '.click()')
        await check(overlay, item('[aria-label="Пауза"]'))
        await call(overlay, { kind: 'mode', mode: 'compact' })
        await check(overlay, item('.overlay-player[data-mode="compact"]'))
        assert.ok(!await read(overlay, '!!' + item('.overlay-progress')))
        const compact = overlay.getBounds()
        await click(overlay, '[aria-label="Открыть очередь"]')
        await check(overlay, item('.overlay-player[data-mode="expanded"] .overlay-queue li'))
        assert.ok(overlay.getBounds().height > compact.height)
        assert.equal(await read(overlay, 'document.documentElement.scrollHeight === innerHeight'), true)
        assert.equal(await read(overlay, 'document.querySelectorAll("audio,iframe").length'), 0)
        if (process.env.LUMEN_TEST_SCREENSHOT) {
          await writeFile(process.env.LUMEN_TEST_SCREENSHOT, (await overlay.webContents.capturePage()).toPNG())
        }
        console.log('PASS · Local playback, pause, seek, volume, speed, shuffle, repeat, likes and all three overlay modes')

        await settings(main, { theme: 'light', overlay: { scale: 140, opacity: 0, passthrough: true } })
        await check(overlay, 'document.documentElement.dataset.theme === "light" && getComputedStyle(document.querySelector(".overlay-player")).opacity === "0"')
        assert.equal(mouse.get(overlay), true)
        assert.equal(main.webContents.getZoomFactor(), 1)
        await shortcut('L')
        await check(overlay, 'getComputedStyle(document.querySelector(".overlay-player")).opacity === "1"')
        assert.equal(mouse.get(overlay), false)
        await click(overlay, '[aria-label="Закрепить поверх окон"]')
        await wait(() => !overlay.isAlwaysOnTop(), 'Unpin drops always-on-top')
        await click(overlay, '[aria-label="Сквозные клики"]')
        await wait(() => mouse.get(overlay) === true, 'Click-through toggles back on')
        await shortcut('L')
        await wait(() => mouse.get(overlay) === false, 'Shortcut recovers click-through after a second activation')
        await settings(main, { theme: 'monochrome', overlay: { passthrough: false, shortcut: 'Ctrl+Shift+KeyJ' } })
        await check(overlay, 'document.documentElement.dataset.theme === "monochrome"')
        await settings(main, { overlay: { pinned: true, opacity: 85, passthrough: true } })
        await clickThrough(overlay)
        await read(main, 'window.lumen.overlay.preview()')
        await settings(main, { overlay: { passthrough: false, opacity: 0 } })
        const displays = screen.getAllDisplays()
        for (const display of displays) {
          await settings(main, { overlay: { monitor: display.id, position: 'top-left' } })
          assert.equal(screen.getDisplayMatching(overlay.getBounds()).id, display.id)
        }
        const display = screen.getPrimaryDisplay()
        await settings(main, { overlay: { monitor: display.id, position: 'top-left' } })
        await read(main, 'window.lumen.overlay.preview()')
        const moved = await dragWindow(overlay)
        await wait(async () => (await read(main, 'window.lumen.settings()')).overlay.location?.x === moved.x - display.workArea.x,
          'Dragged position saved')

        await call(overlay, { kind: 'hide' })
        main.restore()
        main.focus()
        await delay(250)
        const hiddenClockCount = clocks
        await delay(330)
        assert.equal(clocks, hiddenClockCount, 'A hidden window receives no playback clock updates')
        await click(main, '#enter-fullscreen')
        await check(main, item('.full-favorite[aria-pressed=true]'))
        assert.equal(await read(main, `(() => {
          const button = document.querySelector('.full-favorite')
          const heart = button.querySelector('svg')
          const title = document.querySelector('.full-player h1').getBoundingClientRect()
          const bounds = button.getBoundingClientRect()
          const style = getComputedStyle(button)
          return Math.abs(title.left + title.width / 2 - innerWidth / 2) < 2 && bounds.left > title.right &&
            style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.borderTopWidth === '0px' &&
            getComputedStyle(heart).fill === style.color
        })()`), true)
        await read(main, 'window.lumen.overlay.preview()')
        await check(overlay, item('.overlay-favorite[aria-pressed=true]'))
        await click(main, '.full-favorite')
        await check(main, item('.full-favorite[aria-pressed=false]') + ' && ' +
          item('.player-identity button[aria-pressed=false]'))
        assert.equal(await read(main, 'window.lumen.library().then(library => !library.tracks.find(track => track.title === "Overlay A").favorite)'), true)
        await check(overlay, item('.overlay-favorite[aria-pressed=false]'))
        await click(overlay, '.overlay-favorite')
        await check(main, item('.full-favorite[aria-pressed=true]') + ' && ' +
          item('.player-identity button[aria-pressed=true]'))
        await call(overlay, { kind: 'hide' })
        await click(main, '#exit-fullscreen')
        await check(main, '!' + item('.full-player'))
        console.log('PASS · Fullscreen, library, player bar and Overlay share the favorite state')
        await settings(main, { overlay: { nowPlaying: true, notificationSeconds: 2 } })
        main.minimize()
        await wait(() => main.isMinimized(), 'Lumen is minimized before the manual track change')
        await playTrack('Overlay B')
        await check(main, 'navigator.mediaSession.metadata?.title === "Overlay B" && navigator.mediaSession.playbackState === "playing"')
        const toast = await wait(toastWindow, 'Now Playing notification')
        await check(toast, item('.now-playing strong') + '?.textContent === "Overlay B"')
        assert.equal(toast.isFocused(), false)
        assert.equal(main.isMinimized(), true)
        assert.equal(mouse.get(toast), true)
        await wait(() => !toast.isVisible(), 'Notification auto-dismisses')
        await shortcut('J')
        await check(overlay, item('.overlay-identity strong') + '?.textContent === "Overlay B" && ' +
          '!!' + item('[aria-label="Пауза"]') + ' && ' + item('.overlay-progress input') + '?.max === "16000"')
        await call(overlay, { kind: 'shuffle' })
        await call(overlay, { kind: 'repeat' })
        await call(overlay, { kind: 'repeat' })
        await check(main, item('.player-bar [aria-label="Перемешивание"][aria-pressed=false]') + ' && ' +
          item('.player-bar [aria-label="Повтор · выключен"]'))
        await call(overlay, { kind: 'hide' })
        await read(main, item('.player-bar .play-key') + '.click()')
        await check(main, 'navigator.mediaSession.playbackState === "paused"')
        await read(main, 'document.querySelector("audio").currentTime = 3')
        await read(main, item('.player-bar .play-key') + '.click()')
        await check(main, 'navigator.mediaSession.playbackState === "playing"')
        await delay(300)
        assert.equal(toast.isVisible(), false)
        assert.equal(BrowserWindow.getAllWindows().filter(window => window.getTitle() === 'Lumen Now Playing').length, 1)

        main.restore()
        await settings(main, { minimizeToTray: true, overlay: { notificationSeconds: 3 } })
        const [firstInOrder, nextInOrder] = await read(main, '[...document.querySelectorAll(".track-identity")].map(track => track.title)')
        const currentTitle = 'navigator.mediaSession.metadata?.title === '
        if (firstInOrder === 'Overlay B') {
          await playTrack('Overlay A')
          await check(main, currentTitle + '"Overlay A"')
        }
        await playTrack(firstInOrder)
        await check(toast, item('.now-playing strong') + '?.textContent === ' + JSON.stringify(firstInOrder))
        main.minimize()
        await wait(() => !main.isVisible(), 'Main window is hidden in the tray')
        await read(main, `(() => {
          const audio = document.querySelector('audio')
          audio.currentTime = audio.duration - .15
        })()`)
        await check(main, currentTitle + JSON.stringify(nextInOrder))
        await check(toast, item('.now-playing strong') + '?.textContent === ' + JSON.stringify(nextInOrder))
        assert.equal(main.isVisible(), false)
        assert.equal(toast.isFocused(), false)
        await shortcut('J')
        await check(overlay, item('.overlay-identity strong') + '?.textContent === ' + JSON.stringify(nextInOrder) + ' && ' +
          '!!' + item('[aria-label="Пауза"]') + ' && ' + item('.overlay-progress input') + '?.max === "16000"')
        for (const [label, expected] of [['Следующий трек', firstInOrder], ['Предыдущий трек', nextInOrder]]) {
          await click(overlay, '[aria-label="' + label + '"]:enabled')
          await check(main, currentTitle + JSON.stringify(expected))
          await check(overlay, item('.overlay-identity strong') + '?.textContent === ' + JSON.stringify(expected))
        }
        await call(overlay, { kind: 'hide' })
        await settings(main, { overlay: { nowPlaying: false } })
        await wait(() => !toast.isVisible(), 'Disabling notifications closes a visible toast')
        await playTrack('Overlay A')
        await check(main, 'navigator.mediaSession.metadata?.title === "Overlay A"')
        await shortcut('J')
        await check(overlay, item('.overlay-identity strong') + '?.textContent === "Overlay A" && !!' +
          item('[aria-label="Убрать из любимых"][aria-pressed=true]'))
        assert.equal(toast.isVisible(), false)
        await call(overlay, { kind: 'hide' })
        main.restore()
        main.show()
        console.log('PASS · Reopen takes a fresh snapshot with notifications on and off, manual change while minimized, auto-advance in tray and no duplicate on pause or seek')
        await settings(main, { overlay: { autoHide: 1 } })
        const area = screen.getPrimaryDisplay().workArea
        const outside = screen.dipToScreenPoint({ x: area.x + area.width - 30, y: area.y + area.height - 30 })
        const previous = screen.dipToScreenPoint(screen.getCursorScreenPoint())
        const cursorTo = point => windowsInput(mouseMethods,
          `[LumenTest.OverlayInput]::SetCursorPos(${point.x}, ${point.y}) | Out-Null`)
        try {
          await cursorTo(outside)
          await read(main, 'window.lumen.overlay.preview()')
          await wait(() => !overlay.isVisible(), 'Overlay hides after configured idle time')
        } finally { await cursorTo(previous) }
        console.log('PASS · Themes, native drag and click-through, monitor placement, hidden IPC, auto-hide and non-focusing notifications')
      }
      clearTimeout(timeout)
      app.quit()
    } catch (error) {
      clearTimeout(timeout)
      console.error(error)
      app.exit(1)
    }
  })
})

await import(new URL('../dist/main/index.mjs', import.meta.url))
