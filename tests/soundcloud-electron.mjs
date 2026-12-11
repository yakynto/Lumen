import { app, BrowserWindow, nativeImage, session, dialog, shell } from 'electron'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { clickCover } from './click-cover.mjs'
import { checkMovingProgress } from './progress-electron.mjs'

app.setPath('userData', process.env.LUMEN_TEST_PROFILE)
const live = process.env.LUMEN_TEST_LIVE === '1'
const wave = process.env.LUMEN_TEST_WAVE === '1'
const recommendationsLive = process.env.LUMEN_TEST_RECOMMENDATIONS === '1'
const link = 'https://soundcloud.com/forss/flickermood'
const playlistLink = 'https://soundcloud.com/forss/sets/' + (live ? 'soulhack' : 'test')
const playlistName = live ? 'Soulhack' : 'Fixture playlist'
const playlistArtwork = 'https://i1.sndcdn.com/fixture.jpg'
const reportPlaylist = 'https://soundcloud.com/forss/sets/report'
const scriptUrl = 'https://a-v2.sndcdn.com/assets/example.js'
const catalogTrack = (id, title, permalink_url) => ({
  id, title, permalink_url, kind: 'track', sharing: 'public', embeddable_by: 'all',
  policy: 'ALLOW', user: { username: 'Forss' }, duration: 60_000,
})
const first = catalogTrack(1, 'Flickermood', link)
const second = catalogTrack(2, 'Second', 'https://soundcloud.com/forss/second')
const chartTracks = [first, second, ...Array.from({ length: 6 }, (_, i) => ({
  ...catalogTrack(41 + i, 'Chart Track ' + (i + 1), 'https://soundcloud.com/forss/chart-track-' + (i + 1)),
  user: { username: 'Chart Artist ' + (i + 1) },
}))]
const found = catalogTrack(30, 'Catalog test', 'https://soundcloud.com/forss/catalog-test')
const waveArtwork = 'https://i1.sndcdn.com/wave-fixture.jpg'
const waveTrack = { ...catalogTrack(91, 'Statistics SoundCloud', 'https://soundcloud.com/forss/statistics'),
  duration: 4000, artwork_url: waveArtwork }
const waveBlocked = { ...catalogTrack(73, 'Unavailable Wave track', 'https://soundcloud.com/forss/blocked'), policy: 'SNIP' }
const likesProfile = 'https://soundcloud.com/likes-fixture'
const likesAvatar = 'https://i1.sndcdn.com/likes-fixture.jpg'
const likedFirst = catalogTrack(81, 'Liked First', 'https://soundcloud.com/forss/liked-first')
const likedSecond = catalogTrack(82, 'Liked Second', 'https://soundcloud.com/forss/liked-second')
let likesRefresh = false
let offlineCatalog = false
let playlistRetry = false
app.once('ready', () => {
  if (!live) {
  const sdk = readFileSync(new URL('./fixtures/widget-api.js', import.meta.url), 'utf8')
  session.defaultSession.protocol.handle('https', request => {
    if (request.url === waveArtwork) {
      const bitmap = Buffer.from([8, 120, 227, 255])
      const bytes = nativeImage.createFromBitmap(Buffer.concat(Array(64).fill(bitmap)), { width: 8, height: 8 }).toJPEG(90)
      return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg', 'Access-Control-Allow-Origin': '*' } })
    }
    if (request.url === 'https://w.soundcloud.com/player/api.js') {
      return new Response('window.fixturePlaylistRetry = ' + playlistRetry + ';\n' + sdk,
        { headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' } })
    }
    if (request.url === 'https://soundcloud.com/') return new Response('<script src="' + scriptUrl + '"></script>')
    if (request.url === scriptUrl) return new Response('client_id:"FixtureBrowserIdentifier1234"')
    const url = new URL(request.url)
    if (url.host === 'rss.marketingtools.apple.com') {
      return Response.json({ feed: { updated: new Date().toISOString(), results: !wave && url.pathname.includes('/ru/') ?
        chartTracks.map(item => ({ id: String(item.id), name: item.title, artistName: item.user.username })) : [] } })
    }
    if (url.host === 'itunes.apple.com' && url.pathname === '/lookup') {
      const ids = url.searchParams.get('id').split(',').map(Number)
      return Response.json({ results: chartTracks.filter(item => ids.includes(item.id))
        .map(item => ({ kind: 'song', trackId: item.id, trackTimeMillis: item.duration })) })
    }
    if (url.host === 'api.tuneping.com') {
      const country = url.searchParams.get('country')
      const data = country === 'RU' ? chartTracks.map((item, index) => ({ rank: index + 1,
        track: { title: item.title, artist_credit: item.user.username } })) : []
      return Response.json({ window: { to: new Date().toISOString().slice(0, 10) }, data })
    }
    if (url.pathname === '/oembed' && url.host === 'soundcloud.com') {
      const requested = url.searchParams.get('url')
      if (requested === playlistLink) return Response.json({ type: 'rich', title: playlistName + ' by Forss',
        author_name: 'Forss', thumbnail_url: playlistArtwork })
      if (requested === reportPlaylist) return Response.json({ title: 'Playlist with skips' })
      return Response.json({ type: 'rich' })
    }
    if (url.host === 'api.soundcloud.com') {
      if (request.headers.get('authorization') !== 'OAuth fixture-app-token') return new Response(null, { status: 401 })
      if (url.pathname === '/resolve' && url.searchParams.get('url') === likesProfile) {
        return new Response(null, { status: 302, headers: { Location: url.origin + '/users/soundcloud:users:27' } })
      }
      if (url.pathname === '/users/soundcloud:users:27') {
        return Response.json({ kind: 'user', urn: 'soundcloud:users:27', username: 'Fixture Listener',
          permalink_url: likesProfile, avatar_url: likesAvatar })
      }
      if (url.pathname === '/users/soundcloud:users:27/likes/tracks' && url.searchParams.get('linked_partitioning') === 'true') {
        if (likesRefresh) return Response.json({ collection: [likedSecond] })
        if (url.searchParams.has('cursor')) return delay(1400).then(() => Response.json({ collection: [likedFirst, likedSecond] }))
        return Response.json({ collection: [likedFirst], next_href: url.origin + url.pathname + '?cursor=next' })
      }
      return new Response(null, { status: 404 })
    }
    if (url.host === 'api-v2.soundcloud.com') {
      if (offlineCatalog) return new Response(null, { status: 503 })
      const query = url.searchParams.get('q')?.toLowerCase()
      if (wave && query === 'indie electronic') return Response.json({ collection: [waveBlocked, waveTrack] })
      if (query === 'forss') return Response.json({ collection: [first, second] })
      if (query === 'flickermood') return Response.json({ collection: [first] })
      if (query === 'forss flickermood') return Response.json({ collection: [first] })
      if (query === 'forss second') return Response.json({ collection: [second] })
      const match = chartTracks.slice(2).find(track => query === (track.user.username + ' ' + track.title).toLowerCase())
      if (match) return Response.json({ collection: [match] })
      if (url.searchParams.get('offset') === '1') return Response.json({ collection: [second] })
      return Response.json({ collection: [found], next_href: url.origin + url.pathname + '?offset=1' })
    }
    return new Response('<!doctype html><title>Widget fixture</title>', { headers: { 'Content-Type': 'text/html' } })
  })
} else {
  session.defaultSession.webRequest.onErrorOccurred(details => {
    console.log('Network:', new URL(details.url).hostname, details.error)
  })
  session.defaultSession.webRequest.onCompleted(details => {
    if (details.statusCode >= 400) console.log('HTTP:', new URL(details.url).hostname, details.statusCode)
  })
}
})

app.once('browser-window-created', (_event, win) => {
  const contents = win.webContents
  contents.setBackgroundThrottling(false)
  contents.on('console-message', details => {
    if (details.message?.includes('Content Security Policy')) console.log('CSP:', details.message.slice(0, 180))
  })
  contents.on('did-fail-load', (_event, code, _message, url) => console.log('Frame failed:', new URL(url).host, code))
  contents.once('did-finish-load', async () => {
    const read = async script => {
      try { return await contents.executeJavaScript(script, true) }
      catch (error) { throw new Error('Renderer check failed: ' + script, { cause: error }) }
    }
    const click = selector => read('document.querySelector(' + JSON.stringify(selector) + ').click()')
    async function capture(name) {
      if (!process.env.LUMEN_TEST_SCREENSHOT || (!live && !wave)) return
      await delay(720)
      await writeFile(process.env.LUMEN_TEST_SCREENSHOT.replace(/\.png$/i, '') + '-' + name + '.png', (await contents.capturePage()).toPNG())
    }
    async function wait(script, deadline = 6000) {
      const end = Date.now() + deadline
      do {
        if (await read(script)) return
        await delay(100)
      } while (Date.now() < end)
      const observed = await read(`(async () => ({
        viewport: [innerWidth, innerHeight], media: navigator.mediaSession.playbackState,
        position: document.querySelector('input[aria-label="Позиция воспроизведения"]')?.value,
        transport: document.querySelector('.play-key')?.ariaLabel,
        notice: document.querySelector('.app-notice')?.textContent,
        importLink: document.getElementById('playlist-import-link')?.value,
        importStatus: document.querySelector('.playlist-import-status')?.textContent,
        playlists: (await window.lumen.library()).playlists.map(playlist => [playlist.sourceUrl, playlist.tracks.map(track => track.trackId)]),
        error: document.querySelector('.playlist-import-error, .sc-status')?.textContent || document.querySelector('.player-identity small')?.title
      }))()`)
      throw new Error('Timed out: ' + script + ' ' + JSON.stringify(observed))
    }
    if (wave) {
      try {
        await wait("!!document.querySelector('[data-wave-toggle]:enabled')")
        if (process.env.LUMEN_TEST_WAVE_RESTART === '1') {
          const preferences = await read('window.lumen.wavePreferences()')
          assert.equal(preferences.settings.mood, 'calm')
          assert.equal(preferences.settings.source, 'local')
          assert.equal(preferences.settings.diversity, 70)
          assert.equal(preferences.settings.timeOfDay, false)
          console.log('PASS · Wave preferences restored after a full restart')
          app.quit()
          return
        }
        assert.equal((await read('window.lumen.status()')).trackCount, 0)
        await capture('wave-home')
        if (!live) {
          await read('window.lumen.updateSettings({ overlay: { nowPlaying: true, notificationSeconds: 6 } })')
          win.minimize()
        }
        await click('[data-wave-toggle]')
        await wait("navigator.mediaSession.playbackState === 'playing' && !!document.querySelector('#soundcloud-playback-widget') && Number(document.querySelector('.player-bar .progress input')?.value) > 250", 25_000)
        if (!live) {
          let toast
          for (let attempt = 0; attempt < 60 && !toast; attempt++) {
            toast = BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Lumen Now Playing')
            if (!toast) await delay(50)
          }
          assert.ok(toast)
          const notice = `document.querySelector('.now-playing strong')?.textContent === ${JSON.stringify(waveTrack.title)} &&
            document.querySelector('.now-playing .overlay-identity > span')?.textContent === 'Forss' &&
            document.querySelector('.now-playing img')?.naturalWidth > 0`
          for (let attempt = 0; attempt < 60 && !await toast.webContents.executeJavaScript(notice); attempt++) await delay(50)
          assert.equal(await toast.webContents.executeJavaScript(notice), true)
          assert.equal(toast.isFocused(), false)
          assert.equal(win.isMinimized(), true)
          await read('window.lumen.updateSettings({ overlay: { nowPlaying: false } })')
          win.restore()
          console.log('PASS · Now Playing shows Wave track, artist and cached SoundCloud artwork while Lumen is minimized')
        }
        if (process.env.LUMEN_TEST_SCREENSHOT) {
          contents.debugger.attach('1.3')
          try {
            await contents.debugger.sendCommand('Emulation.setEmulatedMedia', {
              features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
            })
            await wait("getComputedStyle(document.querySelector('.home-wave .wave-visual i')).animationPlayState === 'running'")
            await capture('wave-playback')
          } finally { contents.debugger.detach() }
        }
        if (!live) {
          assert.equal(await read('navigator.mediaSession.metadata.title'), waveTrack.title)
          await click('#enter-fullscreen')
          await wait("document.querySelectorAll('.full-player .full-header .wave-player-actions button').length === 3")
          const waveRects = await read(`[...document.querySelectorAll('.full-player .wave-player-actions button')].map(button => {
            const r = button.getBoundingClientRect()
            return { x: r.x, y: r.y, width: r.width, height: r.height }
          })`)
          assert.ok(waveRects.every(rect => rect.width === 32 && rect.height === 32 && rect.y === waveRects[0].y))
          assert.equal(waveRects[1].x - waveRects[0].x, 34)
          assert.equal(waveRects[2].x - waveRects[1].x, 34)
          assert.equal(await read(`(() => {
            const pencil = document.getElementById('edit-fullscreen-layout').getBoundingClientRect()
            const wave = document.querySelector('.full-player .wave-full-actions').getBoundingClientRect()
            return pencil.left > innerWidth / 2 && pencil.right <= wave.left && Math.abs(pencil.top + pencil.height / 2 - (wave.top + wave.height / 2)) < .5
          })()`), true)
          await click('#edit-fullscreen-layout')
          await wait("!!document.querySelector('.full-player [data-layout-part=wave-settings][data-follows-classic]')")
          const positionedWave = await read(`['wave-dislike','wave-rebuild','wave-settings'].map(id => {
            const r = document.querySelector('.full-player [data-layout-part="' + id + '"]').getBoundingClientRect()
            return { x: r.x, y: r.y, width: r.width, height: r.height }
          })`)
          assert.ok(positionedWave.every((rect, index) => Object.keys(rect).every(key => Math.abs(rect[key] - waveRects[index][key]) < .5)))
          await click('#exit-fullscreen')
          await wait("!document.querySelector('.full-player')")
          console.log('PASS · Classic Wave controls stay compact and keep their positions in the layout editor')
          await click('.nav-item[aria-label="Настройки"]')
          await click('[data-category="fullscreen"]')
          const activate = option => read(`(() => {
            const select = document.querySelector('.layout-library select')
            select.value = ${JSON.stringify(option)}
            select.dispatchEvent(new Event('change', { bubbles: true }))
          })()`)
          for (const preset of ['Horizontal', 'Minimal', 'Cinematic']) {
            await activate(preset)
            await click('#open-fullscreen-preview')
            await wait(`document.querySelector('.full-player .layout-canvas')?.dataset.adaptivePreset === '${preset}' &&
              [...document.querySelectorAll('.full-player .layout-item[data-layout-part^=wave-]:not([hidden])')].length === 4`)
            await click('#exit-fullscreen')
            await wait("!document.querySelector('.full-player')")
          }
          await activate('Classic')
          await click('.nav-item[aria-label="Главная"]')
          await wait("!!document.querySelector('[data-wave-toggle]')")
          console.log('PASS · All three adaptive presets retain Wave actions in live playback')
          await click('.player-bar .play-key')
          const comparePlayer = () => read(`(() => {
            const bar = document.querySelector('.player-bar')
            const slot = bar.querySelector('.player-wave-slot')
            const actions = slot.firstElementChild
            const bounds = node => {
              const { x, y, width, height, right } = node.getBoundingClientRect()
              return { x, y, width, height, right }
            }
            const boxes = () => [...bar.querySelectorAll('.transport button, .progress input, .volume button, .volume input, .player-tools > button, .player-cloud-slot button')].map(bounds)
            const active = boxes()
            const frame = bounds(bar)
            const center = bounds(bar.querySelector('.player-center'))
            const progress = bounds(bar.querySelector('.progress input'))
            const tools = bounds(bar.querySelector('.player-tools'))
            const wave = [...actions.querySelectorAll('button')].map(bounds)
            const name = bar.querySelector('.player-identity strong').getBoundingClientRect()
            const artist = bar.querySelector('.player-identity small').getBoundingClientRect()
            const heart = bar.querySelector('.player-identity button').getBoundingClientRect()
            const badge = bar.querySelector('.player-wave-badge').getBoundingClientRect()
            try {
              actions.remove()
              bar.dataset.wave = 'false'
              return { stable: JSON.stringify(active) === JSON.stringify(boxes()),
                centered: [center, progress].every(box => Math.abs(box.x + box.width / 2 - frame.x - frame.width / 2) < 1),
                compactIdentity: Math.abs(artist.top - name.bottom - 2) < 1 && badge.top < artist.bottom &&
                  heart.left >= badge.right && heart.right <= bounds(bar.querySelector('.player-identity')).right + 1,
                fits: [...active, ...wave].every(box => box.x >= frame.x && box.right <= frame.right + 1) &&
                  (center.y >= tools.y + tools.height || center.right <= tools.x + 1) }
            } finally { slot.append(actions); bar.dataset.wave = 'true' }
          })()`)
          for (const width of [1320, 960, 680]) {
            win.setSize(width, 820)
            await wait(`Math.abs(innerWidth - ${width}) <= 2`)
            assert.deepEqual(await comparePlayer(), { stable: true, centered: true, compactIdentity: true, fits: true }, 'player layout at ' + width)
          }
          contents.setZoomFactor(1.25)
          await wait('innerWidth < 600')
          assert.deepEqual(await comparePlayer(), { stable: true, centered: true, compactIdentity: true, fits: true }, 'player layout with window zoom')
          contents.setZoomFactor(1)
          win.setSize(1320, 820)
          await click('.player-bar .play-key')
          console.log('PASS · Wave preserves player alignment at 1320, 960, and 680 px and with window zoom')
          const waveKey = JSON.stringify({ providerId: 'soundcloud', trackId: String(waveTrack.id) })
          await read('window.lumen.updateLibrary({ kind: "favorite", value: true, track: ' + waveKey + ' })')
          await click('.player-bar [aria-label="Поставить дизлайк в Wave"]')
          await wait("!!document.querySelector('.player-bar [aria-label=\"Отменить дизлайк в Wave\"][aria-pressed=true]')")
          assert.equal(await read('window.lumen.waveDisliked(' + waveKey + ')'), true)
          await read('window.lumen.updateSettings({ overlay: { mode: "expanded" } })')
          await read('window.lumen.overlay.preview()')
          const overlay = BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Lumen Overlay')
          const overlayRead = expression => overlay.webContents.executeJavaScript(expression, true)
          async function waitOverlay(expression) {
            for (let attempt = 0; attempt < 60; attempt++) {
              if (await overlayRead(expression)) return
              await delay(50)
            }
            assert.fail('Expected SoundCloud overlay condition: ' + expression)
          }
          await waitOverlay(`document.querySelector('.overlay-identity strong')?.textContent === ${JSON.stringify(waveTrack.title)} &&
            !!document.querySelector('.overlay-wave') && document.querySelector('.overlay-cover img')?.naturalWidth > 0`)
          assert.equal(await overlayRead("document.querySelector('.overlay-tools select') === null"), true)
          await overlayRead(`document.querySelector('[aria-label="Отменить дизлайк"]').click()`)
          await wait("!!document.querySelector('.player-bar [aria-label=\"Поставить дизлайк в Wave\"]')")
          await overlayRead(`document.querySelector('[aria-label="Дизлайк в Wave"]').click()`)
          await wait("!!document.querySelector('.player-bar [aria-label=\"Отменить дизлайк в Wave\"][aria-pressed=true]')")
          await overlayRead('window.lumenOverlay.command({ kind: "hide" })')
          console.log('PASS · Overlay shares the SoundCloud artwork and Wave reactions without a second player')
          assert.equal(await read('navigator.mediaSession.metadata.title'), waveTrack.title)
          await wait("(async () => (await window.lumen.statistics('all')).metrics.plays === 1)()", 12_000)
          assert.equal((await read('window.lumen.library()')).tracks.some(track => track.trackId === String(waveBlocked.id)), false)
        }
        await click('[data-wave-toggle]')
        await wait("document.querySelector('#soundcloud-playback-widget:not([hidden])') === null && document.querySelector('[data-wave-toggle]')?.textContent.includes('Запустить')")
        console.log('PASS · Wave cold start, SoundCloud playback, and stop' + (live ? '' : ', excluding a preview and counting playback once'))
        if (!live) {
          offlineCatalog = true
          const file = join(app.getPath('userData'), 'Wave local.wav')
          await writeFile(file, readFileSync(new URL('./fixtures/codecs/tone.wav', import.meta.url)))
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
          await click('.nav-item[aria-label="Локальная музыка"]')
          await wait("!!document.querySelector('[data-import-files]:enabled')")
          await click('[data-import-files]')
          await wait("!!document.querySelector('.track-identity[title=\"Wave local\"]')")
          await click('.nav-item[aria-label="Главная"]')
          await wait("document.querySelector('.track-card strong')?.textContent === 'Wave local'")
          await click('[data-wave-toggle]')
          await wait("navigator.mediaSession.metadata?.title === 'Wave local' && document.querySelector('audio')?.currentTime > 0.1")
          await wait("document.querySelector('.wave-visual')?.dataset.running === 'true'")
          await read("void (window.waveAudio = document.querySelector('audio'))")
          await click('.player-bar [aria-label="Настройки Wave"]')
          await wait("!!document.querySelector('.wave-settings select:enabled')")
          await read(`(() => {
            const source = document.querySelectorAll('.wave-settings select')[3]
            source.value = 'local'
            source.dispatchEvent(new Event('change', { bubbles: true }))
          })()`)
          await click('.wave-settings button[type=submit]')
          await wait("!document.querySelector('.wave-settings')")
          assert.equal(await read("document.querySelector('audio') === window.waveAudio"), true)
          assert.equal(await read("window.lumen.wavePreferences().then(x => x.settings.source)"), 'local')
          await click('.player-bar [aria-label="Перестроить очередь Wave"]')
          await click('[data-wave-toggle]')
          await wait("!document.querySelector('audio')")
          console.log('PASS · Wave plays a local file with the catalog offline')
          const background = "getComputedStyle(document.querySelector('.home-wave')).backgroundColor"
          const dark = await read(background)
          await click('.nav-item[aria-label="Настройки"]')
          await wait("!!document.querySelector('input[name=lumen-theme][value=light]')")
          await read("void (window.confirm = () => true)")
          await read("Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Сбросить профиль Wave').click()")
          await wait("(async () => !await window.lumen.waveDisliked({ providerId: 'soundcloud', trackId: '91' }))()")
          const after = await read('window.lumen.library()')
          assert.equal(after.tracks.find(track => track.trackId === String(waveTrack.id)).favorite, true)
          assert.equal((await read("window.lumen.statistics('all')")).metrics.plays, 1)
          console.log('PASS · Wave dislike, continuous playback, and independent profile reset')
          await click('input[name=lumen-theme][value=light]')
          await wait("document.documentElement.dataset.theme === 'light'")
          await click('.nav-item[aria-label="Главная"]')
          await wait("!!document.querySelector('.home-wave')")
          assert.notEqual(await read(background), dark)
          assert.equal(await read("getComputedStyle(document.documentElement).colorScheme"), 'light')
          win.setSize(720, 600)
          await wait("innerWidth <= 750")
          assert.equal(await read("document.querySelector('.main-view').scrollWidth === document.querySelector('.main-view').clientWidth"), true)
          await click('.home-wave [aria-label="Настройки Wave"]')
          await wait("!!document.querySelector('.wave-settings:modal')")
          assert.equal(await read("document.querySelector('.wave-settings').getBoundingClientRect().right <= innerWidth"), true)
          await capture('wave-settings')
          await click('.wave-settings footer button[type=button]')
          await wait("!document.querySelector('.wave-settings')")
          assert.equal(await read("window.lumen.wavePreferences().then(x => x.settings.source)"), 'all')
          await click('.nav-item[aria-label="Настройки"]')
          await wait("!!document.querySelector('input[name=lumen-theme][value=monochrome]')")
          await click('input[name=lumen-theme][value=monochrome]')
          await wait("document.documentElement.dataset.theme === 'monochrome'")
          await click('.nav-item[aria-label="Главная"]')
          await wait("!!document.querySelector('.home-wave')")
          assert.notEqual(await read(background), dark)
          const menuAction = label => read(`Array.from(document.querySelectorAll('.track-menu button'))
            .find(button => button.textContent.trim() === ${JSON.stringify(label)}).click()`)
          await read(`document.querySelector('.track-card[title="Wave local"]').closest('.track-card-item')
            .querySelector('.track-menu-anchor > button').click()`)
          await menuAction('Запустить волну по треку')
          await wait("document.querySelector('.wave-hero-copy p')?.textContent === 'Wave local' && !!document.querySelector('.player-bar[data-wave=true]')")
          await click('[data-wave-toggle]')
          await click('.nav-item[aria-label="Любимые треки"]')
          await wait("!!document.querySelector('.track-menu-anchor > button')")
          await click('.track-menu-anchor > button')
          await menuAction('Запустить волну по исполнителю')
          await click('.nav-item[aria-label="Главная"]')
          await wait("document.querySelector('.wave-hero-copy p')?.textContent === 'Forss' && !!document.querySelector('.player-bar[data-wave=true]')")
          await click('[data-wave-toggle]')
          await read(`(async () => {
            const { playlistId } = await window.lumen.updateLibrary({ kind: 'createPlaylist', name: 'Wave seed list' })
            await window.lumen.updateLibrary({ kind: 'playlistTrack', id: playlistId, value: true,
              track: { providerId: 'soundcloud', trackId: '91' } })
            window.dispatchEvent(new Event('focus'))
          })()`)
          await click('.nav-item[aria-label="Плейлисты"]')
          await wait("!!document.querySelector('.playlist-menu-trigger')")
          await click('.playlist-menu-trigger')
          await menuAction('Запустить волну по плейлисту')
          await click('.nav-item[aria-label="Главная"]')
          await wait("document.querySelector('.wave-hero-copy p')?.textContent === 'Wave seed list' && !!document.querySelector('.player-bar[data-wave=true]')")
          await click('[data-wave-toggle]')
          console.log('PASS · Wave starts from track, artist, and playlist menus')
          await read(`window.lumen.wavePreferences().then(({settings}) => window.lumen.saveWaveSettings({
            ...settings, mood: 'calm', source: 'local', diversity: 70, timeOfDay: false
          }))`)
          console.log('PASS · Wave uses the light and dark theme surfaces')
        }
        app.quit()
      } catch (error) { console.error(error); app.exit(1) }
      return
    }
    const search = term => read(`(() => {
      const input = document.getElementById('provider-search')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(term)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    const showImport = async () => {
      await click('.nav-item[aria-label="Плейлисты"]')
      await click('.playlist-form button[type=button]')
      await wait("document.querySelector('.playlist-import-dialog')?.open && document.activeElement.id === 'playlist-import-link'")
    }
    const submitImport = async input => {
      await read(`(() => {
        const input = document.getElementById('playlist-import-link')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(input)})
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      await wait("!!document.querySelector('.playlist-import-dialog button[type=submit]:enabled')")
      if (input.startsWith(likesProfile)) {
        assert.equal(await read("document.querySelector('.playlist-import-dialog button[type=submit]').textContent.trim()"), 'Импортировать лайки')
      }
      await click('.playlist-import-dialog button[type=submit]')
    }
    async function checkPlaylistReport() {
      await showImport()
      await submitImport(reportPlaylist)
      await wait("document.querySelector('.app-notice')?.textContent.includes('Импортировано 2 · пропущено 3')", 20000)
      await click('.app-notice .button')
      await wait("document.querySelectorAll('.playlist-report-tracks li').length === 3")
      const report = '.playlist-report-dialog[open]'
      assert.equal(await read(`document.querySelector('${report} h2').textContent`), 'Пропущенные треки')
      assert.equal(await read("document.querySelector('.playlist-report-tracks li:last-child strong').textContent"), 'Blocked track')
      assert.equal(await read("document.querySelector('.playlist-report-tracks li:last-child').textContent.includes('воспроизведение заблокировано')"), true)
      const original = shell.openExternal
      let opened
      shell.openExternal = async url => { opened = url }
      try {
        await click('.playlist-report-tracks li:last-child [aria-label="Открыть в SoundCloud"]')
        for (let attempt = 0; !opened && attempt < 20; attempt++) await delay(50)
        assert.equal(opened, 'https://soundcloud.com/forss/blocked')
      } finally { shell.openExternal = original }
      playlistRetry = true
      await click('.playlist-report-tracks li:first-child [aria-label="Повторить импорт трека"]')
      await wait("document.querySelectorAll('.playlist-report-tracks li').length === 2", 15000)
      await click(`${report} .playlist-import-actions .primary`)
      await wait("document.querySelectorAll('.playlist-report-tracks li').length === 1", 15000)
      assert.equal(await read(`!!document.querySelector('${report} .playlist-import-actions .primary')`), false)
      await click(`${report} .playlist-import-actions .button`)
      await click('.app-notice [aria-label="Закрыть уведомление"]')
      await click('.playlist-detail .playlist-menu-trigger')
      await read("Array.from(document.querySelectorAll('.playlist-menu-popover:popover-open button')).find(button => button.textContent === 'Отчёт об импорте').click()")
      await wait("document.querySelector('.playlist-report-tracks li strong')?.textContent === 'Blocked track'")
      await click(`${report} .playlist-import-actions .button`)
      const saved = (await read('window.lumen.library()')).playlists.find(playlist => playlist.sourceUrl === reportPlaylist)
      assert.deepEqual(saved.tracks.map(track => track.trackId), ['1', '2', '71', '72'])
      console.log('PASS · Import report notification, source link, individual and bulk retries, and playlist menu')
    }
    async function checkReportThemes() {
      await click('.nav-item[aria-label="Настройки"]')
      const themes = await read("Array.from(document.querySelectorAll('input[name=lumen-theme]'), input => input.value)")
      assert.ok(themes.length > 1)
      for (const theme of themes) {
        await click(`input[name=lumen-theme][value="${theme}"]`)
        await wait(`document.documentElement.dataset.theme === '${theme}'`)
        await click('.nav-item[aria-label="Плейлисты"]')
        await click('.playlist-card[title="Playlist with skips"]')
        await click('.playlist-detail .playlist-menu-trigger')
        await read("Array.from(document.querySelectorAll('.playlist-menu-popover:popover-open button')).find(button => button.textContent === 'Отчёт об импорте').click()")
        await wait("document.querySelector('.playlist-report-tracks li strong')?.textContent === 'Blocked track'")
        const colors = await read(`(() => {
          const dialog = document.querySelector('.playlist-report-dialog')
          const style = getComputedStyle(dialog)
          const bounds = dialog.getBoundingClientRect()
          return { background: style.backgroundColor, text: style.color, animation: style.animationName,
            reduced: matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.animations === 'false',
            visible: bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight }
        })()`)
        assert.ok(colors.visible)
        assert.notEqual(colors.background, colors.text)
        assert.equal(colors.animation, colors.reduced ? 'none' : 'view-in')
        await click('.playlist-report-dialog .playlist-import-actions .button')
        await click('.nav-item[aria-label="Настройки"]')
      }
      console.log('PASS · Import report in', themes.join(', '))
    }
    const position = 'Number(document.querySelector(\'input[aria-label="Позиция воспроизведения"]\').value)'
    try {
      await wait("!!document.querySelector('.nav-item[aria-label=\"Плейлисты\"]')")
      if (process.env.LUMEN_TEST_PLAYLIST_REPORT === '1') {
        await wait("!!document.querySelector('.home-page .recommendation-carousel .search-track-play')")
        assert.equal(await read(`(() => {
          const row = document.querySelector('.home-page .recommendation-carousel .search-track-row')
          const cover = row.querySelector('.cover')
          const copy = row.querySelector('.search-track-copy')
          const time = row.querySelector('.search-track-time')
          const box = cover.getBoundingClientRect()
          return getComputedStyle(row).boxShadow === 'none' && parseFloat(getComputedStyle(cover).borderBottomLeftRadius) > 0 &&
            Math.abs(box.width / box.height - 1) < .02 && parseFloat(getComputedStyle(copy).paddingLeft) > 0 &&
            parseFloat(getComputedStyle(time).paddingRight) > 0
        })()`), true)
        await showImport()
        await submitImport(playlistLink)
        await wait("document.querySelector('.app-notice')?.textContent.includes('Импортировано треков: 2')")
        assert.equal(await read("!!document.querySelector('.app-notice .button')"), false)
        await checkPlaylistReport()
        contents.debugger.attach('1.3')
        try {
          await contents.debugger.sendCommand('Emulation.setEmulatedMedia', {
            features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
          })
          await checkReportThemes()
        } finally { contents.debugger.detach() }
        app.quit()
        return
      }
      if (process.env.LUMEN_TEST_LIKES === 'import') {
        delete process.env.LUMEN_SOUNDCLOUD_ACCESS_TOKEN
        await showImport()
        await submitImport(likesProfile)
        await wait("document.querySelector('.playlist-import-error')?.textContent.includes('нужен токен приложения')")
        process.env.LUMEN_SOUNDCLOUD_ACCESS_TOKEN = 'fixture-app-token'
        await submitImport(likesProfile + '/likes')
        await wait("document.querySelector('.playlist-import-status[role=status]')?.textContent.includes('Обработано треков: 1')")
        await wait("document.querySelector('h1')?.textContent === 'Лайки — Fixture Listener'")
        const readLikes = async () => (await read('window.lumen.library()')).playlists.find(list => list.sourceUrl === likesProfile)
        const importedLikes = await readLikes()
        assert.equal(importedLikes.artwork, likesAvatar)
        assert.deepEqual(importedLikes.tracks.map(t => t.trackId), ['81', '82'])
        assert.ok((await read('window.lumen.library()')).tracks.filter(t => ['81', '82'].includes(t.trackId))
          .every(t => !t.favorite && t.metadata.catalogOnly))
        assert.equal(await read("document.querySelectorAll('.main-view iframe, .main-view webview').length"), 0)
        await showImport()
        await submitImport(likesProfile)
        await wait("document.querySelector('h1')?.textContent === 'Лайки — Fixture Listener'")
        assert.deepEqual(await readLikes(), importedLikes)

        const favorite = id => `window.lumen.library().then(library => library.tracks.find(track => track.trackId === '${id}')?.favorite)`
        await read("window.lumen.updateLibrary({kind:'favorite',track:{providerId:'soundcloud',trackId:'82'},value:true})")
        await read("window.dispatchEvent(new Event('focus'))")
        await click('.nav-item[aria-label="Плейлисты"]')
        const likesCard = '.playlist-card[title="Лайки — Fixture Listener"]'
        const menuItem = '.playlist-menu-popover:popover-open button'
        const favoriteDialog = '.playlist-favorite-dialog[open]'
        const openFavoriteDialog = async () => {
          await read(`document.querySelector(${JSON.stringify(likesCard)}).dispatchEvent(new MouseEvent('contextmenu', {bubbles:true,cancelable:true}))`)
          await wait(`!!document.querySelector('${menuItem}')`)
          await click(menuItem)
          await wait(`!!document.querySelector('${favoriteDialog}')`)
        }
        await openFavoriteDialog()
        assert.equal(await read("document.querySelector('#playlist-favorite-heading').textContent"), 'Добавить все треки в любимые?')
        assert.equal(await read("document.querySelector('.playlist-favorite-name').textContent"), importedLikes.name)
        const counts = "Array.from(document.querySelectorAll('.playlist-favorite-counts dd'), node => Number(node.textContent))"
        assert.deepEqual(await read(counts), [2, 1, 1])
        assert.equal(await read(favorite('81')), false)
        await click(favoriteDialog + ' button[type=button]')
        await wait(`!document.querySelector('${favoriteDialog}')`)
        assert.equal(await read(favorite('81')), false)

        await openFavoriteDialog()
        const beforeFavorite = await read("window.lumen.recommendations('cached')")
        await read(`(() => {
          const form = document.querySelector('${favoriteDialog} form')
          form.requestSubmit()
          form.requestSubmit()
        })()`)
        await wait("document.querySelector('.app-notice')?.textContent.includes('Добавлено в любимые: 1 трек')")
        assert.equal(await read(favorite('81')), true)
        assert.deepEqual(await read("window.lumen.recommendations('cached')"), beforeFavorite)
        await openFavoriteDialog()
        assert.deepEqual(await read(counts), [2, 2, 0])
        assert.equal(await read(`document.querySelector('${favoriteDialog} button[type=submit]').disabled`), true)
        assert.equal(await read(`document.querySelector('${favoriteDialog} [role=status]').textContent`), 'Все треки плейлиста уже в любимых.')
        await click(favoriteDialog + ' button[type=button]')
        await click('.nav-item[aria-label="Любимые треки"]')
        await wait("Array.from(document.querySelectorAll('.track-identity strong')).some(node => node.textContent === 'Liked First')")
        await click('.nav-item[aria-label="Плейлисты"]')
        await click(likesCard)
        await wait("!!document.querySelector('.playlist-detail .button.primary')")

        await click('.playlist-detail .button.primary')
        await wait(`navigator.mediaSession.metadata?.title === 'Liked First' && navigator.mediaSession.playbackState === 'playing' && ${position} > 200`)
        assert.equal(await read("document.querySelectorAll('.queue-row').length"), 2)
        likesRefresh = true
        await click('[aria-label="Обновить лайки SoundCloud"]')
        await click('.playlist-import-dialog button[type=submit]')
        await wait("!document.querySelector('.playlist-import-dialog') && document.querySelector('#selected-playlist .track-identity strong')?.textContent === 'Liked Second'")
        assert.equal(await read('navigator.mediaSession.metadata.title'), 'Liked First')
        assert.equal(await read('navigator.mediaSession.playbackState'), 'playing')
        const refreshedLikes = await readLikes()
        assert.equal(refreshedLikes.id, importedLikes.id)
        assert.deepEqual(refreshedLikes.tracks.map(t => t.trackId), ['82'])
        await read("Array.from(document.querySelectorAll('.playlist-detail button')).find(button => button.textContent.trim() === 'Перемешать').click()")
        await wait(`navigator.mediaSession.metadata?.title === 'Liked Second' && ${position} > 200`)
        async function likesMenu(text) {
          await click('.track-row .track-menu-anchor > button')
          const action = `Array.from(document.querySelectorAll('.track-menu button')).find(button => button.textContent.trim() === ${JSON.stringify(text)})`
          await wait(`Boolean(${action})`)
          await read(`${action}.click()`)
        }
        assert.equal(await read(favorite('82')), true)
        await likesMenu('Добавить в очередь')
        await wait("document.querySelectorAll('.queue-row').length >= 2")
        await wait("JSON.parse(localStorage.getItem('lumen-playback-v1'))?.position > 200")
        console.log('Profile likes:', importedLikes.name, '→ 2 tracks from two pages, refresh, playback, shuffle, favorite and queue')
        app.quit()
        return
      }
      if (process.env.LUMEN_TEST_LIKES === 'restart') {
        await wait("navigator.mediaSession.metadata?.title === 'Liked Second'")
        assert.equal(await read('navigator.mediaSession.playbackState'), 'paused')
        assert.equal(await read("!!document.querySelector('#soundcloud-playback-widget')"), false)
        const restoredPosition = await read(position)
        assert.ok(restoredPosition > 200)
        assert.ok(await read("document.querySelectorAll('.queue-row').length >= 2"))
        await click('.player-bar .play-key')
        await wait(`navigator.mediaSession.playbackState === 'playing' && ${position} > ${restoredPosition}`)
        const saved = await read('window.lumen.library()')
        const playlist = saved.playlists.find(list => list.sourceUrl === likesProfile)
        assert.equal(playlist?.name, 'Лайки — Fixture Listener')
        assert.equal(playlist.artwork, likesAvatar)
        assert.deepEqual(playlist.tracks.map(track => track.trackId), ['82'])
        assert.equal(saved.tracks.find(track => track.trackId === '82')?.favorite, true)
        assert.equal(saved.tracks.find(track => track.trackId === '81')?.favorite, true)
        await click('.nav-item[aria-label="Плейлисты"]')
        await wait("Array.from(document.querySelectorAll('.main-view button')).some(button => button.textContent.includes('Лайки — Fixture Listener'))")
        await read("Array.from(document.querySelectorAll('.main-view button')).find(button => button.textContent.includes('Лайки — Fixture Listener')).click()")
        await wait("document.querySelector('#selected-playlist .track-identity strong')?.textContent === 'Liked Second'")
        console.log('PASS · Refreshed SoundCloud likes playlist restored after a full restart')
        app.quit()
        return
      }
      await wait("!!document.querySelector('[data-import-files]:enabled')")
      if (recommendationsLive) {
        assert.deepEqual((await read('window.lumen.library()')).tracks, [])
        await wait("!!document.querySelector('.recommendations .search-track-play')", 110000)
        const snapshot = await read("window.lumen.recommendations('cached')")
        assert.equal(snapshot.mode, 'popular')
        assert.ok(snapshot.source?.countries.length, 'Expected regional chart data')
        const count = () => read("document.querySelectorAll('.recommendations .search-track-play').length")
        assert.equal(await count(), snapshot.tracks.length)
        console.log('Regional charts:', snapshot.source, '→', snapshot.tracks.length, 'embed matches')
        await capture('recommendations')
        let played = false
        for (const track of [0, 1, 4, 8, 10, 12].flatMap(index => snapshot.tracks[index] ? [snapshot.tracks[index]] : [])) {
          const row = `Array.from(document.querySelectorAll('.recommendations .search-track-play'))
            .find(button => button.querySelector('strong')?.textContent === ${JSON.stringify(track.title)})`
          await read(`(() => { const button = ${row}; button.scrollIntoView({ block: 'nearest' }); button.click() })()`)
          await wait(`(navigator.mediaSession.playbackState === 'playing' && ${position} > 500) || !!document.querySelector('.player-identity small').title`, 38000)
          if (await read(`${position} > 500`)) {
            assert.equal(await read("document.querySelector('.player-identity strong').textContent"), track.title)
            console.log('Recommendation played via the official widget:', track.title)
            played = true
            break
          }
          console.log('Widget failed for', track.title, track.metadata.permalink, await read("document.querySelector('.player-identity small').title"))
          assert.equal(await read(`Boolean(${row})`), true)
        }
        assert.ok(played, 'Expected the official widget to play a recommendation')
        app.quit()
        return
      }
      await click('.nav-item[aria-label="SoundCloud"]')
      const assertSearchScope = async () => {
        assert.equal(await read("document.querySelector('h1').textContent"), 'SoundCloud')
        assert.equal(await read("!!document.querySelector('select[aria-label=\"Источник поиска\"]')"), false)
        assert.equal(await read("document.querySelectorAll('.main-view iframe, .main-view webview').length"), 0)
      }
      for (const term of ['автоспорт', 'phonk', 'crystal castles', 'night drive']) {
        await search(term)
        await wait("!!document.querySelector('.search-track-skeleton')")
        await wait("!!document.querySelector('.search-track-play') && !document.querySelector('.search-track-skeleton')", 11000)
        await assertSearchScope()
        console.log('Search:', term, '→', await read("document.querySelector('.search-track-copy strong').textContent"))
        assert.equal(win.contentView.children.filter(view => view.webContents && view.webContents !== contents).length, 0)
      }
      const initialCount = await read("document.querySelectorAll('.search-track-play').length")
      await click('.show-more')
      await wait("document.querySelectorAll('.search-track-play').length > " + initialCount)
      await assert.rejects(read("window.lumen.retainSoundCloud(['999999999999999999999999'])"))
      assert.equal((await read('window.lumen.library()')).tracks.length, 0)
      const playFromCatalog = await read("document.querySelector('.search-track-copy strong').textContent")
      await click('.search-track-play')
      await wait("document.querySelector('.player-identity strong')?.textContent === " + JSON.stringify(playFromCatalog) +
        " && Number(document.querySelector('input[aria-label=\"Позиция воспроизведения\"]').value) > 500", 39000)
      const opened = (await read("window.lumen.library()")).tracks.find(track => track.title === playFromCatalog)
      assert.equal(opened?.metadata.catalogOnly, true)
      const cloudSpeed = ".player-bar .speed-trigger"
      const unavailableSpeed = await read(`(() => {
        const button = document.querySelector('${cloudSpeed}')
        return [button.getAttribute('aria-disabled'), button.textContent, button.title]
      })()`)
      assert.deepEqual(unavailableSpeed, ['true', '1×', 'Плеер SoundCloud не поддерживает изменение скорости.'])
      await click(cloudSpeed)
      assert.equal(await read("!!document.querySelector('.speed-popover:popover-open')"), false)
      if (live && opened.artwork) {
        await wait("document.querySelector('.track-panel .cover-front')?.dataset.ready === 'true' && document.querySelector('.track-panel .artwork-atmosphere')?.dataset.color !== '#392b52'", 7500)
        console.log('Remote artwork tint:', await read("document.querySelector('.track-panel .artwork-atmosphere').dataset.color"))
      }
      await capture('soundcloud-playing')
      if (live && process.env.LUMEN_TEST_SCREENSHOT) {
        await click('#enter-fullscreen')
        await wait("document.querySelector('.full-player .cover-front')?.dataset.ready === 'true'")
        console.log('Fullscreen artwork pixels:', await read("document.querySelector('.full-player .cover-front').naturalWidth"))
        await capture('soundcloud-fullscreen')
        await click('.full-queue-toggle')
        await wait("!!document.querySelector('#full-queue .queue-row')")
        await capture('soundcloud-fullscreen-queue')
        await click('#exit-fullscreen')
        await wait("!document.querySelector('.full-player')")
      }
      const widgetLayout = visible => read(`(() => {
        const widget = document.getElementById('soundcloud-playback-widget')
        const player = document.querySelector('.player-bar')
        return !!widget && (getComputedStyle(widget).display !== 'none') === ${visible} &&
          document.getElementById('root').clientHeight === innerHeight &&
          Math.abs(player.getBoundingClientRect().bottom - innerHeight) <= 1
      })()`)
      assert.equal(await widgetLayout(false), true)
      await click('.search-track-row.is-current .search-track-like')
      await wait("!!document.querySelector('.search-track-row.is-current .search-track-like[aria-pressed=true]')")
      await click('.search-track-row.is-current .search-track-play')
      await wait("navigator.mediaSession.playbackState === 'paused'")
      assert.equal(await widgetLayout(false), true)
      await click('[aria-label="Открыть плеер SoundCloud"]')
      assert.equal(await widgetLayout(true), true)
      await click('[aria-label="Закрыть плеер SoundCloud"]')
      assert.equal(await widgetLayout(false), true)
      await click('.nav-item[aria-label="Главная"]')
      const favoriteCover = '.home-split .home-section:nth-child(2) .track-card.is-current .cover'
      await wait(`!!document.querySelector(${JSON.stringify(favoriteCover)})`)
      await read(`document.querySelector(${JSON.stringify(favoriteCover)}).scrollIntoView({ block: 'nearest' })`)
      const pausedAt = await read(position)
      await clickCover(contents, favoriteCover)
      await wait(`navigator.mediaSession.playbackState === 'playing' && ${position} > ${pausedAt}`, 12000)
      await clickCover(contents, favoriteCover)
      await wait("navigator.mediaSession.playbackState === 'paused'")
      await click('.nav-item[aria-label="SoundCloud"]')
      await search('')
      await wait("!!document.querySelector('.sc-import')")
      async function addLink(input) {
        await read(`(() => {
        const field = document.querySelector('.sc-import input')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(input)})
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
        await click('.sc-import button')
        await wait("document.querySelector('.sc-status') && !document.querySelector('.sc-import button').disabled", 24000)
        assert.match(await read("document.querySelector('.sc-status').textContent"), /медиатеке/)
      }
      if (live) await addLink(link)
      const pausedWidget = contents.mainFrame.frames.find(frame => frame.url === 'lumen://widget/index.html')
      assert.ok(pausedWidget)
      const isPaused = () => pausedWidget.executeJavaScript("new Promise(resolve => SC.Widget(document.querySelector('iframe')).isPaused(resolve))")
      for (let attempt = 0; attempt < 20; attempt++) {
        if (await isPaused()) break
        await delay(50)
      }
      assert.equal(await isPaused(), true)
      await wait("!!document.querySelector('.play-key[aria-label=\"Воспроизвести\"]:enabled')")
      const resumeFrom = await read(position)
      await click('.play-key')
      await wait(`navigator.mediaSession.playbackState === 'playing' && ${position} > ${resumeFrom}`)
      await read("window.playingWhileImporting = document.getElementById('soundcloud-playback-widget'); true")
      const beforeImport = await read(position)
      const playingTitle = await read('navigator.mediaSession.metadata.title')
      await showImport()
      await capture('playlist-import')
      await submitImport('https://soundcloud.com/forss/flickermood')
      await wait("document.querySelector('.playlist-import-error')?.textContent.includes('Вставьте ссылку')")
      await submitImport(playlistLink)
      await wait(`document.querySelector('h1')?.textContent === ${JSON.stringify(playlistName)}`, 25000)
      await wait(`navigator.mediaSession.playbackState === 'playing' && ${position} > ${beforeImport}`)
      assert.equal(await read('navigator.mediaSession.metadata.title'), playingTitle)
      assert.equal(await read("window.playingWhileImporting === document.getElementById('soundcloud-playback-widget')"), true)
      const library = await read('window.lumen.library()')
      const songs = library.tracks.filter(t => t.providerId === 'soundcloud')
      assert.ok(library.playlists[0]?.tracks.length >= 2)
      assert.equal(library.playlists[0].name, playlistName)
      assert.equal(library.playlists[0].sourceUrl, playlistLink)
      assert.equal(library.playlists[0].customCover, false)
      assert.ok(library.playlists[0].artwork?.includes('sndcdn.com'))
      if (!live) {
        assert.equal(library.playlists[0].artwork, playlistArtwork)
        assert.deepEqual(library.playlists[0].tracks.map(track => track.trackId), ['1', '2'])
        assert.equal(library.playlists[0].tracks.length, 2)
        assert.equal(await read("!!document.querySelector('.app-notice .button')"), false)
      }
      assert.ok(songs.length >= 2)
      assert.ok(songs[0].artist && songs[0].durationMs > 0)
      const target = songs.find(s => s.metadata.permalink === link)
      assert.ok(target)
      await showImport()
      await submitImport(playlistLink + '?utm_source=lumen')
      await wait("document.querySelector('.app-notice')?.textContent.includes('уже есть в Lumen')")
      await wait(`document.querySelector('h1')?.textContent === ${JSON.stringify(playlistName)}`)
      assert.deepEqual((await read('window.lumen.library()')).playlists, library.playlists)
      await click('.playlist-detail .button.primary')
      await wait("navigator.mediaSession.playbackState === 'playing' || !!document.querySelector('.player-identity small').title", 25000)
      if (!live) {
        assert.equal(await read('navigator.mediaSession.metadata.title'), 'Flickermood')
        await wait(`document.querySelectorAll('.queue-row').length >= 2 && ${position} > 100`)
      }
      const currentTitle = await read('navigator.mediaSession.metadata.title')
      const single = currentTitle === target.title ? songs.find(song => song.title !== currentTitle &&
        library.playlists[0].tracks.some(key => key.trackId === song.trackId)) : target
      assert.ok(single)
      const trackButton = '.track-play[aria-label=' + JSON.stringify('Воспроизвести · ' + single.title) + ']'
      await click(trackButton)
      await wait(`navigator.mediaSession.metadata?.title === ${JSON.stringify(single.title)} && navigator.mediaSession.playbackState === 'playing' && ${position} > 200`, 27000)
      await checkMovingProgress(read, '.player-bar .progress input')
      await click('.play-key')
      await wait("navigator.mediaSession.playbackState === 'paused'")
      console.log('Playlist import:', library.playlists[0].name, '→', library.playlists[0].tracks.length, 'tracks')
      if (!live) await checkPlaylistReport()
      await click('.nav-item[aria-label="SoundCloud"]')
      // Delay automatic search to establish that both submit methods run immediately.
      await read(`(() => {
        const original = window.setTimeout
        window.restoreSearchTimer = () => { window.setTimeout = original }
        window.setTimeout = (callback, ms, ...args) => original(callback, ms === 350 ? 60_000 : ms, ...args)
      })()`)
      await search(target.title)
      await wait("!!document.querySelector('.search-track-skeleton')")
      await click('form.toolbar button[type=submit]')
      await wait("Array.from(document.querySelectorAll('.search-track-copy strong')).some(row => row.textContent === " + JSON.stringify(target.title) + ")")
      await search(target.artist)
      await wait("!!document.querySelector('.search-track-skeleton')")
      await read(`(() => {
        const input = document.getElementById('provider-search')
        input.focus()
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      })()`)
      await wait("document.querySelectorAll('.search-track-play').length >= 2")
      await read("window.restoreSearchTimer()")
      await assertSearchScope()
      const targetSelector = '.search-track-play[aria-label="Воспроизвести · ' + target.title + ' · SoundCloud"]'
      for (const [width, height] of [[1320, 820], [980, 640], [680, 540]]) {
        const size = { width, height }
        contents.enableDeviceEmulation({ screenPosition: 'desktop', screenSize: size, viewSize: size,
          viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 0, scale: 1 })
        await wait('innerWidth === ' + width + ' && innerHeight === ' + height)
        assert.equal(await read(`(() => {
          const main = document.querySelector('.main-view')
          const row = document.querySelector('.search-track-row')
          const artwork = row.querySelector('.cover').getBoundingClientRect()
          const title = row.querySelector('.search-track-copy strong')
          const text = title.textContent
          title.textContent = text.repeat(40)
          try {
            return row.getBoundingClientRect().height === 56 && artwork.width === 42 && artwork.height === 42 &&
              main.scrollWidth === main.clientWidth && getComputedStyle(title).textOverflow === 'ellipsis' &&
              title.scrollWidth > title.clientWidth && title.scrollHeight === title.clientHeight
          } finally { title.textContent = text }
        })()`), true)
      }
      contents.disableDeviceEmulation()
      win.setContentSize(1320, 820)
      await click(targetSelector)
      await wait("document.querySelector('.player-identity small')?.title || Number(document.querySelector('input[aria-label=\"Позиция воспроизведения\"]').value) > 500", 39000)
      assert.equal(await read("document.querySelector('.player-identity small').title"), '')
      const wrapper = contents.mainFrame.frames.find(f => f.url === 'lumen://widget/index.html')
      assert.ok(wrapper)
      assert.equal(await wrapper.executeJavaScript("typeof window.lumen + '/' + typeof require"), 'undefined/undefined')
      assert.equal(await wrapper.frames[0].executeJavaScript("typeof window.lumen"), 'undefined')
      const currentRow = '.search-track-row.is-current'
      await wait("!!document.querySelector('" + currentRow + " .search-track-play[aria-current=true]')")
      await click(currentRow + ' .search-track-like')
      await wait("!!document.querySelector('" + currentRow + " .search-track-like[aria-pressed=true]')")
      await click(currentRow + ' .track-menu-anchor > button')
      await read("Array.from(document.querySelectorAll('.track-menu button')).find(b => b.textContent.trim() === 'Добавить в очередь').click()")
      const queued = await read("document.querySelectorAll('.queue-row').length")
      assert.ok(queued >= 3)
      await read("window.lumen.updateLibrary({kind: 'createPlaylist', name: 'Поиск'})")
      await read("window.dispatchEvent(new Event('focus'))")
      await click(currentRow + ' .track-menu-anchor > button')
      await click('.track-menu-add-playlist')
      await wait("!!document.querySelector('.add-to-playlists-dialog:modal button[aria-label=\"Добавить в «Поиск»\"]')")
      await click('.add-to-playlists-dialog button[aria-label="Добавить в «Поиск»"]')
      await wait("!!document.querySelector('.add-to-playlists-dialog:modal button[aria-label=\"Добавлено в «Поиск»\"]:disabled')")
      assert.equal((await read('window.lumen.library()')).playlists.find(list => list.name === 'Поиск').tracks[0].trackId, target.trackId)
      await click('.add-to-playlists-dialog button[aria-label="Закрыть"]')
      await wait("!document.querySelector('.add-to-playlists-dialog')")
      await click(currentRow + ' .search-track-play')
      await wait("navigator.mediaSession.playbackState === 'paused'")
      if (live) {
        const get = method => wrapper.executeJavaScript("new Promise(resolve => SC.Widget(document.querySelector('iframe'))." + method + "(resolve))")
        const change = (label, value) => read(`(() => {
          const input = document.querySelector('input[aria-label="${label}"]')
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${value})
          input.dispatchEvent(new Event('input',{bubbles:true}))
        })()`)
        await change('Громкость', 28)
        await change('Позиция воспроизведения', 6000)
        await delay(500)
        assert.equal(await get('isPaused'), true)
        assert.equal(Math.round(await get('getVolume')), 28)
        assert.ok(await get('getPosition') >= 5500)
        await click('.play-key')
        await wait("Number(document.querySelector('input[aria-label=\"Позиция воспроизведения\"]').value) > 6400")
      }
      await read("window.testWidget = document.querySelector('.soundcloud-widget:not([hidden])'); true")
      await click('[aria-label="Локальная музыка"]')
      assert.equal(await read("document.querySelector('.soundcloud-widget:not([hidden])') === window.testWidget"), true)
      {
        dialog.showOpenDialog = async () => ({
          canceled: false, filePaths: [fileURLToPath(new URL('./fixtures/codecs/tone.wav', import.meta.url))],
        })
        await click('[data-import-files]')
        await wait("!!document.querySelector('.track-play')")
        await click('.track-menu-anchor > button')
        await wait("Array.from(document.querySelectorAll('.track-menu button')).some(b => b.textContent === 'Играть следующим')")
        await read("Array.from(document.querySelectorAll('.track-menu button')).find(b => b.textContent === 'Играть следующим').click()")
        if (live) await wait("navigator.mediaSession.playbackState === 'playing'")
        await read(`(() => {
          document.addEventListener('timeupdate', event => {
            if (event.target instanceof HTMLAudioElement && event.target.currentTime > .05) window.localProgress = true
          }, true)
          if (!${live}) return
          const slider = document.querySelector('input[aria-label="Позиция воспроизведения"]')
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider, Number(slider.max) - 1200)
          slider.dispatchEvent(new Event('input',{bubbles:true}))
        })()`)
        if (!live) await click('[aria-label="Следующий трек"]:enabled')
        try {
          await wait("window.localProgress || document.querySelector('audio')?.currentTime > .05", 12000)
        } catch (error) {
          console.error('Local playback:', await read(`(() => {
            const audio = document.querySelector('audio')
            return { title: document.querySelector('.player-identity strong').textContent,
              phase: navigator.mediaSession.playbackState, time: audio?.currentTime, paused: audio?.paused,
              ready: audio?.readyState, error: audio?.error?.message }
          })()`))
          throw error
        }
        assert.equal(await read("window.testWidget.hidden"), true)
        await click('[aria-label="Предыдущий трек"]')
        await wait("!window.testWidget.hidden && !document.querySelector('audio') && Number(document.querySelector('input[aria-label=\"Позиция воспроизведения\"]').value) > 100", 24000)
        assert.equal(await read("document.querySelector('.soundcloud-widget') === window.testWidget"), true)
      }
      if (!live) {
        await click('.nav-item[aria-label="Главная"]')
        await wait("Array.from(document.querySelectorAll('.recommendations .search-track-copy strong')).some(row => row.textContent === 'Second')")
        await wait("document.querySelector('.recommendations').getAttribute('aria-busy') === 'false'")
        assert.equal(await read("getComputedStyle(document.querySelector('.recommendations .search-track-covers')).display"), 'grid')
        assert.match(await read("document.querySelector('.recommendation-source').textContent"), /Россия.*Apple Music/)
        assert.equal((await read("window.lumen.recommendations('cached')")).tracks.some(track => track.trackId === '46'), false)
        const secondPlay = '.recommendations .search-track-play[aria-label="Воспроизвести · Second · SoundCloud"]'
        await click(secondPlay)
        await wait("navigator.mediaSession.metadata?.title === 'Second' && Number(document.querySelector('input[aria-label=\"Позиция воспроизведения\"]').value) > 100")
        const viewport = "document.querySelector('.recommendation-viewport')"
        const arrow = direction => "document.querySelector('.recommendation-" + direction + "')"
        const snapshot = await read("window.lumen.recommendations('cached')")
        assert.ok(snapshot.tracks.length > 5)
        assert.equal(await read(`${arrow('previous')}.hidden && !${arrow('next')}.hidden`), true)
        assert.equal(await read(`getComputedStyle(${viewport}).scrollbarWidth`), 'none')
        const stride = await read(`(() => {
          const [first, second] = ${viewport}.querySelectorAll('.search-track-row')
          if (first.offsetTop !== second.offsetTop) throw new Error('Recommendations must stay in one row')
          return second.getBoundingClientRect().left - first.getBoundingClientRect().left
        })()`)
        const frames = await read(`(async () => {
          const viewport = ${viewport}
          const next = ${arrow('next')}
          const previous = ${arrow('previous')}
          const start = performance.now()
          const result = []
          next.click()
          while (performance.now() - start < 2500) {
            const now = await new Promise(requestAnimationFrame)
            result.push([now - start, viewport.scrollLeft, Number(getComputedStyle(previous).opacity)])
            if (!viewport.hasAttribute('data-carousel-scrolling')) return result
          }
          throw new Error('Carousel animation did not finish: ' + JSON.stringify(result.slice(-3)))
        })()`)
        assert.ok(frames.filter(([, x]) => x > 0 && x < stride - 1).length >= 2)
        assert.ok(frames.some(([, , opacity]) => opacity > 0 && opacity < 1))
        assert.ok(frames.at(-1)[0] >= 350 && Math.abs(frames.at(-1)[1] - stride) < 1)
        await click('.recommendation-previous')
        await wait(`${viewport}.scrollLeft === 0 && !${viewport}.hasAttribute('data-carousel-scrolling')`)
        const fadeOut = await read(`(async () => {
          const next = ${arrow('next')}
          next.click()
          next.click()
          const deadline = performance.now() + 2500
          while (performance.now() < deadline) {
            await new Promise(requestAnimationFrame)
            const opacity = Number(getComputedStyle(next).opacity)
            if (next.hidden && opacity > 0 && opacity < 1) return true
            if (next.hidden && opacity === 0) return false
          }
          return false
        })()`)
        assert.equal(fadeOut, true)
        await wait(`${arrow('next')}.hidden && !${viewport}.hasAttribute('data-carousel-scrolling')`)
        assert.ok(await read(`Math.abs(${viewport}.scrollLeft - (${viewport}.scrollWidth - ${viewport}.clientWidth)) < 1`))
        await click('.recommendation-previous')
        await wait(`Math.abs(${viewport}.scrollLeft - ${stride}) < 1 && !${arrow('next')}.hidden`)
        await read(`${arrow('next')}.click(); ${arrow('previous')}.click()`)
        await wait(`Math.abs(${viewport}.scrollLeft - ${stride}) < 1 && !${viewport}.hasAttribute('data-carousel-scrolling')`)
        const bounds = await read(`(() => {
          const rect = ${viewport}.getBoundingClientRect()
          return { x: Math.round(rect.left + 40), y: Math.round(rect.top + 40) }
        })()`)
        contents.debugger.attach('1.3')
        try {
          await contents.debugger.sendCommand('Input.dispatchMouseEvent', { ...bounds, type: 'mouseWheel', deltaX: -stride, deltaY: 0 })
          await wait(`${arrow('previous')}.hidden && ${viewport}.scrollLeft === 0`)
        } finally { contents.debugger.detach() }
        assert.deepEqual(await read("window.lumen.recommendations('cached')"), snapshot)
        assert.equal(await read("navigator.mediaSession.metadata?.title + '/' + navigator.mediaSession.playbackState"), 'Second/playing')
        await click('.recommendation-view-all')
        await wait("document.activeElement?.matches('.recommendations-page h1')")
        assert.equal(await read("document.querySelectorAll('.recommendations-page .search-track-row').length"), snapshot.tracks.length)
        assert.equal(await read(`(() => {
          const pane = document.querySelector('.main-view')
          return pane.scrollWidth === pane.clientWidth &&
            [...pane.querySelectorAll('.search-track-artwork .cover')].every(cover => {
              const { width, height } = cover.getBoundingClientRect()
              return Math.abs(width - height) < 1
            })
        })()`), true)
        assert.equal(await read("!!document.querySelector('.recommendations-page .button.primary:enabled')"), true)
        const pageLike = '.recommendations-page .search-track-row.is-current .search-track-like'
        const wasLiked = await read(`document.querySelector('${pageLike}').getAttribute('aria-pressed')`)
        for (const pressed of [wasLiked === 'true' ? 'false' : 'true', wasLiked]) {
          await click(pageLike)
          await wait(`document.querySelector('${pageLike}').getAttribute('aria-pressed') === '${pressed}'`)
          assert.deepEqual(await read("window.lumen.recommendations('cached')"), snapshot)
        }
        assert.equal(await read("navigator.mediaSession.metadata?.title + '/' + navigator.mediaSession.playbackState"), 'Second/playing')
        await click('.recommendation-back')
        await wait("document.querySelector('.recommendation-carousel') && !document.querySelector('.recommendations-page')")
        await wait("document.querySelector('.home-resume')?.getAttribute('aria-label') === 'Пауза · Second'")
        await click('.home-resume')
        await wait("document.querySelector('.home-resume')?.getAttribute('aria-label') === 'Продолжить слушать · Second' && navigator.mediaSession.playbackState === 'paused'")
        await click('.home-resume')
        await wait("navigator.mediaSession.playbackState === 'playing'")
        const startPosition = await read(position)
        const titles = "Array.from(document.querySelectorAll('.recommendations .search-track-copy strong'), row => row.textContent)"
        const beforeLikes = await read(titles)
        win.setContentSize(1320, 540)
        await wait("document.querySelector('.main-view').scrollHeight > document.querySelector('.main-view').clientHeight")
        const scroll = await read(`(() => {
          const main = document.querySelector('.main-view')
          main.scrollTop = 55
          window.recommendedRows = [...document.querySelectorAll('.recommendations .search-track-row')]
          window.recommendationReloaded = false
          const selection = document.querySelector('.recommendations')
          window.recommendationObserver = new MutationObserver(() => { if (selection.getAttribute('aria-busy') === 'true') window.recommendationReloaded = true })
          window.recommendationObserver.observe(selection, { attributes: true, attributeFilter: ['aria-busy'] })
          return main.scrollTop
        })()`)
        assert.ok(scroll > 0)
        const like = '.recommendations .search-track-row.is-current .search-track-like'
        for (const pressed of [true, false]) {
          await click(like)
          await wait(`document.querySelector(${JSON.stringify(like)})?.getAttribute('aria-pressed') === '${pressed}'`)
          assert.deepEqual(await read(titles), beforeLikes)
          assert.equal(await read("document.querySelector('.main-view').scrollTop"), scroll)
          assert.equal(await read("[...document.querySelectorAll('.recommendations .search-track-row')].every((row, i) => row === window.recommendedRows[i])"), true)
        }
        await wait(`navigator.mediaSession.playbackState === 'playing' && ${position} > ${startPosition}`)
        assert.equal(await read('window.recommendationReloaded'), false)
        await read('window.recommendationObserver.disconnect(); true')
        await click('.nav-item[aria-label="Плейлисты"]')
        await click('.nav-item[aria-label="Главная"]')
        await wait("document.querySelector('.recommendations').getAttribute('aria-busy') === 'false'")
        assert.deepEqual(await read(titles), beforeLikes)
        win.setContentSize(1320, 820)
        await wait('Math.abs(innerHeight - 820) <= 2')
        await read("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))")
        await click('.recommendations .search-track-row.is-current .track-menu-anchor > button')
        await wait("Array.from(document.querySelectorAll('.track-menu button')).some(b => b.textContent === 'Скрыть рекомендацию')")
        await read("Array.from(document.querySelectorAll('.track-menu button')).find(b => b.textContent === 'Скрыть рекомендацию').click()")
        await wait("!Array.from(document.querySelectorAll('.recommendations .search-track-copy strong')).some(row => row.textContent === 'Second')")
        offlineCatalog = true
        await click('.nav-item[aria-label="SoundCloud"]')
        await search('Flicker')
        await wait("document.querySelector('[role=alert]')?.textContent.includes('Показаны сохранённые совпадения')")
        assert.equal(await read("document.querySelector('.search-track-copy strong').textContent"), 'Flickermood')

      }
      console.log('PASS · Four catalog queries, native results, pagination, collapsed widget, layouts, favorites, queue, playlists and',
        live ? 'live Widget API' : 'simulated Widget API', target.title, target.artist, target.durationMs)
      app.quit()
    } catch (error) { console.error(error); app.exit(1) }
  })
})
await import('../dist/main/index.mjs')
