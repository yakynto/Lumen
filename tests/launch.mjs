// Electron-only harness. This file is excluded from the packaged application.
import { app, BrowserWindow, dialog, nativeImage } from 'electron'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { clickCover } from './click-cover.mjs'
import { resizeWindow } from './resize-window.mjs'

app.setPath('userData', process.env.LUMEN_TEST_PROFILE)
const timeout = setTimeout(() => { console.error('Launch timed out'); app.exit(1) }, 25000)

async function makeTaggedWav(fixture, path) {
  const color = Buffer.from([122, 83, 131, 255])
  const image = nativeImage.createFromBitmap(Buffer.concat(Array(16).fill(color)), { width: 4, height: 4 }).toPNG()
  const picture = Buffer.concat([Buffer.from('\x00image/png\x00\x03\x00', 'latin1'), image])
  const frame = Buffer.from('APIC\0\0\0\0\0\0', 'latin1')
  frame.writeUInt32BE(picture.length, 4)
  const tag = Buffer.from('ID3\x03\0\0\0\0\0\0', 'latin1')
  const size = frame.length + picture.length
  tag[8] = size >> 7
  tag[9] = size & 0x7f
  const chunk = Buffer.from('id3 \0\0\0\0', 'latin1')
  chunk.writeUInt32LE(tag.length + size, 4)
  const wav = Buffer.concat([await readFile(fixture), chunk, tag, frame, picture, Buffer.alloc(size % 2)])
  wav.writeUInt32LE(wav.length - 8, 4)
  await writeFile(path, wav)
}

app.once('browser-window-created', (_event, win) => {
  win.webContents.setBackgroundThrottling(false)
  const errors = []
  win.webContents.on('preload-error', (_e, _path, error) => { console.error(error); app.exit(1) })
  win.webContents.on('console-message', details => {
    if (details.level === 'error') errors.push(details.message)
  })
  win.webContents.once('did-finish-load', async () => {
    try {
      const read = async script => {
        try { return await win.webContents.executeJavaScript(script, true) }
        catch (error) { throw new Error('Renderer script failed: ' + script + '\n' + errors.join('\n'), { cause: error }) }
      }
      win.webContents.session.enableNetworkEmulation({ offline: true })
      const click = selector => read('document.querySelector(' + JSON.stringify(selector) + ').click()')
      const drop = async files => {
        const { x, y } = await read(`(() => {
          const zone = document.querySelector('.drop-zone').getBoundingClientRect()
          return { x: zone.left + 20, y: zone.top + 20 }
        })()`)
        win.webContents.debugger.attach('1.3')
        try {
          for (const type of ['dragEnter', 'dragOver', 'drop']) {
            await win.webContents.debugger.sendCommand('Input.dispatchDragEvent', {
              type, x, y, data: { items: [], files, dragOperationsMask: 1 },
            })
          }
        } finally { win.webContents.debugger.detach() }
      }
      const wait = async script => {
        for (let i = 0; i < 80; i++) {
          if (await read('(async () => Boolean(await (' + script + ')))()')) return
          await delay(50)
        }
        assert.fail('Expected renderer condition: ' + script)
      }
      const fit = async () => assert.equal(await read(`(() => {
        const main = document.querySelector('.main-view');
        return document.documentElement.scrollWidth === innerWidth &&
          (!main || main.scrollWidth === main.clientWidth) &&
          [...document.querySelectorAll('.player-tools, .title-tools, .transport')].every(el => el.getBoundingClientRect().right <= innerWidth)
      })()`), true)
      const capture = async name => {
        if (!process.env.LUMEN_TEST_SCREENSHOT) return
        await read('document.fonts.ready.then(() => true)')
        await delay(name.startsWith('fullscreen') || name === 'local-1320' ? 680 : 225)
        const path = process.env.LUMEN_TEST_SCREENSHOT.replace(/\.png$/i, '') + '-' + name + '.png'
        await writeFile(path, (await win.webContents.capturePage()).toPNG())
      }

      await wait("document.querySelector('[data-import-files]:enabled')")
      assert.equal(await read("document.querySelector('h1')?.textContent"), 'Главная')
      assert.equal(await read("document.querySelector('#recommendations-heading').textContent"), 'Рекомендации')
      assert.equal(await read("document.querySelector('.recommendations-heading p').textContent"), 'Популярное в СНГ')
      assert.equal(await read("typeof require + '/' + typeof process"), 'undefined/undefined')
      assert.equal(await read("document.querySelector('.play-key').disabled"), true)
      await wait("navigator.windowControlsOverlay.visible")
      const status = await read('window.lumen.status()')
      assert.equal(status.trackCount, 0)
      assert.deepEqual(status.providers.map(p => p.id), ['local', 'soundcloud'])
      assert.equal(win.webContents.getURL(), 'lumen://app/index.html')
      assert.equal(BrowserWindow.getAllWindows().length, 1)
      await fit()
      await capture('home-1320')

      // Substitute only the OS picker. The app imports and persists actual local audio.
      const fixture = fileURLToPath(new URL('./fixtures/Tone.wav', import.meta.url))
      const folder = join(app.getPath('userData'), 'music')
      await mkdir(folder)
      const tagged = join(folder, 'Север.wav')
      await makeTaggedWav(fixture, tagged)
      dialog.showOpenDialog = async (_win, options) => ({ canceled: false,
        filePaths: options.properties.includes('openDirectory') ? [folder] : [fixture] })
      await click('[data-import-files]')
      await wait("document.querySelector('.track-card strong')?.textContent === 'Tone'")
      await click('.nav-item[aria-label="Локальная музыка"]')
      await wait("document.querySelector('.track-row')")
      await click('[data-import-folders]')
      await wait("document.querySelectorAll('.track-row').length === 2")
      assert.equal((await read('window.lumen.status()')).trackCount, 2)
      await click('.track-row .track-identity')
      await wait("document.querySelector('.track-panel .cover-image')?.naturalWidth > 0")
      await wait("document.querySelector('.track-panel .artwork-atmosphere')?.dataset.color === '#83537a'")
      assert.equal(await read("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase()"), '#06050a')
      assert.equal(await read("document.querySelector('.track-panel .track-text strong').textContent"), 'Север')
      await click('.track-panel button[aria-label="В любимые"]')
      await wait("document.querySelector('.track-panel button[aria-pressed=true]')")
      if (await read('innerWidth > 1090')) await capture('local-1320')

      await click('.nav-item[aria-label="Плейлисты"]')
      await read(`(() => {
        const input = document.querySelector('.playlist-form input')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input, 'Проверка')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      await wait("document.querySelector('.playlist-form button:enabled')")
      await click('.playlist-form button')
      await wait("document.querySelector('h1')?.textContent === 'Проверка'")

      await click('button[aria-label^="Открыть поиск"]')
      await wait("document.activeElement.id === 'global-search'")
      await read(`(() => {
        const source = document.querySelector('select[aria-label="Источник поиска"]')
        source.value = 'local'
        source.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      await read(`(() => {
        const input = document.getElementById('global-search')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input, 'север')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      await wait("document.querySelectorAll('.search-track-row:not(.search-track-skeleton)').length === 1")
      await capture('search-1320')
      await read("document.querySelector('.search-track-row').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))")
      await wait("document.querySelector('.menu-playlists button')")
      await wait("document.querySelector('.track-menu')?.contains(document.activeElement)")
      await read("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}))")
      assert.equal(await read("document.activeElement.textContent.trim()"), 'Убрать из медиатеки')
      assert.equal(await read(`(() => {
        const rect = document.querySelector('.track-menu').getBoundingClientRect()
        return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight
      })()`), true)
      await capture('menu-1320')
      await click('.menu-playlists button')
      assert.equal((await read('window.lumen.library()')).playlists[0].tracks.length, 1)
      const setSearch = term => read(`(() => {
        const input = document.getElementById('global-search')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input, ${JSON.stringify(term)})
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      await setSearch('устаревший запрос')
      await setSearch('СЕВЕР.wav')
      await wait("document.querySelector('.search-track-play')")
      await setSearch('')
      await wait("document.querySelector('.search-history')?.textContent.includes('СЕВЕР.wav')")
      assert.equal(await read("document.querySelector('.search-history').textContent.includes('устаревший')"), false)
      await click('.search-history .text-button')
      await wait("!document.querySelector('.search-history')")

      const firstPlaylist = (await read('window.lumen.library()')).playlists[0]
      const tone = (await read('window.lumen.library()')).tracks.find(track => track.title === 'Tone')
      await read(`window.lumen.updateLibrary(${JSON.stringify({ kind: 'playlistTrack', id: firstPlaylist.id, track: tone, value: true })})`)
      await read("window.dispatchEvent(new Event('focus'))")
      await click('.nav-item[aria-label="Плейлисты"]')
      await click('.playlist-card')
      await wait("document.querySelectorAll('.playlist-grip').length === 2")
      await read(`(() => {
        const rows = document.querySelectorAll('.track-row')
        const transfer = new DataTransfer()
        rows[1].querySelector('.playlist-grip').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }))
        rows[0].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
      })()`)
      await wait("document.querySelector('.track-identity strong')?.textContent === 'Tone'")
      await click('[aria-label="Редактировать плейлист"]')
      await read(`(() => {
        for (const [type, value] of [[HTMLInputElement, 'Дорога'], [HTMLTextAreaElement, 'Описание подборки']]) {
          const input = document.querySelector('.playlist-editor ' + (type === HTMLInputElement ? 'input' : 'textarea'))
          Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(input, value)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        }
      })()`)
      await click('.playlist-editor [type="submit"]')
      await wait("document.querySelector('h1')?.textContent === 'Дорога' && document.querySelector('.playlist-description')")
      const customCover = join(folder, 'cover.png')
      await writeFile(customCover, nativeImage.createFromBitmap(Buffer.alloc(16, 190), { width: 2, height: 2 }).toPNG())
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [customCover] })
      await click('[aria-label="Редактировать плейлист"]')
      await read("Array.from(document.querySelectorAll('.playlist-editor button')).find(b => b.textContent.includes('Выбрать обложку')).click()")
      await wait("document.querySelector('.playlist-detail-cover img')?.naturalWidth === 2")
      assert.equal((await read('window.lumen.library()')).playlists[0].customCover, true)
      await capture('playlist-1320')
      await click('.nav-item[aria-label="Любимые треки"]')
      await wait('document.querySelector(\'input[aria-label="Поиск в любимых"]\') && document.querySelector(".track-identity strong")?.textContent === "Север"')
      await capture('favorites-1320')

      // CDP supplies the same trusted DragEvent and OS file handles used by native drop.
      await click('.nav-item[aria-label="Локальная музыка"]')
      await wait("document.querySelector('[data-audio-drop]')")
      const dropFile = join(folder, 'Drop.wav')
      const dropAudio = await readFile(fixture)
      dropAudio.writeInt16LE(1234, 50)
      await writeFile(dropFile, dropAudio)
      await drop([dropFile])
      await wait("document.querySelectorAll('.track-row').length === 3")
      const folders = (await read('window.lumen.library()')).folders
      assert.ok(folders.length >= 1)
      assert.equal(Object.hasOwn(folders[0], 'path'), false)
      await click('.import-folders summary')
      await wait("document.querySelector('.import-folders > button:enabled')")
      await click('.import-folders > button')
      await wait("document.querySelector('.app-notice')?.textContent.includes('Дубликаты:')")
      await read(`(() => {
        const filter = document.querySelector('select[aria-label="Фильтр"]')
        filter.value = 'favorites'
        filter.dispatchEvent(new Event('change', { bubbles: true }))
        const group = document.querySelector('select[aria-label="Группировка"]')
        group.value = 'artist'
        group.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      await wait("document.querySelectorAll('.track-row').length === 1 && document.querySelector('.group-title')")
      await read(`(() => {
        for (const [label, value] of [['Фильтр', 'all'], ['Группировка', 'none']]) {
          const select = document.querySelector('select[aria-label="' + label + '"]')
          select.value = value
          select.dispatchEvent(new Event('change', { bubbles: true }))
        }
      })()`)
      await wait("document.querySelectorAll('.track-row').length === 3")
      await click("button[aria-label='Закрыть уведомление']")

      await resizeWindow(win, 980, 640)
      await fit()
      await capture('local-980')
      await click('.collapse-button')
      await wait("document.querySelector('.shell.collapsed')")
      assert.equal((await read('window.lumen.settings()')).collapsed, true)
      await resizeWindow(win, 680, 540)
      await fit()
      await capture('local-680')
      await click('.collapse-button')
      await wait("!document.querySelector('.shell.collapsed')")
      await fit()
      await capture('local-expanded-680')
      await click("button[aria-label='Очередь']")
      await wait("document.querySelector('.drawer-shade')")
      assert.equal(await read("document.querySelector('.track-panel').getBoundingClientRect().width"), 280)
      assert.equal(await read("document.querySelector('.track-panel-queue h2').textContent"), 'Очередь')
      await fit()
      await capture('queue-680')
      await click("button[aria-label='Закрыть правую панель']")
      await wait("!document.querySelector('.track-panel')")
      await click("button[aria-label='Полноэкранный плеер']")
      await wait("document.querySelector('.full-player')")
      assert.equal(win.isFullScreen(), true)
      await wait("document.querySelector('.full-player .cover-front')?.dataset.ready === 'true'")
      await wait("document.querySelector('.full-player .artwork-atmosphere')?.dataset.color === '#83537a'")
      await capture('fullscreen')
      await click('.full-queue-toggle')
      await wait("document.querySelector('#full-queue:not([hidden]) .queue')")
      await capture('fullscreen-queue')
      win.webContents.debugger.attach('1.3')
      try {
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        })
        assert.equal(await read("getComputedStyle(document.querySelector('.full-player')).animationName"), 'none')
        assert.equal(await read("getComputedStyle(document.querySelector('.full-player .artwork-light-in')).animationName"), 'none')
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] })
      } finally { win.webContents.debugger.detach() }
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
      await wait("!document.querySelector('.full-player')")
      assert.equal(win.isFullScreen(), false)
      await click('.nav-item[aria-label="Локальная музыка"]')
      await resizeWindow(win, 1320, 820)

      const codecDir = join(folder, 'codec-tests')
      await mkdir(codecDir)
      const formats = ['mp3', 'flac', 'wav', 'ogg', 'opus', 'm4a', 'aac', 'webm']
      for (const ext of formats) {
        const encoded = await readFile(new URL('./fixtures/codecs/tone.' + ext, import.meta.url))
        await writeFile(join(codecDir, 'Codec ' + ext + '.' + ext), encoded)
      }
      await writeFile(join(codecDir, 'Broken.mp3'), 'invalid audio')
      await wait("document.querySelector('.drop-zone') && innerWidth === 1320")
      await drop([codecDir])
      await wait("document.querySelectorAll('.track-row').length === 11")
      const acousticSeed = (await read('window.lumen.library()')).tracks.find(track => track.title === 'Codec wav')
      const seed = JSON.stringify({ providerId: acousticSeed.providerId, trackId: acousticSeed.trackId })
      await read(`window.lumen.updateLibrary({ kind: 'favorite', track: ${seed}, value: true })`)
      await read("window.dispatchEvent(new Event('focus'))")
      const analysis = new DatabaseSync(join(app.getPath('userData'), 'library.sqlite'), { readOnly: true })
      try {
        const analyzed = analysis.prepare(`SELECT 1 FROM audio_features
          WHERE provider_id='local' AND track_id=? AND json_type(value, '$.chroma')='array'`)
        for (let i = 0; i < 60 && !analyzed.get(acousticSeed.trackId); i++) await delay(50)
        assert.ok(analyzed.get(acousticSeed.trackId), 'Web Audio should persist acoustic features for the liked track before a refresh')
      } finally { analysis.close() }
      await read(`window.lumen.updateLibrary({ kind: 'favorite', track: ${seed}, value: false })`)
      await read("window.dispatchEvent(new Event('focus'))")
      const decoded = []
      for (const ext of formats) {
        await click('button[aria-label="Воспроизвести · Codec ' + ext + '"]')
        await wait("document.querySelector('#lumen-local-audio')?.currentTime > .08 || document.querySelector('.player-identity small').title")
        assert.equal(await read("document.querySelector('.player-identity small').title"), '', 'Electron must decode ' + ext)
        assert.equal(await read("document.querySelector('#lumen-local-audio').paused"), false)
        decoded.push(ext)
      }
      console.log('Decoded audio in Electron:', decoded.join(', '))
      const audioUrl = await read("document.querySelector('#lumen-local-audio').currentSrc")
      assert.match(audioUrl, /^lumen:\/\/app\/audio\/[a-f0-9]{64}$/)
      await click('.play-key')
      await wait("document.querySelector('#lumen-local-audio').paused")
      await read(`(() => {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
        const progress = document.querySelector('input[aria-label="Позиция воспроизведения"]')
        set.call(progress, 1800)
        progress.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      await wait("document.querySelector('#lumen-local-audio').currentTime > 1.65")
      await click('button[aria-label="Выключить звук"]')
      assert.equal(await read("document.querySelector('#lumen-local-audio').muted"), true)
      await read(`(() => {
        const volume = document.querySelector('input[aria-label="Громкость"]')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(volume, 32)
        volume.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      assert.equal(await read("document.querySelector('#lumen-local-audio').volume"), .32)
      await read(`(() => {
        const audio = document.querySelector('#lumen-local-audio')
        audio.addEventListener('ended', () => { window.smokeEnded = true }, { once: true })
        audio.currentTime = audio.duration - .10
      })()`)
      await click('.play-key')
      await wait('window.smokeEnded')
      await read("window.smokeAudio = document.querySelector('#lumen-local-audio'); true")
      await click('.nav-item[aria-label="История"]')
      assert.equal(await read("document.querySelector('#lumen-local-audio') === window.smokeAudio"), true)
      assert.ok(!(await read('window.lumen.library()')).history.some(entry => entry.track.trackId === tone.trackId))
      await click('.nav-item[aria-label="Локальная музыка"]')
      await wait('document.querySelector(\'.track-identity[title="Codec wav"]\')')
      await read('document.querySelector(\'.track-identity[title="Codec wav"]\').dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))')
      await wait("document.querySelector('.player-identity strong')?.textContent === 'Codec wav' && document.querySelector('#lumen-local-audio')?.currentTime > 1.8")
      await click('.play-key')
      await click('.nav-item[aria-label="История"]')
      await wait("document.querySelector('.history-row')?.textContent.includes('Прослушиваний: 1')")
      assert.ok(await read("document.querySelector('.history-row time').dateTime"))
      await capture('history-1320')
      await click('.nav-item[aria-label="Главная"]')
      await wait("document.querySelector('.home-split .track-card[title=\"Codec wav\"]')")
      await read("document.querySelector('.home-split .track-card[title=\"Codec wav\"]').scrollIntoView({ block: 'nearest' })")
      await clickCover(win.webContents, '.home-split .track-card[title="Codec wav"] .cover')
      await wait("navigator.mediaSession.playbackState === 'playing'")
      await clickCover(win.webContents, '.home-split .track-card[title="Codec wav"] .cover')
      await wait("navigator.mediaSession.playbackState === 'paused'")
      await click('.nav-item[aria-label="История"]')
      await wait("document.querySelector('[aria-label=\"Убрать запись · Codec wav\"]')")
      await click('[aria-label="Убрать запись · Codec wav"]')
      await wait("!document.querySelector('[aria-label=\"Убрать запись · Codec wav\"]')")

      await click('.nav-item[aria-label="Локальная музыка"]')
      const missing = join(codecDir, 'Codec flac.flac')
      const moved = join(folder, 'Relocated.flac')
      await rename(missing, moved)
      await read("void window.dispatchEvent(new Event('focus'))")
      await wait("Array.from(document.querySelectorAll('.track-row')).some(row => row.innerText.includes('Codec flac') && row.innerText.includes('Файл недоступен'))")
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [moved] })
      const flac = (await read('window.lumen.library()')).tracks.find(track => track.title === 'Codec flac')
      assert.equal(await read(`window.lumen.relocate(${JSON.stringify(flac)})`), 'updated')
      const movedTrack = (await read('window.lumen.library()')).tracks.find(track => track.trackId === flac.trackId)
      assert.equal(movedTrack.missing, false)
      await read(`window.lumen.updateLibrary({ kind: 'removeLocal', track: ${JSON.stringify(flac)} })`)
      assert.ok((await stat(moved)).isFile())
      const unsupported = join(codecDir, 'Unsupported codec.wav')
      const headerOnly = await readFile(new URL('./fixtures/codecs/tone.wav', import.meta.url))
      headerOnly.writeUInt16LE(0x7612, 20)
      await writeFile(unsupported, headerOnly)
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [unsupported] })
      await click('[data-import-files]')
      await wait("document.querySelector('button[aria-label=\"Воспроизвести · Unsupported codec\"]')")
      await click('button[aria-label="Воспроизвести · Unsupported codec"]')
      await wait("document.querySelector('.player-identity small').title.includes('декодировать')")

      if (!await read("!!document.querySelector('.track-panel')")) await click('[aria-label="Открыть правую панель"]')
      await click('.queue-heading button')
      for (const [title, action] of [['Codec wav', 'Добавить в очередь'], ['Codec mp3', 'Играть следующим']]) {
        await click('button[aria-label="Действия · ' + title + '"]')
        await read('Array.from(document.querySelectorAll(".track-menu button")).find(button => button.textContent === ' + JSON.stringify(action) + ').click()')
      }
      await wait("document.querySelectorAll('.queue-row').length === 2")
      await read(`(() => {
        const [target, source] = document.querySelectorAll('.queue-row')
        const dataTransfer = new DataTransfer()
        source.querySelector('[draggable]').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }))
        target.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }))
      })()`)
      await wait("document.querySelector('.queue-row button').title === 'Codec wav'")
      await click('.queue-row button')
      await wait("document.querySelector('audio')?.currentTime > .12")
      assert.equal(await read('navigator.mediaSession.metadata.title'), 'Codec wav')
      await click('.play-key')
      await wait("navigator.mediaSession.playbackState === 'paused'")
      await click('button[aria-label="Перемешивание"]')
      await click('button[aria-label="Повтор · выключен"]')
      await click('.nav-item[aria-label="Поиск"]')
      await wait("document.querySelector('#global-search')")
      await read("document.querySelector('#global-search').dispatchEvent(new KeyboardEvent('keydown',{code:'KeyM',bubbles:true}))")
      assert.equal(await read("document.querySelector('audio').muted"), true)
      await read("document.body.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyM',bubbles:true}))")
      await wait("!document.querySelector('audio').muted")
      await read("document.querySelector('audio').currentTime = 1.5")
      await wait("Number(document.querySelector('input[aria-label=\"Позиция воспроизведения\"]').value) >= 1450")
      await new Promise(resolve => {
        win.webContents.once('did-finish-load', resolve)
        win.webContents.reload()
      })
      await wait("document.querySelector('.player-identity strong')?.textContent === 'Codec wav'")
      assert.equal(await read("document.querySelectorAll('audio').length"), 0)
      assert.equal(await read("document.querySelector('input[aria-label=\"Громкость\"]').value"), '32')
      assert.equal(await read("document.querySelector('button[aria-label=\"Перемешивание\"]').getAttribute('aria-pressed')"), 'true')
      assert.equal(await read("!!document.querySelector('button[aria-label=\"Повтор · один трек\"]')"), true)
      assert.deepEqual(await read("Array.from(document.querySelectorAll('.queue-row button[title].truncate'), button => button.title)"), ['Codec wav', 'Codec mp3'])
      assert.ok(await read("Number(document.querySelector('input[aria-label=\"Позиция воспроизведения\"]').value) >= 1450"))
      await read("document.addEventListener('playing', event => { window.smokeResumeAt = event.target.currentTime }, { once: true, capture: true })")
      await click('.play-key')
      await wait("window.smokeResumeAt !== undefined")
      assert.ok(await read("window.smokeResumeAt >= 1.45"))
      await click('button[aria-label="Убрать из очереди · Codec mp3"]')
      await wait("document.querySelectorAll('.queue-row').length === 1")

      assert.equal((await read('window.lumen.settings()')).autoplay, false)
      await click('.nav-item[aria-label="Настройки"]')
      await wait("document.querySelector('#settings-general select')")
      await capture('settings-1320')
      await read(`(() => {
        const select = document.querySelector('#settings-general select')
        select.value = 'en'
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      await wait("document.documentElement.lang === 'en' && document.querySelector('.nav-item[aria-label=Home]') && document.querySelector('h1').textContent === 'Settings'")
      await click('[aria-label="Compact mode"]')
      await wait("document.documentElement.dataset.compact === 'true'")
      await read(`(() => {
        const accent = document.querySelector('#settings-appearance input[type=color]')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(accent, '#cc44aa')
        accent.dispatchEvent(new Event('input', { bubbles: true }))
        accent.dispatchEvent(new Event('change', { bubbles: true }))
        const scale = document.querySelector('#settings-appearance select')
        scale.value = '90'
        scale.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      await wait("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#cc44aa'")
      assert.ok(Math.abs(win.webContents.getZoomFactor() - .9) < .001)
      await click('#settings-shortcuts .settings-row button')
      await read("document.querySelector('#settings-shortcuts .settings-row button').dispatchEvent(new KeyboardEvent('keydown', { code: 'F2', bubbles: true, cancelable: true }))")
      await wait("(async () => (await window.lumen.settings()).shortcuts.search === 'F2')()")
      await read("document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'F2', bubbles: true, cancelable: true }))")
      await wait("document.activeElement.id === 'global-search'")
      await click('.nav-item[aria-label=Settings]')
      await click('[aria-label="Enable SoundCloud"]')
      await wait("!document.querySelector('[aria-label=\"Enable SoundCloud\"]').checked")
      assert.equal((await read('window.lumen.status()')).providerStatus.find(provider => provider.id === 'soundcloud').enabled, false)
      assert.deepEqual(await read("window.lumen.search({ id: 9001, query: 'phonk', targets: [{providerId: 'soundcloud', cursor: null}] })"),
        { tracks: [], next: [], failed: [] })
      assert.equal(await read("window.lumen.updateSettings({ token: 'not-allowed' }).then(() => false, () => true)"), true)
      await click('[aria-label="Minimize to the system tray"]')
      await wait("(async () => (await window.lumen.settings()).minimizeToTray)()")
      win.minimize()
      for (let i = 0; i < 30 && win.isVisible(); i++) await delay(50)
      assert.equal(win.isVisible(), false)
      win.restore()
      win.show()
      win.focus()

      const backup = join(folder, 'settings.json')
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: backup })
      await read("window.lumen.transfer('settings', 'export')")
      const exported = JSON.parse(await readFile(backup, 'utf8'))
      assert.equal(exported.settings.language, 'en')
      assert.equal(exported.settings.compact, true)
      assert.equal(exported.settings.scale, 90)
      assert.equal(JSON.stringify(exported).includes('token'), false)
      await read("window.lumen.updateSettings({ language: 'ru' })")
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [backup] })
      assert.equal((await read("window.lumen.transfer('settings', 'import')")).settings.language, 'en')

      const lists = join(folder, 'playlists.json')
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: lists })
      await read("window.lumen.transfer('playlists', 'export')")
      const exportedLists = JSON.parse(await readFile(lists, 'utf8'))
      assert.equal(exportedLists.playlists[0].name, 'Дорога')
      assert.ok(exportedLists.playlists[0].cover)
      assert.equal(JSON.stringify(exportedLists).includes(folder), false)
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [lists] })
      assert.equal((await read("window.lumen.transfer('playlists', 'import')")).missing, 0)
      assert.equal((await read('window.lumen.library()')).playlists.length, 2)

      const detected = join(folder, 'Auto detected.wav')
      const wave = await readFile(fixture)
      wave.writeInt16LE(-2222, 50)
      await writeFile(detected, wave)
      await click('[aria-label="Automatically discover new files"]')
      await wait("(async () => (await window.lumen.library()).tracks.some(track => track.title === 'Auto detected'))()")
      const paused = await read("navigator.mediaSession.playbackState === 'paused'")
      if (!paused) await click('.play-key')
      await read("window.lumen.updateSettings({ autoScan: false, autoplay: true, restoreQueue: false, close: 'tray' })")
      await new Promise(resolve => {
        win.webContents.once('did-finish-load', resolve)
        win.webContents.reload()
      })
      await wait("document.documentElement.lang === 'en' && navigator.mediaSession.playbackState === 'playing' && !!document.querySelector('audio')")
      assert.ok(Math.abs(win.webContents.getZoomFactor() - .9) < .001)
      win.close()
      for (let i = 0; i < 30 && !win.isDestroyed() && win.isVisible(); i++) await delay(50)
      assert.equal(win.isDestroyed(), false)
      assert.equal(win.isVisible(), false)
      win.show()
      await click('.nav-item[aria-label=Settings]')
      await wait("document.querySelector('#settings-data')")
      await read(`(() => {
        window.confirm = () => true
        Array.from(document.querySelectorAll('#settings-data button')).find(button => button.textContent === 'Reset settings').click()
      })()`)
      await wait("document.documentElement.lang === 'ru' && document.documentElement.dataset.compact === 'false'")
      assert.equal((await read('window.lumen.settings()')).autoplay, false)
      assert.equal((await read('window.lumen.library()')).playlists.length, 2)
      await click('.nav-item[aria-label="Главная"]')
      await wait("!!document.querySelector('.track-card[title=\"Auto detected\"] .cover')")
      await read("document.addEventListener('playing', event => { if (event.target instanceof HTMLAudioElement && navigator.mediaSession.metadata?.title === 'Auto detected') window.homeStarted = true }, true)")
      await clickCover(win.webContents, '.track-card[title="Auto detected"] .cover')
      await wait("window.homeStarted")
      assert.deepEqual(errors, [])
      console.log('PASS · Electron UI, local codecs, library, mixed settings, localization, backups, tray, discovery and startup restore')
      clearTimeout(timeout)
      app.quit()
    } catch (error) {
      console.error(error)
      app.exit(1)
    }
  })
})
await import('../dist/main/index.mjs')
