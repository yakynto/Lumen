import { app, session, dialog } from 'electron'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { clickCover } from './click-cover.mjs'

app.setPath('userData', process.env.LUMEN_TEST_PROFILE)
const live = process.env.LUMEN_TEST_LIVE === '1'
const recommendationsLive = process.env.LUMEN_TEST_RECOMMENDATIONS === '1'
const link = 'https://soundcloud.com/forss/flickermood'
const playlistLink = 'https://soundcloud.com/forss/sets/' + (live ? 'soulhack' : 'test')
const playlistName = live ? 'Soulhack' : 'Fixture playlist'
const playlistArtwork = 'https://i1.sndcdn.com/fixture.jpg'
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
const likesProfile = 'https://soundcloud.com/likes-fixture'
const likesAvatar = 'https://i1.sndcdn.com/likes-fixture.jpg'
const likedFirst = catalogTrack(81, 'Liked First', 'https://soundcloud.com/forss/liked-first')
const likedSecond = catalogTrack(82, 'Liked Second', 'https://soundcloud.com/forss/liked-second')
let likesRefresh = false
let offlineCatalog = false
app.once('ready', () => {
  if (!live) {
  const sdk = readFileSync(new URL('./fixtures/widget-api.js', import.meta.url), 'utf8')
  session.defaultSession.protocol.handle('https', request => {
    if (request.url === 'https://w.soundcloud.com/player/api.js') {
      return new Response(sdk, { headers: { 'Content-Type': 'text/javascript' } })
    }
    if (request.url === 'https://soundcloud.com/') return new Response('<script src="' + scriptUrl + '"></script>')
    if (request.url === scriptUrl) return new Response('client_id:"FixtureBrowserIdentifier1234"')
    const url = new URL(request.url)
    if (url.host === 'rss.marketingtools.apple.com') {
      return Response.json({ feed: { updated: new Date().toISOString(), results: url.pathname.includes('/ru/') ?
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
      if (!process.env.LUMEN_TEST_SCREENSHOT || !live) return
      await delay(720)
      await writeFile(process.env.LUMEN_TEST_SCREENSHOT.replace(/\.png$/i, '') + '-' + name + '.png', (await contents.capturePage()).toPNG())
    }
    async function wait(script, deadline = 6000) {
      const end = Date.now() + deadline
      do {
        if (await read(script)) return
        await delay(100)
      } while (Date.now() < end)
      const observed = await read(`({
        viewport: [innerWidth, innerHeight], media: navigator.mediaSession.playbackState,
        position: document.querySelector('input[aria-label="Позиция воспроизведения"]')?.value,
        transport: document.querySelector('.play-key')?.ariaLabel,
        error: document.querySelector('.playlist-import-error, .sc-status')?.textContent || document.querySelector('.player-identity small')?.title
      })`)
      throw new Error('Timed out: ' + script + ' ' + JSON.stringify(observed))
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
    const position = 'Number(document.querySelector(\'input[aria-label="Позиция воспроизведения"]\').value)'
    try {
      await wait("!!document.querySelector('.nav-item[aria-label=\"Плейлисты\"]')")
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
      await click('.play-key')
      await wait("navigator.mediaSession.playbackState === 'paused'")
      console.log('Playlist import:', library.playlists[0].name, '→', library.playlists[0].tracks.length, 'tracks')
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
      await wait("Array.from(document.querySelectorAll('.track-menu .menu-playlists button')).some(b => b.title === 'Поиск')")
      await click('.track-menu .menu-playlists button[title="Поиск"]')
      assert.equal((await read('window.lumen.library()')).playlists.find(list => list.name === 'Поиск').tracks[0].trackId, target.trackId)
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
        await click('.recommendation-next')
        await wait(`Math.abs(${viewport}.scrollLeft - ${stride}) < 1 && !${arrow('previous')}.hidden`)
        await click('.recommendation-next')
        await wait(`${arrow('next')}.hidden`)
        await click('.recommendation-previous')
        await wait(`Math.abs(${viewport}.scrollLeft - ${stride}) < 1 && !${arrow('next')}.hidden`)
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
