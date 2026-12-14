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
import { checkMovingProgress } from './progress-electron.mjs'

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
        if (process.env.LUMEN_TEST_SCREENSHOT_STAGE && process.env.LUMEN_TEST_SCREENSHOT_STAGE !== name) return
        await read('document.fonts.ready.then(() => true)')
        await delay(name.startsWith('fullscreen') || name === 'local-1320' ? 680 : 225)
        const path = process.env.LUMEN_TEST_SCREENSHOT.replace(/\.png$/i, '') + '-' + name + '.png'
        await writeFile(path, (await win.webContents.capturePage()).toPNG())
      }
      const checkCoverActions = async selector => {
        const card = 'document.querySelector(' + JSON.stringify(selector) + ')'
        const menu = card + ".querySelector('.track-menu-anchor > button')"
        const geometry = () => read(`(() => {
          const cover = ${card}.querySelector('.cover').getBoundingClientRect()
          const heart = ${card}.querySelector('.search-track-like')
          const h = heart.getBoundingClientRect()
          const m = ${menu}.getBoundingClientRect()
          return [h.left - cover.left, h.top - cover.top, cover.right - h.right, h.left - m.right,
            h.top - m.top, Number(getComputedStyle(heart).opacity)]
        })()`)
        await read(card + ".scrollIntoView({ block: 'center' })")
        win.webContents.debugger.attach('1.3')
        try {
          const move = (x, y) => win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
          await move(3, 10)
          await read('document.activeElement?.blur()')
          await wait(`Number(getComputedStyle(${menu}).opacity) === 0`)
          const before = await geometry()
          assert.ok(Math.abs(before[1] - 5) <= 1 && Math.abs(before[2] - 5) <= 1, JSON.stringify(before))
          assert.ok(Math.abs(before[3] - 4) <= 1 && Math.abs(before[4]) <= 1 && before[5] === 1, JSON.stringify(before))
          const hover = await read(`(() => {
            const {left, top, width} = ${card}.querySelector('.cover').getBoundingClientRect()
            return [left + width / 2, top + 8]
          })()`)
          await move(...hover)
          await wait(`Number(getComputedStyle(${menu}).opacity) === 1`)
          assert.equal(await read(`getComputedStyle(${menu}).transitionProperty`), 'opacity')
          assert.deepEqual(await geometry(), before)
          await move(3, 10)
          await wait(`Number(getComputedStyle(${menu}).opacity) === 0`)
          await read(menu + '.focus({preventScroll: true})')
          await wait(`Number(getComputedStyle(${menu}).opacity) === 1`)
          assert.deepEqual(await geometry(), before)
          await read(menu + '.blur()')
        } finally { win.webContents.debugger.detach() }
      }

      if (process.env.LUMEN_TEST_FAVORITES_VIEW === 'restart') {
        await wait("document.querySelector('.nav-item[aria-label=\"Любимые треки\"]')")
        await click('.nav-item[aria-label="Любимые треки"]')
        await wait("document.querySelectorAll('.favorites-grid .search-track-row').length === 2")
        assert.equal(await read("document.querySelector('.favorite-view-switch [aria-pressed=true]').textContent"), 'Сетка')
        assert.equal(await read("document.querySelector('select[aria-label=\"Сортировка любимых\"]').value"), 'oldest')
        assert.deepEqual(await read("Array.from(document.querySelectorAll('.favorites-grid .search-track-copy strong'), title => title.textContent)"), ['Tone', 'Север'])
        const restoredLikes = (await read('window.lumen.library()')).tracks.filter(track => track.favorite)
        const older = restoredLikes.find(track => track.title === 'Tone')
        const newer = restoredLikes.find(track => track.title === 'Север')
        assert.ok(older.likedAt > 0 && newer.likedAt > older.likedAt)
        console.log('PASS · Favorites grid and oldest-likes sort restored after a full restart')
        clearTimeout(timeout)
        app.quit()
        return
      }
      if (process.env.LUMEN_TEST_LOCAL_RESTART === '1') {
        await wait("navigator.mediaSession.metadata?.title === 'Codec wav'")
        assert.equal(await read('navigator.mediaSession.playbackState'), 'paused')
        assert.equal(await read("!!document.querySelector('audio, #soundcloud-playback-widget')"), false)
        const restoredPosition = await read("Number(document.querySelector('.player-bar .progress input').value)")
        assert.ok(restoredPosition >= 300)
        assert.equal(await read("document.querySelector('.player-bar .volume input').value"), '32')
        await click('.player-bar .play-key')
        await wait("navigator.mediaSession.playbackState === 'playing' && document.querySelector('audio')?.currentTime > " + restoredPosition / 1000)
        console.log('PASS · Local track restored silently after a full restart')
        await click('.nav-item[aria-label="Настройки"]')
        await click('[data-category="local"]')
        await click('.settings-local-tracks summary')
        const allLocal = () => read("(async () => (await window.lumen.library()).tracks.filter(track => track.providerId === 'local').length)()")
        const removeAll = () => read("Array.from(document.querySelectorAll('.settings-local-tracks button')).find(button => button.textContent === 'Удалить все локальные треки').click()")
        const count = await allLocal()
        assert.ok(count > 1)
        await read("window.confirm = () => false; true")
        await removeAll()
        assert.equal(await allLocal(), count)
        await read("window.confirm = () => true; true")
        await removeAll()
        await wait("(async () => !(await window.lumen.library()).tracks.some(track => track.providerId === 'local'))()")
        await wait("document.querySelector('.settings-local-tracks > button').disabled")
        assert.ok((await stat(join(app.getPath('userData'), 'music', 'codec-tests', 'Codec wav.wav'))).isFile())
        console.log('PASS · Clearing local music from settings preserves the original files')
        clearTimeout(timeout)
        app.quit()
        return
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
      await click('.nav-item[aria-label="Настройки"]')
      await click('[data-category=motion]')
      await click('#motion-follow-system')
      await wait("(async () => (await window.lumen.settings()).motion.followSystem)()")
      await click('.nav-item[aria-label="Главная"]')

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
      await click('[aria-label="Свернуть правую панель"]')
      await wait("document.querySelector('.workspace').dataset.trackPanel === 'false' && document.querySelector('.track-panel-slot').inert")
      await wait("document.querySelector('.track-panel-slot').clientWidth === 0")
      await click('[aria-label="Открыть правую панель"]')
      await wait("document.querySelector('.workspace[data-track-panel=true]') && document.querySelector('.track-panel-slot').clientWidth > 200")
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
      await wait("document.querySelector('.playlist-grid .playlist-card[aria-current=true] .vinyl-disc') && document.querySelector('#selected-playlist')")
      assert.equal(await read("document.querySelector('.playlist-form input').value"), '')
      const playlistFixtures = await read(`(async () => {
        const ids = []
        for (let i = 1; i <= 18; i++) {
          const result = await window.lumen.updateLibrary({ kind: 'createPlaylist', name: 'Подборка ' + i })
          ids.push(result.playlistId)
        }
        window.dispatchEvent(new Event('focus'))
        return ids
      })()`)
      await wait("document.querySelectorAll('.playlist-grid .playlist-card').length === 19")
      const playlistGrid = () => read(`(() => {
        const grid = document.querySelector('.playlist-grid')
        const main = grid.closest('main')
        const covers = Array.from(grid.querySelectorAll('.cover'), cover => cover.getBoundingClientRect())
        const disc = grid.querySelector('.vinyl-disc').getBoundingClientRect()
        const top = covers[0].top
        return {
          columns: covers.filter(cover => Math.abs(cover.top - top) < 1).length,
          wraps: covers.at(-1).top > top,
          squares: covers.every(cover => Math.abs(cover.width - cover.height) < 1 && Math.abs(cover.width - covers[0].width) < 1),
          coverWidth: covers[0].width,
          discWidth: disc.width,
          horizontalOverflow: grid.scrollWidth > grid.clientWidth || main.scrollWidth > main.clientWidth,
          verticalOverflow: main.scrollHeight > main.clientHeight,
        }
      })()`)
      const wideGrid = await playlistGrid()
      assert.equal(wideGrid.wraps, true)
      assert.equal(wideGrid.squares, true)
      assert.equal(wideGrid.horizontalOverflow, false)
      assert.equal(Math.round(wideGrid.coverWidth), 204)
      assert.equal(Math.round(wideGrid.discWidth), 190)
      win.webContents.debugger.attach('1.3')
      try {
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        })
        await wait("document.documentElement.hasAttribute('data-motion-reduced')")
        const point = await read(`(() => {
          const cover = document.querySelector('.playlist-grid .cover')
          cover.scrollIntoView({ block: 'center' })
          const { left, top, width, height } = cover.getBoundingClientRect()
          return { x: left + width / 2, y: top + height / 2 }
        })()`)
        await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { ...point, type: 'mouseMoved' })
        const disc = "getComputedStyle(document.querySelector('.playlist-grid .vinyl-disc'))"
        assert.equal(await read(disc + '.translate'), 'none')
        await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { x: 2, y: 48, type: 'mouseMoved' })
        await wait(disc + ".transform === 'none'")
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] })
      } finally { win.webContents.debugger.detach() }
      const [playlistWidth, playlistHeight] = await read('[innerWidth, innerHeight]')
      await resizeWindow(win, 680, 540)
      const narrowGrid = await playlistGrid()
      assert.ok(narrowGrid.columns < wideGrid.columns)
      assert.equal(narrowGrid.squares, true)
      assert.equal(narrowGrid.coverWidth, wideGrid.coverWidth)
      assert.equal(narrowGrid.discWidth, wideGrid.discWidth)
      assert.equal(narrowGrid.horizontalOverflow, false)
      assert.equal(narrowGrid.verticalOverflow, true)
      await click('.playlist-grid .playlist-card[title="Подборка 1"]')
      await wait(`(() => {
        const heading = document.querySelector('#selected-playlist-title')
        return heading?.textContent === 'Подборка 1' &&
          heading.getBoundingClientRect().bottom <= heading.closest('main').getBoundingClientRect().bottom
      })()`)
      await read("document.querySelector('.playlist-grid .playlist-card[title=\"Подборка 1\"]').scrollIntoView({ block: 'center' })")
      await read("document.querySelector('.playlist-grid .playlist-card[title=\"Подборка 1\"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))")
      await wait("document.querySelector('.playlist-menu-popover:popover-open')?.textContent.includes('Добавить все треки в любимые')")
      await read("document.querySelector('.playlist-menu-popover:popover-open')?.hidePopover()")
      await click('.nav-item[aria-label="Локальная музыка"]')
      await wait("document.querySelector('.track-menu-anchor > button')")
      await click('.track-menu-anchor > button')
      await click('.track-menu-add-playlist')
      await wait("document.querySelector('.add-to-playlists-dialog:modal') && document.querySelectorAll('.playlist-destination').length === 19")
      const zoom = win.webContents.getZoomFactor()
      win.webContents.setZoomFactor(1.25)
      try {
        await wait(`(() => {
          const modal = document.querySelector('.add-to-playlists-dialog:modal')
          const list = modal.querySelector('.playlist-destinations')
          const bounds = modal.getBoundingClientRect()
          const search = modal.querySelector('.search-box').getBoundingClientRect()
          return innerWidth < 600 && bounds.left > 0 && bounds.right < innerWidth && bounds.bottom < innerHeight &&
            search.height < 55 && list.clientHeight >= 130 && list.scrollHeight > list.clientHeight && list.scrollWidth === list.clientWidth
        })()`)
        await read("document.querySelector('.playlist-destinations').scrollTop = 500")
        await wait("document.querySelector('.playlist-destinations').scrollTop > 0")
        await capture('playlist-picker-narrow')
        await read(`(() => {
          const modal = document.querySelector('.add-to-playlists-dialog')
          const position = { bubbles: true, clientX: 1, clientY: 1 }
          modal.dispatchEvent(new PointerEvent('pointerdown', position))
          modal.dispatchEvent(new MouseEvent('click', position))
        })()`)
        await wait("!document.querySelector('.add-to-playlists-dialog')")
      } finally { win.webContents.setZoomFactor(zoom) }
      await click('.nav-item[aria-label="Плейлисты"]')
      await read(`(async () => {
        for (const id of ${JSON.stringify(playlistFixtures)}) await window.lumen.updateLibrary({ kind: 'deletePlaylist', id })
        window.dispatchEvent(new Event('focus'))
      })()`)
      await resizeWindow(win, playlistWidth, playlistHeight)
      await wait("document.querySelectorAll('.playlist-grid .playlist-card').length === 1")
      console.log('PASS · Playlist grid wraps, resizes, scrolls vertically and opens details and context menu')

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
      await wait("document.querySelector('.track-menu-add-playlist')")
      await wait("document.querySelector('.track-menu')?.contains(document.activeElement)")
      await read("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}))")
      assert.equal(await read("document.activeElement.textContent.trim()"), 'Убрать из медиатеки')
      assert.equal(await read(`(() => {
        const rect = document.querySelector('.track-menu').getBoundingClientRect()
        return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight
      })()`), true)
      await capture('menu-1320')
      await click('.track-menu-add-playlist')
      await wait("document.querySelector('.add-to-playlists-dialog:modal .playlist-destination-add')")
      await click('.playlist-destination-add')
      await wait("document.querySelector('.add-to-playlists-dialog:modal .playlist-destination-add:disabled')?.textContent === 'Добавлено'")
      assert.equal((await read('window.lumen.library()')).playlists[0].tracks.length, 1)
      assert.equal(await read("document.querySelector('.playlist-destination-copy span').textContent"), '1 трек')
      await read("document.querySelector('.add-to-playlists-dialog').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))")
      await wait("!document.querySelector('.add-to-playlists-dialog')")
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
      assert.equal(await read("document.querySelector('.playlist-grid .playlist-card[aria-current=true]').title"), 'Дорога')
      await click('.nav-item[aria-label="Главная"]')
      await wait("document.querySelector('.home-playlists .home-playlist-play:enabled')")
      await click('.home-playlists .playlist-card[title="Дорога"]')
      await wait("document.querySelector('#selected-playlist-title')?.textContent === 'Дорога'")
      await fit()
      await capture('playlist-1320')
      await click('.nav-item[aria-label="Любимые треки"]')
      await wait('document.querySelector(\'input[aria-label="Поиск в любимых"]\') && document.querySelector(".track-identity strong")?.textContent === "Север"')
      assert.equal(await read("document.querySelector('.favorite-view-switch [aria-pressed=true]').textContent"), 'Список')
      await capture('favorites-1320')

      const mutate = action => read('window.lumen.updateLibrary(' + JSON.stringify(action) + ')')
      await mutate({ kind: 'favorite', track: tone, value: true })
      await mutate({ kind: 'playlistTrack', id: firstPlaylist.id, track: tone, value: false })
      await read("window.dispatchEvent(new Event('focus'))")
      await wait("document.querySelectorAll('.track-row').length === 2")
      assert.equal(await read("document.querySelector('.track-identity strong').textContent"), 'Tone')
      const favoriteButton = (label, scope = '.main-view') => read(`
        [...document.querySelectorAll(${JSON.stringify(scope + ' button')})]
          .find(button => button.textContent.trim() === ${JSON.stringify(label)}).click()
      `)
      const key = (name, options = {}) => read(`document.body.dispatchEvent(new KeyboardEvent('keydown', ${JSON.stringify({
        key: name, bubbles: true, cancelable: true, ...options,
      })}))`)
      const selectedRows = count => wait(`document.querySelectorAll('.track-row.is-checked').length === ${count}`)
      await favoriteButton('Выбрать треки')
      await wait("document.querySelectorAll('.track-select-check').length === 2")
      await click('.track-row .track-identity')
      await selectedRows(1)
      assert.equal(await read("!!document.querySelector('audio')"), false)
      await favoriteButton('Выбрать все')
      await selectedRows(2)
      await favoriteButton('Снять выделение')
      await selectedRows(0)
      await key('Escape')
      await wait("!document.querySelector('.track-select-check')")
      await read(`document.querySelectorAll('.track-identity')[1].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`)
      await selectedRows(1)
      await read(`document.querySelector('.track-select-check').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`)
      await selectedRows(2)
      await key('Escape')
      await selectedRows(0)
      await key('a', { code: 'KeyA', ctrlKey: true })
      await selectedRows(2)
      const sortedKeys = (await read('window.lumen.library()')).tracks.filter(track => track.favorite)
        .map(({ providerId, trackId }) => ({ providerId, trackId }))
      const recentKeys = [...sortedKeys].reverse()
      await favoriteButton('Добавить в плейлист')
      await wait("document.querySelector('.add-to-playlists-dialog:modal')")
      const fill = (selector, value) => read(`(() => {
        const input = document.querySelector(${JSON.stringify(selector)})
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)})
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      await fill('.add-to-playlists-dialog input[type="search"]', 'нет совпадений')
      await wait("!document.querySelector('.playlist-destinations')")
      await fill('.add-to-playlists-dialog input[type="search"]', 'дор')
      await wait("document.querySelector('.playlist-destination strong')?.textContent === 'Дорога'")
      await click('.playlist-destination-add')
      await wait("document.querySelector('.playlist-destination-add:disabled')?.textContent === 'Добавлено'")
      await click('.add-to-playlists-dialog [role=tab]:nth-child(2)')
      await fill('.add-to-playlists-dialog .select', 'Из любимых')
      await read(`(() => {
        const file = document.querySelector('.add-to-playlists-dialog input[type=file]')
        const transfer = new DataTransfer()
        transfer.items.add(new File([Uint8Array.from(atob(${JSON.stringify(nativeImage.createFromBitmap(
          Buffer.from([35, 155, 240, 255]), { width: 1, height: 1 }).toPNG().toString('base64'))}), c => c.charCodeAt(0))],
          'playlist.png', { type: 'image/png' }))
        file.files = transfer.files
        file.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      await wait("document.querySelector('.add-to-playlists-dialog button[type=submit]:enabled')")
      assert.equal((await read('window.lumen.library()')).playlists.length, 1)
      await click('.add-to-playlists-dialog button[type=submit]')
      await wait("document.querySelector('.add-to-playlists-dialog:modal button[aria-label=\"Добавлено в «Из любимых»\"]:disabled')")
      await click('.add-to-playlists-dialog button[aria-label="Закрыть"]')
      await wait("!document.querySelector('.add-to-playlists-dialog')")
      const batchLibrary = await read('window.lumen.library()')
      assert.equal(batchLibrary.tracks.filter(track => track.favorite).length, 2)
      assert.deepEqual(batchLibrary.playlists.map(playlist => playlist.tracks), [sortedKeys, recentKeys])
      assert.equal(batchLibrary.playlists.find(playlist => playlist.name === 'Из любимых').customCover, true)
      const filter = 'input[aria-label="Поиск в любимых"]'
      const listTitles = ".track-identity strong"
      const cardTitles = ".favorites-grid .search-track-copy strong"
      const titles = selector => read(`Array.from(document.querySelectorAll('${selector}'), title => title.textContent)`)
      const sortFavorites = async value => {
        await read(`(() => {
          const select = document.querySelector('select[aria-label="Сортировка любимых"]')
          select.value = '${value}'
          select.dispatchEvent(new Event('change', { bubbles: true }))
        })()`)
        await wait(`document.querySelector('select[aria-label="Сортировка любимых"]').value === '${value}'`)
      }
      await fill(filter, 'tone')
      await wait("document.querySelectorAll('.track-row').length === 1 && document.querySelector('.track-identity strong').textContent === 'Tone'")
      await fill(filter, '')
      await sortFavorites('title')
      const alphabetical = await titles(listTitles)
      assert.deepEqual(alphabetical, ['Север', 'Tone'])
      await favoriteButton('Сетка')
      await wait("document.querySelectorAll('.favorites-grid .search-track-row').length === 2")
      assert.deepEqual(await titles(cardTitles), alphabetical)
      await sortFavorites('recent')
      assert.deepEqual(await titles(cardTitles), ['Tone', 'Север'])
      await sortFavorites('oldest')
      assert.deepEqual(await titles(cardTitles), ['Север', 'Tone'])
      await sortFavorites('recent')
      await fill(filter, 'север')
      await wait("document.querySelectorAll('.favorites-grid .search-track-row').length === 1")
      assert.deepEqual(await titles(cardTitles), ['Север'])
      await fill(filter, '')
      await wait("document.querySelectorAll('.favorites-grid .search-track-row').length === 2")
      await fit()
      const squareCovers = () => read(`Array.from(document.querySelectorAll('.favorites-grid .cover')).every(cover => {
        const { width, height } = cover.getBoundingClientRect()
        return width > 0 && Math.abs(width - cover.parentElement.clientWidth) < 1 && Math.abs(width - height) < 1
      })`)
      assert.equal(await squareCovers(), true)
      await checkCoverActions('.favorites-grid .search-track-row')
      await favoriteButton('Выбрать треки')
      await click('.favorites-grid .search-track-play')
      await wait("document.querySelectorAll('.favorites-grid .is-checked').length === 1")
      assert.equal(await read("!!document.querySelector('audio')"), false)
      await favoriteButton('Список')
      await selectedRows(1)
      await favoriteButton('Сетка')
      await wait("document.querySelectorAll('.favorites-grid .is-checked').length === 1")
      await read("document.querySelectorAll('.favorites-grid .search-track-play')[1].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))")
      await wait("document.querySelectorAll('.favorites-grid .is-checked').length === 2")
      await favoriteButton('Добавить в плейлист')
      await wait("document.querySelector('.add-to-playlists-dialog:modal')")
      await click('.add-to-playlists-dialog [role=tab]:nth-child(2)')
      await fill('.add-to-playlists-dialog .select', 'Из сетки')
      await click('.add-to-playlists-dialog button[type=submit]')
      await wait("document.querySelector('.add-to-playlists-dialog:modal button[aria-label=\"Добавлено в «Из сетки»\"]:disabled')")
      await click('.add-to-playlists-dialog button[aria-label="Закрыть"]')
      await wait("!document.querySelector('.add-to-playlists-dialog')")
      const gridLibrary = await read('window.lumen.library()')
      const gridPlaylist = gridLibrary.playlists.find(playlist => playlist.name === 'Из сетки')
      assert.deepEqual(gridPlaylist.tracks, recentKeys)
      await read("document.querySelector('.favorites-grid .search-track-play').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2 }))")
      await wait("document.querySelector('.track-menu-add-playlist')")
      await read("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))")
      await wait("!document.querySelector('.track-menu')")
      console.log('PASS · Favorites list and grid search, sorting, selection, context menu and bulk playlist addition')
      if (process.env.LUMEN_TEST_FAVORITES_VIEW === 'check') {
        const january = join(folder, 'Январь.aac')
        await writeFile(january, await readFile(new URL('./fixtures/codecs/tone.aac', import.meta.url)))
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [january] })
        await click('.nav-item[aria-label="Локальная музыка"]')
        await click('[data-import-files]')
        await wait("document.querySelector('.track-identity[title=Январь]')")
        const added = (await read('window.lumen.library()')).tracks.find(track => track.title === 'Январь')
        await mutate({ kind: 'favorite', track: added, value: true })
        await read("window.dispatchEvent(new Event('focus'))")
        await click('.nav-item[aria-label="Любимые треки"]')
        await wait("document.querySelectorAll('.favorites-grid .search-track-row').length === 3")
        assert.deepEqual(await titles(cardTitles), ['Январь', 'Tone', 'Север'])
        await sortFavorites('title')
        assert.deepEqual(await titles(cardTitles), ['Север', 'Январь', 'Tone'])
        await favoriteButton('Список')
        await wait("document.querySelectorAll('.track-row').length === 3")
        assert.deepEqual(await titles(listTitles), ['Север', 'Январь', 'Tone'])
        await favoriteButton('Сетка')
        await wait("document.querySelectorAll('.favorites-grid .search-track-row').length === 3")
        await click('.favorites-grid [aria-label="Убрать из любимых · Январь"]')
        await wait("document.querySelectorAll('.favorites-grid .search-track-row').length === 2")
        await sortFavorites('recent')
        await favoriteButton('Список')
        await wait("document.querySelectorAll('.track-row-favorite[aria-pressed=true]').length === 2")
        await favoriteButton('Выбрать треки')
        await click('.track-identity[title=Tone]')
        await selectedRows(1)
        await click('.track-row-favorite[aria-label="Убрать из любимых · Север"]')
        await wait("document.querySelectorAll('.track-row').length === 1")
        await selectedRows(1)
        assert.equal(await read("!!document.querySelector('audio')"), false)
        await key('Escape')
        await click('.nav-item[aria-label="Локальная музыка"]')
        await read("document.querySelector('.track-identity[title=Север]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))")
        await favoriteButton('В любимые', '.track-menu')
        await click('.nav-item[aria-label="Любимые треки"]')
        await favoriteButton('Сетка')
        await wait("document.querySelectorAll('.favorites-grid .search-track-row').length === 2")
        assert.deepEqual(await titles(cardTitles), ['Север', 'Tone'])
        await sortFavorites('oldest')
        assert.deepEqual(await titles(cardTitles), ['Tone', 'Север'])
        const columns = () => read("getComputedStyle(document.querySelector('.favorites-grid .search-track-covers')).gridTemplateColumns.split(' ').length")
        const fullColumns = await columns()
        await resizeWindow(win, 680, 540)
        assert.ok(await columns() < fullColumns)
        await click('.nav-item[aria-label="Настройки"]')
        await click('input[aria-label="Компактный режим"]')
        await wait("document.documentElement.dataset.compact === 'true'")
        await click('.nav-item[aria-label="Любимые треки"]')
        await wait("document.querySelectorAll('.favorites-grid .search-track-row').length === 2")
        assert.equal(await squareCovers(), true)
        await fit()
        win.webContents.debugger.attach('1.3')
        try {
          for (const [area, opacity] of [['.search-track-copy', '0'], ['.search-track-artwork', '1'], ['.search-track-copy', '0']]) {
            const point = await read(`(() => {
              const { left, top, width, height } = document.querySelector('.favorites-grid ${area}').getBoundingClientRect()
              return { x: left + width / 2, y: top + height / 2 }
            })()`)
            await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { ...point, type: 'mouseMoved' })
            await wait(`document.querySelector('.favorites-grid ${area}:hover') &&
              getComputedStyle(document.querySelector('.favorites-grid .search-cover-action')).opacity === '${opacity}'`)
          }
        } finally { win.webContents.debugger.detach() }
        await click('.favorites-grid .search-track-play')
        await wait("navigator.mediaSession.playbackState === 'playing'")
        await click('.player-bar .play-key')
        await wait("navigator.mediaSession.playbackState === 'paused'")
        clearTimeout(timeout)
        app.quit()
        return
      }
      await mutate({ kind: 'deletePlaylist', id: gridPlaylist.id })
      await read("window.dispatchEvent(new Event('focus'))")
      await favoriteButton('Список')
      await wait("document.querySelectorAll('.track-row').length === 2")
      await key('a', { code: 'KeyA', ctrlKey: true })
      await selectedRows(2)
      await read("window.originalFavoriteConfirm = window.confirm; window.confirm = () => false; true")
      await favoriteButton('Убрать из любимых', '.favorite-selection-bar')
      await selectedRows(2)
      try {
        await read("window.confirm = () => true; true")
        await favoriteButton('Убрать из любимых', '.favorite-selection-bar')
        await wait("!document.querySelector('.track-row') && document.querySelector('.app-notice').textContent.includes('Убрано из любимых')")
      } finally { await read("window.confirm = window.originalFavoriteConfirm; delete window.originalFavoriteConfirm") }
      const afterRemoval = await read('window.lumen.library()')
      assert.equal(afterRemoval.tracks.length, batchLibrary.tracks.length)
      assert.deepEqual(afterRemoval.playlists, batchLibrary.playlists)
      await mutate({ kind: 'deletePlaylist', id: batchLibrary.playlists.find(playlist => playlist.name === 'Из любимых').id })
      await mutate({ kind: 'favorite', track: batchLibrary.tracks.find(track => track.title === 'Север'), value: true })
      await read("window.dispatchEvent(new Event('focus'))")
      await wait("document.querySelectorAll('.track-row').length === 1")
      console.log('PASS · Favorite track selection and atomic addition to existing and new playlists')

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
      await wait("document.querySelector('.track-panel-slot').inert")
      win.webContents.debugger.attach('1.3')
      try {
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
        })
        await wait("!document.documentElement.hasAttribute('data-motion-reduced')")
        await click("button[aria-label='Полноэкранный плеер']")
        await wait("document.querySelector('.full-player')")
        assert.equal(await read("getComputedStyle(document.querySelector('.full-player')).transitionProperty"), 'opacity')
        assert.equal(await read("getComputedStyle(document.querySelector('.full-player .feature-cover')).animationName"), 'none')
        assert.equal(await read("getComputedStyle(document.querySelector('.full-player .full-controls')).animationName"), 'none')
      } finally { win.webContents.debugger.detach() }
      assert.equal(win.isFullScreen(), true)
      await wait("document.querySelector('.full-player .cover-front')?.dataset.ready === 'true'")
      await wait("document.querySelector('.full-player .artwork-atmosphere')?.dataset.color === '#83537a'")
      await wait("document.querySelector('.full-backdrop-art .cover-front[data-ready=true]')?.naturalWidth > 0")
      assert.equal(await read(`(() => {
        const cover = document.querySelector('.full-content .feature-cover').getBoundingClientRect()
        const progress = document.querySelector('.full-controls .progress').getBoundingClientRect()
        const volume = document.querySelector('.full-controls .volume').getBoundingClientRect()
        const transport = document.querySelector('.full-controls .transport').getBoundingClientRect()
        return Math.abs(cover.left + cover.width / 2 - innerWidth / 2) < 2 &&
          cover.bottom < progress.top && Math.abs(cover.width - cover.height) < 1 &&
          cover.width <= 580 && progress.width <= 910 &&
          volume.top >= transport.bottom && Math.abs(volume.left + volume.width / 2 - innerWidth / 2) < 2
      })()`), true)
      await capture('fullscreen')
      await click('.full-queue-toggle')
      await wait("document.querySelector('#full-queue:not([hidden]) .queue')")
      await capture('fullscreen-queue')
      win.webContents.debugger.attach('1.3')
      try {
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        })
        await wait("document.documentElement.hasAttribute('data-motion-reduced')")
        assert.equal(await read("getComputedStyle(document.querySelector('.full-player')).transitionProperty"), 'opacity')
        assert.equal(await read("getComputedStyle(document.querySelector('.full-player .feature-cover')).animationName"), 'none')
        assert.equal(await read("getComputedStyle(document.querySelector('.full-player .full-controls')).animationName"), 'none')
        assert.equal(await read("getComputedStyle(document.querySelector('.full-player .artwork-light')).transitionProperty"), 'all')
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
        await wait("!document.querySelector('.shell').inert")
        await wait("!document.querySelector('.full-player')")
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] })
      } finally { win.webContents.debugger.detach() }
      assert.equal(win.isFullScreen(), false)
      await click('.nav-item[aria-label="Настройки"]')
      await click('[data-category="fullscreen"]')
      const sliders = '.settings-fullscreen .settings-range input[type=range]'
      await wait(`document.querySelectorAll('${sliders}').length === 5`)
      assert.equal(await read("document.querySelector('input[name=fullscreen-style]:checked').value"), 'blurred-artwork')
      await wait("document.querySelector('.fullscreen-preview .feature-cover img')?.naturalWidth > 0")
      assert.equal(await read("document.querySelector('.fullscreen-preview').inert"), true)
      const setBackgroundSource = value => read(`(() => {
        const select = document.querySelector('.settings-fullscreen select')
        select.value = '${value}'
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      const preview = '.full-preview-player'
      const backdropImage = root => `document.querySelector('${root} .full-backdrop .cover-front[data-ready=true]')`
      await wait(`${backdropImage(preview)}?.naturalWidth > 0`)
      const artworkSrc = await read(`${backdropImage(preview)}.src`)
      const blur = root => `getComputedStyle(document.querySelector('${root} .full-backdrop .cover')).filter`
      const initialBlur = await read(blur(preview))
      await click('input[name=lumen-theme][value=monochrome]')
      await wait("document.documentElement.dataset.theme === 'monochrome'")
      await setBackgroundSource('theme')
      await wait(`${blur(preview)} === '${initialBlur} grayscale(1)'`)
      assert.equal(await read(`${backdropImage(preview)}.src`), artworkSrc)
      assert.equal(await read("getComputedStyle(document.querySelector('.full-preview-player .full-backdrop-tint')).opacity"), '0')
      assert.equal(await read("getComputedStyle(document.querySelector('.full-preview-player .feature-cover')).filter"), 'none')
      await click('#open-fullscreen-preview')
      await wait(`${backdropImage('.full-player')}?.naturalWidth > 0`)
      assert.equal(await read(`${backdropImage('.full-player')}.src`), artworkSrc)
      assert.equal(await read(blur('.full-player')), initialBlur + ' grayscale(1)')
      await click('#exit-fullscreen')
      await wait("!document.querySelector('.full-player')")
      await setBackgroundSource('artwork')
      await wait(`${blur(preview)} === '${initialBlur}'`)
      await click('input[name=lumen-theme][value=lumen-default]')
      await wait("document.documentElement.dataset.theme === 'lumen-default'")
      for (const value of [50, 100, 150]) {
        for (let index = 0; index < 5; index++) {
          await read(`(() => {
            const slider = document.querySelectorAll('${sliders}')[${index}]
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, '${value}')
            slider.dispatchEvent(new Event('input', { bubbles: true }))
          })()`)
          await wait(`document.querySelectorAll('.settings-fullscreen output')[${index}].textContent === '${value}%'`)
        }
        await click('#open-fullscreen-preview')
        await wait(`(() => {
          const preview = document.querySelector('.full-preview-player')
          const full = document.querySelector('.full-player')
          if (!preview || !full || Math.abs(full.offsetWidth - preview.offsetWidth) > 1 ||
              Math.abs(full.offsetHeight - preview.offsetHeight) > 1) return false
          return ['.feature-cover', '.progress', '.full-track-title', '.transport', '.volume'].every(selector => {
            const proportion = root => root.querySelector(selector).getBoundingClientRect().width / root.getBoundingClientRect().width
            return Math.abs(proportion(preview) - proportion(full)) < 0.003
          }) && Math.abs(Number(getComputedStyle(preview.querySelector('.full-content')).zoom) -
            Number(getComputedStyle(full.querySelector('.full-content')).zoom)) < 0.003
        })()`)
        if (value !== 150) {
          await click('#exit-fullscreen')
          await wait("!document.querySelector('.full-player') && document.activeElement.id === 'open-fullscreen-preview'")
        }
      }
      await wait("document.querySelector('.full-stage')")
      win.webContents.debugger.attach('1.3')
      try {
        for (const [width, height] of [[680, 540], [1366, 768], [2560, 1440]]) {
          await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
            width, height, deviceScaleFactor: 1, mobile: false,
          })
          await wait(`innerWidth === ${width} && (() => {
            const rect = selector => document.querySelector('.full-player ' + selector).getBoundingClientRect()
            const area = rect('.full-stage')
            const content = rect('.full-content')
            const title = document.querySelector('.full-player .full-controls h1')
            const titleBounds = title.getBoundingClientRect()
            const heart = document.querySelector('.full-player .full-favorite')?.getBoundingClientRect()
            return content.top >= area.top - 1 && content.left >= 0 && content.right <= innerWidth &&
              Math.abs(content.left + content.width / 2 - innerWidth / 2) < 2 &&
              Math.abs(titleBounds.left + titleBounds.width / 2 - innerWidth / 2) < 2 &&
              (!heart || heart.left > titleBounds.right && heart.right <= innerWidth) &&
              content.bottom <= area.bottom + 1 &&
              (rect('.full-controls .volume').bottom <= rect('.full-queue-toggle').top ||
                rect('.full-controls .volume').right <= rect('.full-queue-toggle').left) &&
              rect('.feature-cover:is(.full-content *)').bottom <= title.getBoundingClientRect().top &&
              title.scrollWidth <= title.clientWidth + 1
          })()`)
        }
      } finally {
        await win.webContents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride')
        win.webContents.debugger.detach()
      }
      await click('#exit-fullscreen')
      await wait("!document.querySelector('.full-player')")
      assert.equal((await read('window.lumen.settings()')).fullscreenScale, 150)
      await click('.settings-fullscreen > button')
      await wait("[...document.querySelectorAll('.settings-fullscreen output')].every(output => output.textContent === '100%')")

      await click('.nav-item[aria-label="Локальная музыка"]')
      await wait("document.querySelector('button[aria-label=\"Действия · Tone\"]')")
      await click('button[aria-label="Действия · Tone"]')
      await wait("[...document.querySelectorAll('.track-menu button')].some(button => button.textContent === 'Добавить в очередь')")
      await read("[...document.querySelectorAll('.track-menu button')].find(button => button.textContent === 'Добавить в очередь').click()")
      await click('.nav-item[aria-label="Настройки"]')
      await click('[data-category="fullscreen"]')
      await click('input[name=fullscreen-style][value=ambient-glow]')
      await wait("document.querySelectorAll('.fullscreen-glow-settings input[type=range]').length === 3 && document.querySelector('.full-preview-player .full-ambient-light')")
      const setRange = (selector, value) => read(`(() => {
        const slider = document.querySelector(${JSON.stringify(selector)})
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, '${value}')
        slider.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      await setRange('.fullscreen-glow-settings input[aria-label="Интенсивность свечения"]', 0)
      await wait("getComputedStyle(document.querySelector('.full-preview-player .full-ambient-light')).opacity === '0'")
      const defaultGlowWidth = await read("document.querySelector('.full-preview-player .full-ambient-light').getBoundingClientRect().width")
      assert.ok(defaultGlowWidth > 0)
      await setRange('.fullscreen-glow-settings input[aria-label="Размер области свечения"]', 200)
      await wait(`document.querySelector('.full-preview-player .full-ambient-light').getBoundingClientRect().width > ${defaultGlowWidth}`)
      await setRange('.fullscreen-glow-settings input[aria-label="Размытие свечения"]', 50)
      await wait("getComputedStyle(document.querySelector('.full-preview-player .full-ambient-light')).getPropertyValue('--ambient-softness') === '0.5'")
      await click('.fullscreen-glow-settings > button')
      await wait("[...document.querySelectorAll('.fullscreen-glow-settings output')].map(output => output.value).join() === '55%,100%,100%'")
      await setRange('.settings-fullscreen input[aria-label="Размер обложки"]', 150)
      await click('#open-fullscreen-preview')
      await wait(`(() => {
        const roots = [...document.querySelectorAll('.full-preview-player, .full-player')]
        if (roots.length !== 2) return false
        const sizes = roots.map(root => {
          const cover = root.querySelector('.feature-cover').getBoundingClientRect()
          const light = root.querySelector('.full-ambient-light')?.getBoundingClientRect()
          if (!light || !light.width || root.querySelector('.full-backdrop')) return NaN
          if (getComputedStyle(root).backgroundColor !== 'rgb(13, 12, 19)' ||
              Math.abs(light.x + light.width / 2 - cover.x - cover.width / 2) > 2 ||
              Math.abs(light.y + light.height / 2 - cover.y - cover.height / 2) > 2) return NaN
          return light.width / root.getBoundingClientRect().width
        })
        return Math.abs(sizes[0] - sizes[1]) < .003
      })()`)
      await wait("getComputedStyle(document.querySelector('.full-player .full-ambient-light')).getPropertyValue('--ambient-tint') === 'rgb(131, 83, 122)'")
      await capture('fullscreen-ambient')
      await click('.full-player .full-queue-toggle')
      await wait("document.querySelector('#full-queue button[title=Tone]')")
      win.webContents.debugger.attach('1.3')
      try {
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
        })
        await wait("!document.documentElement.hasAttribute('data-motion-reduced')")
        await read(`(() => {
          const light = document.querySelector('.full-player .full-ambient-light')
          light.addEventListener('transitionrun', event => {
            if (event.propertyName === '--ambient-tint') window.ambientColorTransition = getComputedStyle(light).transitionDuration
          })
        })()`)
        await click('#full-queue button[title=Tone]')
        await wait("window.ambientColorTransition === '0.38s'")
        await wait("getComputedStyle(document.querySelector('.full-player .full-ambient-light')).getPropertyValue('--ambient-tint') === 'rgb(57, 43, 82)'")
        const toneFavorite = (await read('window.lumen.library()')).tracks.find(track => track.title === 'Tone').favorite
        await wait(`document.querySelector('.full-player .full-track-title')?.textContent === 'Tone' &&
          document.querySelector('.full-favorite')?.getAttribute('aria-pressed') === '${toneFavorite}'`)
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        })
        await wait("document.documentElement.hasAttribute('data-motion-reduced')")
        assert.ok(!(await read("document.querySelector('.full-player .full-ambient-light').getAnimations().length")))
      } finally {
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] })
        win.webContents.debugger.detach()
      }
      await click('#exit-fullscreen')
      await wait("!document.querySelector('.full-player')")
      await click('input[name=fullscreen-style][value=blurred-artwork]')
      await wait("!document.querySelector('.fullscreen-glow-settings') && document.querySelector('.full-preview-player[data-fullscreen-style=blurred-artwork]')")
      await click('.settings-fullscreen > button')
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
      await click('.nav-item[aria-label="Статистика"]')
      assert.equal(await read("document.querySelector('#lumen-local-audio') === window.smokeAudio"), true)
      assert.ok(!(await read('window.lumen.library()')).history.some(entry => entry.track.trackId === tone.trackId))
      await click('.nav-item[aria-label="Локальная музыка"]')
      await wait('document.querySelector(\'.track-identity[title="Codec wav"]\')')
      await read('document.querySelector(\'.track-identity[title="Codec wav"]\').dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))')
      await wait("document.querySelector('.player-identity strong')?.textContent === 'Codec wav' && document.querySelector('#lumen-local-audio')?.currentTime > 1.8")
      await click('.play-key')
      await click('.nav-item[aria-label="Статистика"]')
      await wait("document.querySelector('.history-row')?.textContent.includes('Прослушиваний: 1')")
      assert.ok(await read("document.querySelector('.history-row time').dateTime"))
      await capture('history-1320')
      await click('.nav-item[aria-label="Главная"]')
      await wait("document.querySelector('.home-split .track-card[title=\"Codec wav\"]')")
      await checkCoverActions('.home-split .track-card-item:has(.track-card[title="Codec wav"])')
      await read("document.querySelector('.home-split .track-card[title=\"Codec wav\"]').scrollIntoView({ block: 'nearest' })")
      assert.equal(await read("document.querySelector('.main-view').clientHeight === document.querySelector('.workspace').clientHeight"), true)
      const currentCard = '.home-split .track-card[title="Codec wav"]'
      const effect = 'document.querySelector(' + JSON.stringify(currentCard + ' .current-cover-effect') + ')'
      const animations = `[...${effect}.querySelectorAll('i')].map(node => getComputedStyle(node).animationPlayState)`
      await clickCover(win.webContents, currentCard + ' .cover')
      await wait("navigator.mediaSession.playbackState === 'playing'")
      win.webContents.debugger.attach('1.3')
      try {
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
        })
        await wait(`getComputedStyle(${effect}.querySelector('.current-cover-meter > i')).animationName === 'current-cover-bar'`)
        await wait(animations + ".every(state => state === 'running')")
        assert.equal(await read(effect + ".querySelectorAll('.current-cover-meter > i').length"), 4)
        assert.equal(await read(effect + ".querySelectorAll(':scope > :not(.current-cover-meter, .current-cover-halo)').length"), 0)
        assert.ok(await read(`(() => {
          const halo = ${effect}.querySelector('.current-cover-halo')
          const cover = halo.closest('.cover')
          const ink = getComputedStyle(halo.firstElementChild)
          return JSON.stringify(halo.getBoundingClientRect()) === JSON.stringify(cover.getBoundingClientRect()) &&
            getComputedStyle(cover).isolation === 'isolate' && getComputedStyle(halo).zIndex === '-1' &&
            getComputedStyle(halo).clipPath === 'none' && ink.backgroundImage === 'none' &&
            ink.boxShadow.includes('15px') && ink.boxShadow.includes('30px')
        })()`))
        const barPeriods = await read(`[...${effect}.querySelectorAll('.current-cover-meter > i')]
          .map(bar => getComputedStyle(bar).animationDuration)`)
        assert.equal(new Set(barPeriods).size, 4)
        await read(effect + ".closest('.track-card-item').style.translate = '200vw'")
        await wait(animations + ".every(state => state === 'paused')")
        await read(effect + ".closest('.track-card-item').style.translate = ''")
        await wait(animations + ".every(state => state === 'running')")
        await capture('current-cover')
        await click(currentCard)
        await wait("navigator.mediaSession.playbackState === 'paused'")
        await wait(animations + ".every(state => state === 'paused')")
      } finally {
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] })
        win.webContents.debugger.detach()
      }
      console.log('PASS · Current cover equalizer uses four independent periods and pauses beyond the viewport and during playback pause')
      await click('.nav-item[aria-label="Статистика"]')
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

      if (await read("document.querySelector('.track-panel-slot').inert")) await click('[aria-label="Открыть правую панель"]')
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
      const pressSpace = async (repeats = 0) => {
        const key = { code: 'Space', key: ' ', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 }
        win.webContents.debugger.attach('1.3')
        try {
          await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { ...key, type: 'keyDown', text: ' ' })
          for (let i = 0; i < repeats; i++) {
            await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { ...key, type: 'keyDown', text: ' ', autoRepeat: true })
          }
          await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { ...key, type: 'keyUp' })
        } finally { win.webContents.debugger.detach() }
      }
      await clickCover(win.webContents, '.nav-item[aria-label="Любимые треки"]')
      await wait("document.activeElement?.getAttribute('aria-label') === 'Любимые треки'")
      await read("window.spaceNavClicks = 0; document.activeElement.addEventListener('click', () => window.spaceNavClicks++)")
      win.minimize()
      assert.equal(win.isMinimized(), true)
      win.restore()
      win.focus()
      await wait("document.hasFocus() && document.activeElement?.getAttribute('aria-label') === 'Любимые треки'")
      await pressSpace(5)
      await wait("navigator.mediaSession.playbackState === 'playing'")
      await checkMovingProgress(read, '.player-bar .progress input')
      assert.equal(await read('window.spaceNavClicks'), 0)
      assert.equal(await read("document.querySelector('h1').textContent"), 'Любимые треки')

      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' })
      await wait("document.activeElement?.getAttribute('aria-label') === 'Плейлисты'")
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' })
      await wait("document.activeElement?.getAttribute('aria-label') === 'Статистика'")
      await pressSpace()
      await wait("document.querySelector('h1').textContent === 'Статистика'")
      assert.equal(await read('navigator.mediaSession.playbackState'), 'playing')

      await clickCover(win.webContents, '.nav-item[aria-label="Плейлисты"]')
      await pressSpace()
      await wait("navigator.mediaSession.playbackState === 'paused'")
      await read("[...document.querySelectorAll('button')].find(button => button.textContent === 'Импортировать плейлист').click()")
      await wait("document.querySelector('dialog:modal')")
      await read("document.querySelector('.playlist-import-actions button').focus()")
      await pressSpace()
      await wait("!document.querySelector('dialog:modal')")
      assert.equal(await read('navigator.mediaSession.playbackState'), 'paused')

      await clickCover(win.webContents, '#enter-fullscreen')
      await wait("document.querySelector('.full-player') && document.hasFocus()")
      const beforeFullscreenResume = await read("Number(document.querySelector('.full-player .progress input').value)")
      await pressSpace()
      await wait(`navigator.mediaSession.playbackState === 'playing' &&
        Number(document.querySelector('.full-player .progress input').value) > ${beforeFullscreenResume + 70}`)
      await checkMovingProgress(read, '.full-player .progress input')
      await pressSpace()
      await wait("navigator.mediaSession.playbackState === 'paused' && document.querySelector('audio')?.paused")
      await click('#exit-fullscreen')
      await wait("!document.querySelector('.full-player') && document.hasFocus()")
      await click('.nav-item[aria-label="Поиск"]')
      await wait("document.querySelector('#global-search')")
      await read("document.querySelector('#global-search').focus()")
      await pressSpace()
      assert.match(await read("document.querySelector('#global-search').value"), / /)
      assert.equal(await read('navigator.mediaSession.playbackState'), 'paused')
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
      await click('[data-category="appearance"]')
      await wait("document.querySelector('#settings-general select')")
      const paletteMatches = (selector, property, token) => `(() => {
        const element = document.querySelector(${JSON.stringify(selector)})
        if (!element) return false
        const sample = document.createElement('span')
        sample.style.color = 'var(--${token})'
        document.body.append(sample)
        const expected = getComputedStyle(sample).color
        sample.remove()
        return getComputedStyle(element)[${JSON.stringify(property)}] === expected
      })()`
      for (const [theme, background, scheme] of [
        ['monochrome', 'rgb(8, 8, 8)', 'dark'], ['light', 'rgb(245, 245, 247)', 'light'], ['lumen-default', 'rgb(6, 5, 10)', 'dark'],
      ]) {
        const radio = `input[name=lumen-theme][value=${theme}]`
        if (await read("document.querySelector('audio')?.paused")) await click('.player-bar .play-key')
        await wait("navigator.mediaSession.playbackState === 'playing' && !document.querySelector('audio')?.paused")
        await read(`(() => {
          window.themeAudio = document.querySelector('audio')
          window.themeAudio.currentTime = .3
        })()`)
        await click(radio)
        await wait(`document.documentElement.dataset.theme === '${theme}' && document.querySelector('${radio}').checked &&
          getComputedStyle(document.documentElement).backgroundColor === '${background}' &&
          getComputedStyle(document.documentElement).colorScheme === '${scheme}'`)
        assert.equal(await read("!!window.themeAudio && document.querySelector('audio') === window.themeAudio && !window.themeAudio.paused"), true)
        await wait("!document.documentElement.hasAttribute('data-theme-changing')")
        await wait(paletteMatches('.titlebar', 'backgroundColor', 'titlebar'))
        assert.equal(await read(paletteMatches('.sidebar', 'backgroundColor', 'panel')), true)
        await wait(paletteMatches('.player-bar .play-key', 'backgroundColor', 'play'))
        await wait(paletteMatches('.player-bar .play-key', 'color', 'play-ink'))
        assert.ok(await read("getComputedStyle(document.querySelector('.player-bar .progress input')).backgroundImage.includes('linear-gradient')"))
        await read(`document.querySelector('${radio}').focus()`)
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' })
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' })
        await wait("document.activeElement?.matches(':focus-visible')")
        await capture('theme-' + theme)

        for (const page of ['Главная', 'Поиск', 'SoundCloud', 'Любимые треки', 'Локальная музыка', 'Статистика', 'Плейлисты']) {
          const button = `.nav-item[aria-label="${page}"]`
          await click(button)
          await wait(`document.querySelector(${JSON.stringify(button)}).getAttribute('aria-current') === 'page' && document.querySelector('.page-content h1')`)
          assert.equal(await read(paletteMatches('.page-content h1', 'color', 'text')), true)
          if (page === 'Любимые треки') {
            await key('a', { code: 'KeyA', ctrlKey: true })
            await wait(paletteMatches('.track-row.is-checked', 'backgroundColor', 'selected'))
            await wait(paletteMatches('.track-select-check', 'accentColor', 'accent'))
            await favoriteButton('Добавить в плейлист')
            await wait(paletteMatches('.add-to-playlists-dialog:modal', 'color', 'text'))
            await click('.add-to-playlists-dialog button[aria-label="Закрыть"]')
            await wait("!document.querySelector('.add-to-playlists-dialog')")
            await key('Escape')
            await wait("!document.querySelector('.track-select-check')")
          }
          if (page === 'Локальная музыка') {
            await click('.track-menu-anchor > button')
            await wait(paletteMatches('.track-menu', 'backgroundColor', 'menu'))
            await read("document.querySelector('.track-menu button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
            await wait("!document.querySelector('.track-menu')")
          }
          if (page === 'Плейлисты') {
            await read("[...document.querySelectorAll('button')].find(button => button.textContent === 'Импортировать плейлист').click()")
            await wait(paletteMatches('dialog:modal', 'backgroundColor', 'dialog'))
            await wait(`${paletteMatches('#playlist-import-link:not(:hover)', 'backgroundColor', 'input')} ||
              ${paletteMatches('#playlist-import-link:hover', 'backgroundColor', 'hover')}`)
            if (theme === 'light') await capture('theme-light-import')
            await click('.playlist-import-actions button')
          }
        }

        await click('.nav-item[aria-label="Настройки"]')
        await click('[data-category="fullscreen"]')
        const changeBackgroundSource = value => read(`(() => {
          const select = document.querySelector('.settings-fullscreen select')
          select.value = '${value}'
          select.dispatchEvent(new Event('change', { bubbles: true }))
        })()`)
        const backgroundSource = theme === 'lumen-default' ? 'artwork' : 'theme'
        if (theme === 'monochrome') {
          await changeBackgroundSource('artwork')
          await wait("document.querySelector('.full-preview-player[data-background-source=artwork]')")
          assert.equal(await read("getComputedStyle(document.querySelector('.full-preview-player')).getPropertyValue('--artwork-saturation').trim()"), '1')
        }
        await changeBackgroundSource(backgroundSource)
        await wait(`document.querySelector('.full-preview-player[data-background-source=${backgroundSource}]')`)
        for (const style of ['blurred-artwork', 'ambient-glow']) {
          await click(`input[name=fullscreen-style][value=${style}]`)
          const token = style === 'ambient-glow' ? 'ambient-bg' : 'bg'
          await wait(`document.querySelector('.full-preview-player[data-fullscreen-style=${style}]')`)
          assert.equal(await read(paletteMatches('.full-preview-player', 'backgroundColor', token)), true)
          await click('#open-fullscreen-preview')
          await wait(paletteMatches('.full-player', 'backgroundColor', token))
          assert.equal(await read("document.querySelector('.full-player').dataset.backgroundSource"), backgroundSource)
          if (backgroundSource === 'theme') {
            assert.equal(await read("!!document.querySelector('.full-player .artwork-atmosphere')"), false)
            if (style === 'ambient-glow') {
              assert.equal(await read("!!document.querySelector('.full-player .full-backdrop')"), false)
              await wait(`(() => {
                const tint = root => getComputedStyle(document.querySelector(root + ' .full-ambient-light')).getPropertyValue('--ambient-tint')
                return tint('.full-player') === tint('.full-preview-player') && tint('.full-player') !== 'rgb(57, 43, 82)'
              })()`)
            }
          }
          assert.equal(await read(paletteMatches('.full-player .play-key', 'backgroundColor', 'full-play')), true)
          assert.equal(await read(paletteMatches('.full-player .play-key', 'color', 'full-play-ink')), true)
          if (theme === 'light') await capture('theme-light-' + style)
          await click('#exit-fullscreen')
          await wait("!document.querySelector('.full-player')")
        }
        await click('input[name=fullscreen-style][value=blurred-artwork]')
        await read("[...document.querySelectorAll('.settings-index button')].find(button => button.textContent === 'Zapret').click()")
        await wait(paletteMatches('.zap-overview .zap-fact', 'backgroundColor', 'surface'))
        await click('.zap-back')
        await click('[data-category="appearance"]')
        await wait("document.querySelector('.theme-picker')")
      }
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
      await click('[data-category="shortcuts"]')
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
      await read("window.lumen.updateSettings({ autoScan: false, autoplay: true, restoreQueue: false, close: 'tray', fullscreenScale: 75 })")
      await new Promise(resolve => {
        win.webContents.once('did-finish-load', resolve)
        win.webContents.reload()
      })
      await wait("document.documentElement.lang === 'en' && navigator.mediaSession.playbackState === 'paused'")
      assert.equal(await read("!!document.querySelector('audio')"), false)
      assert.ok(Math.abs(win.webContents.getZoomFactor() - .9) < .001)
      await click('.player-bar .play-key')
      await wait("navigator.mediaSession.playbackState === 'playing'")
      win.close()
      for (let i = 0; i < 30 && !win.isDestroyed() && win.isVisible(); i++) await delay(50)
      assert.equal(win.isDestroyed(), false)
      assert.equal(win.isVisible(), false)
      assert.equal(await read('navigator.mediaSession.playbackState'), 'playing')
      win.show()
      await click('.nav-item[aria-label=Settings]')
      await wait("document.querySelector('#settings-data')")
      assert.equal(await read(`document.querySelector('${sliders}').value`), '75')
      await read(`(() => {
        window.confirm = () => true
        Array.from(document.querySelectorAll('#settings-data button')).find(button => button.textContent === 'Reset settings').click()
      })()`)
      await wait("document.documentElement.lang === 'ru' && document.documentElement.dataset.compact === 'false'")
      assert.equal((await read('window.lumen.settings()')).autoplay, false)
      assert.equal((await read('window.lumen.library()')).playlists.length, 2)
      await click('.nav-item[aria-label="Главная"]')
      await wait("!!document.querySelector('.track-card[title=\"Auto detected\"] .cover')")
      await click('.nav-item[aria-label="Настройки"]')
      await click('[data-category="local"]')
      await click('.settings-local-tracks summary')
      await fill('.settings-local-tracks input', 'Unsupported codec')
      const removeLocal = '.settings-local-tracks [aria-label="Убрать из медиатеки · Unsupported codec"]'
      await wait("document.querySelectorAll('.settings-local-tracks li').length === 1")
      await read("window.confirm = () => false; true")
      await click(removeLocal)
      assert.equal(await read("(async () => (await window.lumen.library()).tracks.some(track => track.title === 'Unsupported codec'))()"), true)
      await read("window.confirm = () => true; true")
      await click(removeLocal)
      await wait(`!document.querySelector(${JSON.stringify(removeLocal)})`)
      assert.ok((await stat(unsupported)).isFile())
      await click('.nav-item[aria-label="Главная"]')
      await read("document.addEventListener('playing', event => { if (event.target instanceof HTMLAudioElement && navigator.mediaSession.metadata?.title === 'Auto detected') window.homeStarted = true }, true)")
      await clickCover(win.webContents, '.track-card[title="Auto detected"] .cover')
      await wait("window.homeStarted")
      await click('.nav-item[aria-label="Локальная музыка"]')
      await read("document.querySelector('.local-toolbar button[aria-pressed]').click()")
      for (const title of ['Codec mp3', 'Codec webm']) await click(`input[aria-label="Выбрать трек · ${title}"]`)
      assert.equal(await read("document.querySelectorAll('.track-select-check:checked').length"), 2)
      await click('.local-toolbar .favorite-view-switch button:last-child')
      await wait("document.querySelectorAll('.favorites-grid .search-track-row.is-checked').length === 2")
      await read("const group = document.querySelector('.local-toolbar select:last-of-type'); group.value = 'artist'; group.dispatchEvent(new Event('change', { bubbles: true }))")
      await wait("!!document.querySelector('.favorites-grid .group-title')")
      await click('.local-toolbar .favorite-view-switch button:first-child')
      await wait("document.querySelectorAll('.track-select-check:checked').length === 2")
      console.log('PASS - Local list/grid switch preserves selection and grouping')
      const bulkRemove = ".favorite-selection-bar button"
      await read(`Array.from(document.querySelectorAll('${bulkRemove}')).find(button => button.textContent === 'Удалить выбранные треки').click()`)
      await wait("!document.querySelector('.track-select-check') && !document.querySelector('.track-identity[title=\"Codec mp3\"]')")
      assert.ok((await stat(join(codecDir, 'Codec mp3.mp3'))).isFile())
      await click('button[aria-label="Воспроизвести · Codec wav"]')
      await wait("navigator.mediaSession.metadata?.title === 'Codec wav' && navigator.mediaSession.playbackState === 'playing'")
      await read(`new Promise(resolve => {
        const audio = document.querySelector('audio')
        function sampled() {
          if (audio.currentTime < .3) return
          audio.removeEventListener('timeupdate', sampled)
          resolve()
        }
        audio.addEventListener('timeupdate', sampled)
      })`)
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
