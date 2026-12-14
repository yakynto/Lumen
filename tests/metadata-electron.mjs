import { app, session } from 'electron'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

app.setPath('userData', process.env.LUMEN_TEST_PROFILE)
const restart = process.env.LUMEN_TEST_METADATA_RESTART === '1'
const fixture = { id: 74042, title: 'North — Sky', duration: 180000, user: { username: 'Public archive' },
  permalink_url: 'https://soundcloud.com/archive/sky', artwork_url: null }
const key = JSON.stringify({ providerId: 'soundcloud', trackId: '74042' })
let requests = 0

app.once('ready', () => {
  session.defaultSession.protocol.handle('https', async request => {
    const url = new URL(request.url)
    if (url.hostname === 'lrclib.net' && url.pathname === '/api/v2/search') {
      requests++
      assert.equal(url.searchParams.get('artist_name'), 'North')
      return Response.json([{ trackName: 'Sky', artistName: 'North', id: 777, duration: 180 }])
    }
    return new Response(null, { status: 404 })
  })
})

app.once('browser-window-created', (_event, win) => {
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', async () => {
    const read = script => win.webContents.executeJavaScript(script, true)
    const node = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
    const click = selector => read(node(selector) + '.click()')
    async function wait(condition) {
      for (let i = 0; i < 95; i++) {
        if (await read('(async () => Boolean(await (' + condition + ')))()')) return
        await delay(50)
      }
      assert.fail(condition)
    }
    try {
      await wait(node('[data-audio-drop]'))
      const info = 'window.lumen.metadataDetails(' + key + ')'
      if (!restart) {
        await read('window.lumen.importSoundCloud(' + JSON.stringify(fixture.permalink_url) + ',[' + JSON.stringify(fixture) + '])')
        await read('window.lumen.updateLibrary({kind:"favorite",track:' + key + ',value:true})')
        await read('window.lumen.focusLyrics(' + key + ')')
        await wait(info + '.then(d => d.current?.artist === "North")')
        await read('window.lumen.focusLyrics(' + key + ')')
        await wait(info + '.then(d => !d.pending)')
        assert.equal(requests, 1)
        await read('window.lumen.metadataEdit(' + key + ', {artist:"User credit",title:"Manual",original:"Sky"})')
        await read('window.lumen.metadataClear()')
        assert.equal((await read(info)).current.artist, 'User credit')
        assert.equal((await read(info)).raw.artist, 'Public archive')
        await assert.rejects(read('window.lumen.metadataEdit(' + key + ',{choice:"untrusted"})'))
      } else {
        await click('.nav-item[aria-label="Любимые треки"]')
        await wait(node('button[aria-label="Действия · Manual"]'))
        await click('button[aria-label="Действия · Manual"]')
        const menu = '[...document.querySelectorAll(".track-menu button")].find(b=>b.textContent==="Информация о композиции")'
        await wait(menu)
        await read(menu + '.click()')
        await wait(node('.metadata-dialog[open] input') + '?.value==="User credit"')
        assert.ok(await read(node('.metadata-dialog') + '.textContent.includes("Public archive")'))
        await click('.metadata-dialog form button[type=button]')
        await wait(node('button[aria-label="Действия · North — Sky"]'))
        assert.equal((await read(info)).manual, 'raw')
        await click('.metadata-dialog header button')
        await wait('!' + node('.metadata-dialog'))
        await click('.nav-item[aria-label="Настройки"]')
        await click('[data-category="metadata"]')
        await wait(node('#settings-metadata input[type=checkbox]'))
        assert.equal(await read('document.querySelectorAll("#settings-metadata input[type=checkbox]").length'), 10)
        await click('#settings-metadata input[type=checkbox]')
        await wait('window.lumen.settings().then(value => !value.metadata.automatic)')
        assert.equal(requests, 0)
        const status = await read('window.lumen.metadataBatch("start")')
        assert.equal(status.total, 1)
        await wait('window.lumen.metadataBatch("status").then(value => !value.running && value.done === 1)')
        assert.equal(requests, 1)
        assert.equal((await read(info)).manual, 'raw')
        await read('window.lumen.metadataEdit(' + key + ', "auto")')
        assert.equal((await read(info)).current.artist, 'North')
      }
      console.log(restart ? 'PASS · Metadata restart, favorites, dialog, restore and settings' :
        'PASS · Metadata automatic lookup, cache, source isolation, manual change and IPC')
      app.quit()
    } catch (error) {
      console.error(error)
      app.exit(1)
    }
  })
})
await import('../dist/main/index.mjs')
