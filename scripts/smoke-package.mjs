import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const exe = process.env.LUMEN_PACKAGED_EXE
  ? resolve(process.env.LUMEN_PACKAGED_EXE)
  : fileURLToPath(new URL('../release/win-unpacked/Lumen.exe', import.meta.url))
const profile = await mkdtemp(join(tmpdir(), 'lumen-packaged-smoke-'))
const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

async function launch(expression, timeoutMs = 7000, executable = exe) {
  const child = spawn(executable, ['--user-data-dir=' + profile, '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1'], { windowsHide: true, stdio: 'inherit' })
  const closed = new Promise((resolve, reject) => { child.once('close', resolve); child.once('error', reject) })
  closed.catch(() => {})
  let socket
  try {
    let target
    for (let i = 0; i < 100 && !target && child.exitCode === null; i++) {
      await delay(120)
      try {
        const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)
        const response = await fetch('http://127.0.0.1:' + Number(port) + '/json/list', { signal: AbortSignal.timeout(1000) })
        target = (await response.json()).find(item => item.url === 'lumen://app/index.html')
      } catch { /* The test profile and endpoint become available asynchronously. */ }
    }
    assert.ok(target, 'Packaged renderer must open')
    socket = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true })
      socket.addEventListener('error', reject, { once: true })
      AbortSignal.timeout(5000).addEventListener('abort', () => reject(new Error('Debugger connection timeout')))
    })
    const result = new Promise((resolve, reject) => {
      socket.addEventListener('message', event => {
        const packet = JSON.parse(event.data)
        if (packet.id !== 1) return
        if (packet.result?.exceptionDetails) reject(new Error(packet.result.result.description))
        else resolve(packet.result?.result?.value)
      })
      AbortSignal.timeout(timeoutMs).addEventListener('abort', () => reject(new Error('Packaged IPC timeout')))
    })
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate',
      params: { expression, awaitPromise: true, returnByValue: true } }))
    return await result
  } finally {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ id: 2, method: 'Browser.close' }))
      socket.close()
    }
    const timeout = setTimeout(() => child.kill(), 2000)
    try { await closed } finally { clearTimeout(timeout) }
  }
}

try {
  const ready = `for (let i = 0; i < 100 && !document.querySelector('[data-import-files]:enabled'); i++) {
    await new Promise(resolve => setTimeout(resolve, 50))
  }`
  const initial = await launch(`(async () => {
    ${ready}
    const status = await window.lumen.status()
    const statistics = await window.lumen.statistics('week')
    const recognition = await window.lumen.lyricsRecognition.state()
    const recommendations = await window.lumen.recommendations('cached')
    const heading = document.querySelector('h1')?.textContent
    const recommendationsHeading = document.querySelector('#recommendations-heading')?.textContent
    document.querySelector('.nav-item[aria-label="Плейлисты"]').click()
    for (let i = 0; i < 40 && !document.querySelector('.playlist-form button[type=button]'); i++) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    document.querySelector('.playlist-form button[type=button]').click()
    for (let i = 0; i < 40 && !document.querySelector('.playlist-import-dialog[open]'); i++) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    const importDialog = document.querySelector('.playlist-import-dialog[open] #playlist-import-heading')?.textContent
    const input = document.getElementById('playlist-import-link')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'https://soundcloud.com/forss/likes')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise(resolve => requestAnimationFrame(resolve))
    const likesLabel = document.querySelector('.playlist-import-dialog button[type=submit]')?.textContent.trim()
    document.querySelector('.playlist-import-dialog button[type=button]').click()
    const invalidPlaylist = await window.lumen.prepareSoundCloudPlaylist('https://soundcloud.com/forss/flickermood')
    const invalidLikes = await window.lumen.importSoundCloudLikes({
      id: crypto.randomUUID(), link: 'https://soundcloud.com/forss/flickermood', playlistId: null,
    })
    const settings = await window.lumen.updateSettings({ minimizeToTray: true, language: 'en', scale: 110, animations: false, theme: 'light',
      fullscreenStyle: 'ambient-glow', fullscreenBackgroundSource: 'theme',
      fullscreenGlowIntensity: 74, fullscreenGlowSize: 140, fullscreenGlowBlur: 125 })
    return { heading, recommendationsHeading, recommendationMode: recommendations.mode, importDialog, likesLabel,
      invalidPlaylist, invalidLikes, status, settings, statistics, recognition }
  })()`)
  assert.equal(initial.heading, 'Главная')
  assert.equal(initial.recommendationsHeading, 'Рекомендации')
  assert.equal(initial.recommendationMode, 'popular')
  assert.equal(initial.importDialog, 'Импортировать плейлист')
  assert.equal(initial.likesLabel, 'Импортировать лайки')
  assert.deepEqual(initial.invalidPlaylist, { status: 'invalid' })
  assert.deepEqual(initial.invalidLikes, { status: 'invalid' })
  assert.equal(initial.status.version, manifest.version)
  assert.equal(initial.status.trackCount, 0)
  assert.equal(initial.statistics.metrics.plays, 0)
  assert.equal(initial.statistics.hours.length, 24)
  assert.equal(initial.recognition.available, process.platform === 'win32' && process.arch === 'x64')
  assert.equal(initial.recognition.settings.enabled, false)
  assert.equal(initial.recognition.models.every(model => !model.ready), true)
  assert.equal(initial.status.systemLogin, process.platform === 'win32')
  assert.deepEqual(initial.status.providers.map(item => item.id), ['local', 'soundcloud'])
  assert.equal(initial.settings.minimizeToTray, true)
  assert.equal(initial.settings.fullscreenStyle, 'ambient-glow')
  assert.equal(initial.settings.fullscreenBackgroundSource, 'theme')
  assert.equal(initial.settings.fullscreenGlowIntensity, 74)
  assert.equal(initial.settings.fullscreenGlowSize, 140)
  assert.equal(initial.settings.fullscreenGlowBlur, 125)
  const restarted = await launch(`(async () => {
    ${ready}
    return { heading: document.querySelector('h1')?.textContent, settings: await window.lumen.settings(),
      animations: document.documentElement.dataset.animations, theme: document.documentElement.dataset.theme,
      background: getComputedStyle(document.documentElement).backgroundColor,
      startupPalette: [...document.styleSheets].find(sheet => sheet.href?.endsWith('/startup-theme.css'))?.cssRules[0]?.cssText }
  })()`)
  assert.equal(restarted.heading, 'Home')
  assert.deepEqual(restarted.settings, initial.settings)
  assert.equal(restarted.animations, 'false')
  assert.equal(restarted.settings.motion.mode, 'off')
  assert.equal(restarted.theme, 'light')
  assert.equal(restarted.background, 'rgb(245, 245, 247)')
  assert.match(restarted.startupPalette, /color-scheme: light/)
  assert.equal(restarted.settings.autoplay, false)
  const zapret = await launch(`(async () => {
    ${ready}
    document.querySelector('.nav-item[aria-label="Settings"]').click()
    for (let i = 0; i < 40 && !document.querySelector('.settings-index'); i++) await new Promise(resolve => setTimeout(resolve, 50))
    document.querySelector('.settings-index button[data-category=motion]').click()
    await new Promise(resolve => requestAnimationFrame(resolve))
    const motionEnabled = document.querySelector('#motion-enabled')?.checked
    const systemMotion = document.querySelector('#motion-follow-system')?.checked
    Array.from(document.querySelectorAll('.settings-index button')).find(el => el.textContent.trim() === 'Zapret').click()
    for (let i = 0; i < 160 && !document.querySelector('.zap-overview'); i++) await new Promise(resolve => setTimeout(resolve, 50))
    return { title: document.querySelector('#settings-zapret .zap-page h1')?.textContent, overview: !!document.querySelector('.zap-overview'),
      sections: document.querySelectorAll('.zap-nav button').length, motionEnabled, systemMotion }
  })()`, 16000)
  assert.deepEqual(zapret, { title: 'Zapret', overview: true, sections: 7, motionEnabled: false, systemMotion: false })
  const layout = await launch(`(async () => {
    ${ready}
    document.getElementById('enter-fullscreen').click()
    for (let i = 0; i < 80 && !document.getElementById('edit-fullscreen-layout'); i++) await new Promise(resolve => setTimeout(resolve, 50))
    const classic = () => ['.feature-cover', '.volume', '.volume input', '.speed-trigger'].map(selector =>
      document.querySelector('.full-player .full-stage ' + selector).getBoundingClientRect().toJSON())
    const before = classic()
    document.getElementById('edit-fullscreen-layout').click()
    for (let i = 0; i < 80 && !document.querySelector('.layout-canvas[data-editing]'); i++) await new Promise(resolve => setTimeout(resolve, 50))
    return {
      parts: document.querySelectorAll('.full-player [data-layout-part]').length,
      exit: !!document.querySelector('.full-player #exit-fullscreen'),
      importedLayouts: typeof window.lumen.importFullscreenLayout,
      classicMatches: JSON.stringify(before) === JSON.stringify(classic()),
      theme: document.documentElement.dataset.theme
    }
  })()`)
  assert.deepEqual(layout, { parts: 20, exit: true, importedLayouts: 'function', classicMatches: true, theme: 'light' })
  if (process.env.LUMEN_CLASSIC_REFERENCE_EXE) {
    const snapshot = `(async () => {
      ${ready}
      const current = () => document.querySelector('.full-player:not(.full-player-closing)')
      const settle = async () => {
        for (let i = 0; i < 80 && !current()?.querySelector('.full-stage .volume input'); i++) {
          await new Promise(resolve => setTimeout(resolve, 50))
        }
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      }
      const selectors = ['.full-header .brand-theme', '.full-header .brand-theme svg', '#exit-fullscreen', '.feature-cover',
        '.full-track-title', '.progress input', '.transport > button:nth-child(1)', '.transport > button:nth-child(2)',
        '.transport > button:nth-child(3)', '.transport > button:nth-child(4)', '.transport > button:nth-child(5)',
        '.volume-tools', '.volume', '.volume button', '.volume input', '.speed-trigger', '.full-queue-toggle']
      document.getElementById('enter-fullscreen').click()
      const snapshots = []
      for (const scale of [100, 125]) {
        await window.lumen.updateSettings({ scale })
        await settle()
        snapshots.push(selectors.map(selector => {
          const element = current().querySelector(selector)
          const rect = element.getBoundingClientRect()
          const style = getComputedStyle(element)
          return [rect.x, rect.y, rect.width, rect.height, style.borderRadius, style.fontSize, style.gap]
        }))
      }
      await window.lumen.updateSettings({ scale: 110 })
      return snapshots
    })()`
    const baseline = await launch(snapshot, 15000, resolve(process.env.LUMEN_CLASSIC_REFERENCE_EXE))
    const restored = await launch(snapshot, 15000)
    assert.deepEqual(restored, baseline)
    console.log('PASS · Classic geometry and styling match the packaged pre-editor reference at 100% and 125%')
  }
  console.log('PASS · Packaged Lumen.exe, Lumen Layout, Motion, statistics worker, imports, recommendations, preferences across restart and Zapret overview through preload IPC')
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
}
