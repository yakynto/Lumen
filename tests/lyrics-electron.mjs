import { app, dialog, session } from 'electron'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const profile = process.env.LUMEN_TEST_PROFILE
const restart = process.env.LUMEN_TEST_LYRICS_RESTART === '1'
app.setPath('userData', profile)
const title = 'Fixture Lyrics Track'
const artist = 'Fixture Artist'
const album = 'Fixture Album'
const audioPath = join(profile, 'lyrics.wav')
const lrcPath = join(profile, 'personal.lrc')
const txtPath = join(profile, 'personal.txt')
let requests = 0
const requested = Promise.withResolvers()
const allowResponse = Promise.withResolvers()

function audioWithTags() {
  const frames = Buffer.concat([['TIT2', title], ['TPE1', artist], ['TALB', album]].map(([id, value]) => {
    const body = Buffer.from('\x00' + value)
    const frame = Buffer.alloc(10)
    frame.write(id)
    frame.writeUInt32BE(body.length, 4)
    return Buffer.concat([frame, body])
  }))
  const tag = Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00')
  tag[8] = frames.length >> 7
  tag[9] = frames.length & 127
  const id3 = Buffer.alloc(8)
  id3.write('id3 ')
  const tagSize = tag.length + frames.length
  id3.writeUInt32LE(tagSize, 4)
  const samples = Buffer.alloc(8 * 8000 * 2)
  const wav = Buffer.alloc(44)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + samples.length + id3.length + tagSize + tagSize % 2, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(16000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples.length, 40)
  return Buffer.concat([wav, samples, id3, tag, frames, Buffer.alloc(tagSize % 2)])
}

app.once('ready', () => {
  session.defaultSession.protocol.handle('https', async request => {
    const url = new URL(request.url)
    if (url.hostname !== 'lrclib.net') return new Response(null, { status: 404 })
    requests++
    if (url.pathname !== '/api/get' || url.searchParams.get('track_name') !== title ||
        url.searchParams.get('artist_name') !== artist || url.searchParams.get('album_name') !== album ||
        Number(url.searchParams.get('duration')) !== 8) return new Response(null, { status: 400 })
    requested.resolve()
    await allowResponse.promise
    const lines = [{ text: 'Opening fixture', start_ms: 0, words: [
      { text: 'Opening ', start_ms: 0, end_ms: 500 }, { text: 'fixture', start_ms: 500, end_ms: 2000 },
    ] }, { text: 'Second fixture', start_ms: 2000 },
      ...Array.from({ length: 20 }, (_, i) => ({ text: `Upcoming fixture ${i + 1}`, start_ms: 3200 + 130 * i })),
      { text: '', start_ms: 6000 }]
    return Response.json({ trackName: title, artistName: artist, albumName: album, duration: 8,
      instrumental: false, hasWordSync: true, lyricsfile: JSON.stringify({ version: '1.0', lines }) })
  })
})

app.once('browser-window-created', (_event, win) => {
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', async () => {
    const read = script => win.webContents.executeJavaScript(script, true)
    const node = selector => `document.querySelector(${JSON.stringify(selector)})`
    const click = selector => read(node(selector) + '.click()')
    const line = node('.lyrics-lines [aria-current=true]')
    const state = node('[data-lyrics-state]')
    const audio = node('#lumen-local-audio')
    async function wait(condition) {
      for (let i = 0; i < 100; i++) {
        if (await read(`(async () => Boolean(await (${condition})))()`)) return
        await delay(50)
      }
      assert.fail('Lyrics condition did not become true: ' + condition)
    }
    try {
      const trigger = '.player-bar [aria-label="Текст песни"]'
      await wait(node('[data-audio-drop]'))
      const styleButton = style => '.lyrics-style-options [data-panel-style="' + style + '"]'
      if (restart) {
        assert.equal(await read('window.lumen.settings().then(value => value.lyrics.panelStyle)'), 'clean')
        await wait(`${node(trigger)}?.disabled === false`)
        await click(trigger)
        await wait(`${state}?.dataset.lyricsState === 'synced' && ${node('.lyrics-offset output')}?.textContent === '+100 мс'`)
        await wait(`${node('.lyrics-lines')}?.textContent.includes('Personal LRC')`)
        assert.equal(requests, 0)
      } else {
        await writeFile(audioPath, audioWithTags())
        await writeFile(lrcPath, '[00:00.00] Personal LRC')
        await writeFile(txtPath, 'Personal TXT\nSecond line')
        let picked = audioPath
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] })
        await click('[data-import-files]')
        await click('.nav-item[aria-label="Локальная музыка"]')
        const playTrack = `button[aria-label="Воспроизвести · ${title}"]`
        await wait(node(playTrack))
        await click(playTrack)
        await Promise.race([requested.promise, delay(4000).then(() => assert.fail('Automatic lyrics lookup did not start'))])
        await wait(`${node(trigger)}?.disabled === false`)
        await click(trigger)
        await wait(`${node('.lyrics-popover:popover-open')} && ${state}?.dataset.lyricsState === 'searching'`)
        allowResponse.resolve()
        await wait(`${line}?.textContent === 'Opening fixture'`)
        assert.equal(requests, 1)
        await click('.player-bar .play-key')
        await wait(`${audio}?.paused`)
        await read(`${audio}.currentTime = .75`)
        await wait(`${node('[data-lyrics-word="current"]')}?.textContent === 'fixture'`)
        const reader = node('.lyrics-lines')
        await read(`${reader}.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 100 })); ${reader}.scrollTop = 140`)
        await read(`${audio}.currentTime = 3`)
        await wait(`${line}?.textContent === 'Second fixture'`)
        assert.equal(await read(`${reader}.scrollTop`), 140)
        await click('.lyrics-follow button')
        await wait(`${reader}.scrollTop < 50`)
        await click('.lyrics-line')
        await wait(`${audio}.currentTime < .2 && ${line}?.textContent === 'Opening fixture'`)
        await click('.nav-item[aria-label="Настройки"]')
        await click('[data-category="effects"]')
        await click('[data-preset="Midnight"]')
        await click('[data-category="lyrics"]')
        await wait(node(styleButton('glass') + '[aria-pressed=true]'))
        assert.equal(await read("document.querySelectorAll('.lyrics-style-preview').length"), 2)
        await click('#enter-fullscreen')
        await wait(node('.full-player:not(.full-player-closing) .full-lyrics-tools'))
        const fullButton = '.full-player .full-lyrics-tools [aria-label="Текст песни"]'
        const nativePlay = node('.full-player .full-stage .play-key')
        const geometry = () => read(`${nativePlay}.getBoundingClientRect().toJSON()`)
        await wait(`${nativePlay}?.getBoundingClientRect().width > 0`)
        await delay(250)
        const before = await geometry()
        await click(fullButton)
        await wait(`${node('.full-player [data-layout-part=lyrics]')} && ${node('.full-player .lyrics-lines [aria-current=true]')}`)
        assert.equal(await read(`${node('.full-player [data-layout-part=cover]')}.getBoundingClientRect().right <
          ${node('.full-player [data-layout-part=lyrics]')}.getBoundingClientRect().left`), true)
        if (process.env.LUMEN_TEST_LYRICS_SCREENSHOT) {
          await delay(400)
          await writeFile(process.env.LUMEN_TEST_LYRICS_SCREENSHOT, (await win.webContents.capturePage()).toPNG())
        }
        const panel = node('.full-player .lyrics-full-panel')
        const pane = node('.full-player .lyrics-lines')
        await delay(400)
        await read(`window.savedPane = ${pane}; window.savedPane.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 100 })); window.savedPane.scrollTop = 90`)
        await delay(100)
        const measure = () => read(`[${panel}, ${pane}, ${node('.full-player .lyrics-tools')}, ${node('.full-player .feature-cover')}].map(el => el.getBoundingClientRect().toJSON()).concat(${pane}.scrollTop)`)
        const glass = await measure()
        assert.ok(glass.at(-1) > 0)
        assert.match(await read(`getComputedStyle(${panel}).backdropFilter`), /blur/)
        await click(styleButton('clean'))
        await wait(`${panel}.dataset.panelStyle === 'clean' && getComputedStyle(${panel}).backdropFilter === 'none'`)
        assert.deepEqual(await read(`((s) => [s.backgroundColor, s.backgroundImage, s.borderTopColor, s.boxShadow, getComputedStyle(${panel}, '::before').opacity])(getComputedStyle(${panel}))`),
          ['rgba(0, 0, 0, 0)', 'none', 'rgba(0, 0, 0, 0)', 'none', '0'])
        if (process.env.LUMEN_TEST_LYRICS_SCREENSHOT) {
          await writeFile(process.env.LUMEN_TEST_LYRICS_SCREENSHOT.replace('.png', '-clean.png'), (await win.webContents.capturePage()).toPNG())
        }
        assert.equal(await read(`window.savedPane === ${pane}`), true)
        assert.deepEqual(await measure(), glass)
        await click(styleButton('glass'))
        await wait(`${panel}.dataset.panelStyle === 'glass' && getComputedStyle(${panel}, '::before').opacity === '1'`)
        assert.deepEqual(await measure(), glass)
        console.log('PASS · Glass and Clean keep the same reader, scroll, cover and controls')
        // Exercise the real CSS grid and container queries at desktop and compact sizes.
        const debug = win.webContents.debugger
        debug.attach('1.3')
        try {
          for (const [width, height] of [[1340, 800], [900, 610], [680, 490], [580, 830], [440, 340]]) {
            await debug.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
            await wait(`innerWidth === ${width} && innerHeight === ${height}`)
            await read('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
            const boxes = await read(`(() => {
              const rect = selector => document.querySelector('.full-player ' + selector).getBoundingClientRect().toJSON()
              return {
                viewFits: [...document.querySelectorAll('.full-player .lyrics-view, .full-player .lyrics-lines')]
                  .every(el => el.scrollWidth <= el.clientWidth || getComputedStyle(el).overflowX === 'visible'),
                cover: rect('.feature-cover'), panel: rect('.lyrics-full-panel'), lines: rect('.lyrics-lines'),
                like: rect('.full-favorite'), title: rect('.full-track-title'), rail: rect('[data-layout-part=progress]'),
                end: rect('[data-layout-part=duration] span'), speed: rect('.speed-trigger'),
                queue: rect('.full-queue-toggle'), volume: rect('.volume'), tools: rect('.lyrics-tools')
              }
            })()`)
            const { cover, panel, lines, like, title: heading, rail, end, speed, queue, volume, tools } = boxes
            const size = width + '×' + height
            assert.ok(width < 620 ? queue.bottom < panel.top && cover.bottom < panel.top : cover.right < panel.left, size)
            assert.ok(boxes.viewFits && panel.right <= width && panel.bottom <= height && tools.height < 55, size)
            assert.ok(lines.height > (height < 400 ? 40 : 200), size)
            assert.ok(heading.right < like.left && Math.abs(heading.left - rail.left) < 1, size)
            assert.ok(Math.abs(rail.right - end.right) < 1, size)
            assert.ok(Math.abs(speed.y - queue.y) < 1 && Math.abs(volume.y - speed.y) < 1, size)
            assert.ok(volume.right < speed.left && speed.right < queue.left && queue.bottom <= height, size)
          }
        } finally {
          await debug.sendCommand('Emulation.clearDeviceMetricsOverride')
          debug.detach()
        }
        for (const toggle of ['.full-player .full-favorite', '.full-player .volume button']) {
          await click(toggle)
          await wait(`${node(toggle)}.getAttribute('aria-pressed') === 'true'`)
          await click(toggle)
          await wait(`${node(toggle)}.getAttribute('aria-pressed') === 'false'`)
        }
        await click('.full-player .full-queue-toggle')
        await wait(`${node('#full-queue')}?.getBoundingClientRect().height > 0`)
        await click('.full-player .full-queue-toggle')
        await wait(`${node('#full-queue')}?.hidden`)
        await click('.full-player .speed-trigger')
        await wait(node('.speed-popover:popover-open'))
        await read(`${node('.speed-popover:popover-open')}.hidePopover()`)
        assert.equal(await read(`${audio}.paused && ${audio}.currentTime < .2`), true)
        await click('.full-player [aria-label="Только текст песни"]')
        await wait(`${node('.full-player[data-lyrics-only]')} && ${node('.full-player [data-layout-part=cover]')}?.hidden`)
        await wait(`${node('.full-player .lyrics-full-panel')}.getBoundingClientRect().top >=
          ${node('.full-player .full-header')}.getBoundingClientRect().bottom`)
        await click('.full-player [aria-label="Показать обложку"]')
        await wait(`!${node('.full-player [data-layout-part=cover]')}?.hidden`)
        await click('#edit-fullscreen-layout')
        await wait(node('.layout-inspector [aria-label="Выбрать или вернуть элемент"]') + ' || ' + node('.layout-inspector'))
        await read(`(() => {
          const element = [...document.querySelectorAll('.layout-inspector select')].find(item => [...item.options].some(option => option.value === 'lyrics'));
          element.value = 'lyrics'; element.dispatchEvent(new Event('change', { bubbles: true }));
        })()`)
        await wait(`${node('.layout-canvas [data-layout-part=lyrics]')}?.dataset.selected`)
        await wait(`${node('.layout-properties')}?.textContent.includes('Цвет остальных строк') && ${node('.layout-properties')}?.textContent.includes('Межстрочное расстояние')`)
        await click('.layout-toolbar [aria-label="Отмена"]')
        await wait(node(fullButton))
        await click(fullButton)
        await wait(`${nativePlay}?.getBoundingClientRect().width > 0`)
        await delay(250)
        assert.deepEqual(await geometry(), before)
        await click('.full-player #exit-fullscreen')
        await wait(`!${node('.full-player')}`)
        await click(trigger)
        await read(`${audio}.currentTime = 0.4`)
        await wait(`${line}?.textContent === 'Opening fixture'`)
        await click('.player-bar .speed-trigger')
        await read("[...document.querySelectorAll('.speed-stops button')].find(button => button.textContent === '2×').click()")
        await wait(`${audio}.playbackRate === 2`)
        await read(`${node('.speed-popover')}.hidePopover()`)
        await click('.player-bar [aria-label="Повтор · выключен"]')
        await read(`window.previousLyricsAudio = ${audio}; ${audio}.currentTime = 7.5`)
        await wait(`!${line}`)
        await click('.player-bar .play-key')
        await wait(`${audio} !== window.previousLyricsAudio && ${line}?.textContent === 'Opening fixture'`)
        assert.equal(requests, 1)
        await click('.player-bar .play-key')
        picked = txtPath
        await click('.lyrics-popover .lyrics-actions > button')
        await wait(`${state}?.dataset.lyricsState === 'plain' && ${node('.lyrics-plain')}?.textContent.includes('Personal TXT')`)
        picked = lrcPath
        await click('.lyrics-popover .lyrics-actions > button')
        await wait(`${line}?.textContent === 'Personal LRC'`)
        await click('.lyrics-offset [aria-label="Текст позже на 100 мс"]')
        await wait(`${node('.lyrics-offset output')}?.textContent === '+100 мс'`)
        assert.equal(requests, 1)
        await click('.nav-item[aria-label="Настройки"]')
        await click('[data-category="lyrics"]')
        await wait(node('#settings-lyrics input[type=checkbox]'))
        await click('#settings-lyrics input[type=checkbox]')
        await wait("window.lumen.settings().then(value => !value.lyrics.autoSearch)")
        await read(`(() => {
          const settings = document.querySelector('#settings-lyrics');
          const control = label => [...settings.querySelectorAll('label.settings-row')].find(row => row.textContent.includes(label));
          control('Автоматическая прокрутка').querySelector('input').click();
          const select = control('Подсветка').querySelector('select');
          select.value = 'line'; select.dispatchEvent(new Event('change', { bubbles: true }));
          for (const [label, value] of [['Размер шрифта', 34], ['Жирность шрифта', 750], ['Межстрочное расстояние', 1.65], ['Приглушение', 43]]) {
            const input = control(label).querySelector('input'); input.focus(); input.value = String(value); input.blur();
          }
        })()`)
        await wait("window.lumen.settings().then(value => value.lyrics.dim === 43)")
        const typography = ({ autoSearch, autoScroll, wordSync, fontSize, weight, lineHeight, dim }) =>
          ({ autoSearch, autoScroll, wordSync, fontSize, weight, lineHeight, dim })
        assert.deepEqual(typography((await read('window.lumen.settings()')).lyrics), {
          autoSearch: false, autoScroll: false, wordSync: false, fontSize: 34, weight: 750, lineHeight: 1.65, dim: 43,
        })
        const providers = '.lyrics-provider-list'
        await wait(node(providers + ' [aria-label="LRCLIB"]'))
        await click(providers + ' [aria-label="LRCLIB"]')
        await wait("window.lumen.settings().then(value => value.lyrics.disabledSources.includes('lrclib'))")
        await read(`${node(providers + ' [aria-label="Переместить источник LRCLIB"]')}.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowUp' }))`)
        await wait("window.lumen.settings().then(value => value.lyrics.sourceOrder[1] === 'lrclib')")
        await read("[...document.querySelectorAll('#settings-lyrics button')].find(button => button.textContent.includes('Очистить кэш поиска')).click()")
        await wait("document.querySelector('#settings-lyrics').textContent.includes('Кэш поиска очищен.')")
        await read("[...document.querySelectorAll('#settings-lyrics button')].find(button => button.textContent.includes('Сбросить параметры текста')).click()")
        await wait("window.lumen.settings().then(value => value.lyrics.autoSearch)")
        const reset = (await read('window.lumen.settings()')).lyrics
        assert.deepEqual(typography(reset), {
          autoSearch: true, autoScroll: true, wordSync: true, fontSize: 28, weight: 650, lineHeight: 1.35, dim: 52,
        })
        assert.equal(reset.panelStyle, 'glass')
        await click(styleButton('clean'))
        await wait("window.lumen.settings().then(value => value.lyrics.panelStyle === 'clean')")
        assert.deepEqual(reset.disabledSources, [])
        assert.deepEqual(reset.sourceOrder, ['embedded', 'sidecar', 'lrclib', 'openhymnal', 'wikisource'])
      }
      console.log(restart ? 'PASS · Lyrics import and offset restored' : 'PASS · Lyrics lookup, karaoke, seek, scroll, fullscreen, Layout, settings, TXT/LRC and offset')
      app.quit()
    } catch (error) {
      console.error(error)
      app.exit(1)
    }
  })
})

await import('../dist/main/index.mjs')
