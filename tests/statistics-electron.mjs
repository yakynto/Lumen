import { app, dialog, session } from 'electron'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { copyFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'

app.setPath('userData', process.env.LUMEN_TEST_PROFILE)
app.once('ready', () => {
  const sdk = readFileSync(new URL('./fixtures/widget-api.js', import.meta.url), 'utf8')
  session.defaultSession.protocol.handle('https', request => request.url === 'https://w.soundcloud.com/player/api.js'
    ? new Response(sdk, { headers: { 'Content-Type': 'text/javascript' } })
    : new Response('<!doctype html><title>Widget fixture</title>'))
})

app.once('browser-window-created', (_event, win) => {
  const contents = win.webContents
  contents.setBackgroundThrottling(false)
  contents.once('did-finish-load', async () => {
    const read = script => contents.executeJavaScript(script, true)
    const click = selector => read('document.querySelector(' + JSON.stringify(selector) + ').click()')
    const nav = label => click('.nav-item[aria-label="' + label + '"]')
    const report = () => read("window.lumen.statistics('all')")
    async function wait(script) {
      for (let i = 0; i < 160; i++) {
        if (await read('(async () => Boolean(await (' + script + ')))()')) return
        await delay(50)
      }
      assert.fail('Expected statistics condition: ' + script)
    }

    try {
      await wait("document.querySelector('[data-audio-drop]')")
      if (process.env.LUMEN_TEST_STATISTICS === 'restart') {
        const previous = await report()
        assert.ok(previous.metrics.ms >= 5000 && previous.metrics.plays >= 2)
        assert.equal(await read("!!document.querySelector('.nav-item[aria-label=\"История\"]')"), false)
        const dates = [1, 10, 45, 130, 420].map(days => {
          const date = new Date()
          date.setDate(date.getDate() - days)
          return date
        })
        const track = (await read('window.lumen.library()')).tracks.find(row => row.providerId === 'local')
        const db = new DatabaseSync(join(app.getPath('userData'), 'library.sqlite'))
        try {
          const insert = db.prepare('INSERT INTO listening_history(provider_id,track_id,listened_at) VALUES (?,?,?)')
          for (const date of dates) insert.run(track.providerId, track.trackId, date.getTime())
        } finally { db.close() }
        await read("window.dispatchEvent(new Event('focus'))")
        await read(`[...document.querySelectorAll('.home-section')].find(section =>
          section.querySelector('h2')?.textContent === 'Недавно прослушанные').querySelector('.section-heading button').click()`)
        await wait("document.activeElement?.id === 'statistics-history-heading'")
        assert.equal(await read("document.querySelector('.statistics-periods [aria-pressed=true]').textContent"), 'Всё время')
        const timestamp = date => '.history-row time[datetime="' + date.toISOString() + '"]'
        await wait("document.querySelector(" + JSON.stringify(timestamp(dates[4])) + ")")
        for (const [index, date] of dates.entries()) {
          await click(`.statistics-periods button:nth-child(${index + 1})`)
          assert.equal(await read("!!document.querySelector(" + JSON.stringify(timestamp(date)) + ")"), true)
          if (dates[index + 1]) assert.equal(await read("!!document.querySelector(" + JSON.stringify(timestamp(dates[index + 1])) + ")"), false)
        }
        await read(`document.querySelector(${JSON.stringify(timestamp(dates[4]))}).closest('.history-row')
          .querySelector('[aria-label^="Убрать запись"]').click()`)
        await wait("!document.querySelector(" + JSON.stringify(timestamp(dates[4])) + ")")
        assert.equal((await read('window.lumen.library()')).history.some(row => row.listenedAt === dates[4].getTime()), false)
        assert.deepEqual(await report(), previous)
        await wait("document.documentElement.hasAttribute('data-theme-photo') && document.querySelector('.statistics-bar span')")
        assert.equal(await read(`(() => {
          const history = document.querySelector('.statistics-history').getBoundingClientRect()
          const leaders = document.querySelector('.statistics-leaders').getBoundingClientRect()
          const rankings = document.querySelector('.statistics-rankings > :last-child').getBoundingClientRect()
          return history.top >= leaders.bottom && history.right <= rankings.left
        })()`), true)
        await click('.history-row .track-menu-anchor button')
        await wait("document.querySelector('.track-menu[aria-label=\"Действия с треком\"]')")
        await read("document.querySelector('.track-menu').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
        assert.match(await read("getComputedStyle(document.querySelector('.statistics-card')).backgroundColor"), /\/ 0\)$|^rgba\(0, 0, 0, 0\)$/)
        assert.match(await read("getComputedStyle(document.querySelector('.statistics-history')).backgroundColor"), /\/ 0\)$|^rgba\(0, 0, 0, 0\)$/)
        const barColor = () => read("getComputedStyle(document.querySelector('.statistics-bar span')).backgroundColor")
        const before = await barColor()
        await read("for (const token of ['--progress','--active']) document.documentElement.style.setProperty(token, '#d2a96e')")
        assert.notEqual(await barColor(), before)
        const size = { width: 680, height: 540 }
        contents.enableDeviceEmulation({ screenPosition: 'desktop', screenSize: size, viewSize: size,
          viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 0, scale: 1 })
        assert.equal(await read("document.querySelector('main').scrollWidth === document.querySelector('main').clientWidth"), true)
        contents.disableDeviceEmulation()
        const original = await read('window.lumen.library()')
        const settings = await read('window.lumen.settings()')
        await nav('Настройки')
        await read("document.querySelector('[data-category=statistics]').click()")
        const reset = `[...document.querySelectorAll('#settings-statistics button')].find(button => button.textContent === 'Сбросить статистику')`
        await read('window.confirm = () => false; ' + reset + '.click()')
        assert.deepEqual(await report(), previous)
        await read('window.confirm = message => message.includes("без возможности восстановления"); ' + reset + '.click()')
        await wait("document.body.textContent.includes('Статистика прослушиваний сброшена.')")
        const empty = await report()
        assert.ok(Object.values(empty.metrics).every(value => value === 0))
        assert.deepEqual(empty.outcomes, { completed: 0, known: 0, skips: 0 })
        for (const key of ['days', 'tracks', 'artists', 'genres', 'skipped', 'sources']) assert.deepEqual(empty[key], [])
        const library = await read('window.lumen.library()')
        assert.deepEqual(library.history, original.history)
        assert.deepEqual(library.playlists, original.playlists)
        assert.deepEqual(library.tracks, original.tracks)
        assert.deepEqual(await read('window.lumen.settings()'), settings)
        await nav('Статистика')
        await wait("document.querySelector('.statistics-page .empty')?.textContent.includes('прослушиваний нет')")
        assert.deepEqual(await read("[...document.querySelectorAll('.statistics-comparison')].map(node => node.textContent)"), Array(8).fill('0%'))
        assert.ok(await read("!!document.querySelector('.history-row')"))
        console.log('PASS · embedded history, five periods, removing a record, custom theme, compact view and independent reset')
        app.quit()
        return
      }

      await nav('Статистика')
      await wait("document.querySelector('.statistics-page .empty')?.textContent.includes('прослушиваний нет')")
      assert.equal((await report()).metrics.plays, 0)
      assert.equal(await read("window.lumen.statistics('invalid').then(() => false, () => true)"), true)
      assert.equal(await read("window.lumen.recordListening({}).then(() => false, () => true)"), true)
      const wav = join(app.getPath('userData'), 'Codec wav.wav')
      await copyFile(fileURLToPath(new URL('./fixtures/codecs/tone.wav', import.meta.url)), wav)
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [wav] })
      const link = 'https://soundcloud.com/forss/statistics'
      const sound = { id: 91, title: 'Statistics SoundCloud', user: { username: 'Forss' }, genre: 'Ambient',
        duration: 4000, artwork_url: null, permalink_url: link }
      await read(`(async () => {
        await window.lumen.importFiles()
        await window.lumen.importSoundCloud(${JSON.stringify(link)}, [${JSON.stringify(sound)}])
        const { tracks } = await window.lumen.library()
        await window.lumen.updateLibrary({ kind: 'favorite', track: tracks[0], value: true })
        await window.lumen.updateLibrary({ kind: 'createPlaylist', name: 'Keep statistics test playlist' })
        window.dispatchEvent(new Event('focus'))
      })()`)
      await nav('Локальная музыка')
      await wait("document.querySelector('.track-identity[title=\"Codec wav\"]')")
      await read(`document.querySelector('.track-identity[title="Codec wav"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`)
      await wait("(await window.lumen.statistics('all')).outcomes.completed === 1")
      const local = (await report()).tracks[0]
      assert.equal(local.providerId, 'local')
      assert.equal(local.plays, 1)
      const localDuration = (await read('window.lumen.library()')).tracks.find(track => track.providerId === 'local').durationMs
      assert.ok(local.ms >= .9 * localDuration && local.ms <= localDuration + 25, JSON.stringify(local))

      await nav('SoundCloud')
      await wait("document.querySelector('.track-identity[title=\"Statistics SoundCloud\"]')")
      await read(`document.querySelector('.track-identity[title="Statistics SoundCloud"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`)
      await wait("Number(document.querySelector('.player-bar .progress input')?.value) >= 500")
      await click('.player-bar .play-key')
      await wait("navigator.mediaSession.playbackState === 'paused'")
      await delay(1250)
      assert.equal((await report()).metrics.plays, 1)
      await click('.player-bar .play-key')
      await wait("(await window.lumen.statistics('all')).outcomes.completed === 2")
      const both = await report()
      assert.equal(both.metrics.plays, 2)
      assert.equal(both.outcomes.skips, 0)
      assert.ok(both.tracks.find(track => track.providerId === 'soundcloud').ms >= 3600)
      assert.deepEqual(both.sources.map(source => source.name), ['local', 'soundcloud'])
      assert.ok(both.genres.some(genre => genre.name === 'Ambient'))

      const week = await read("window.lumen.statistics('week')")
      const today = week.days.find(day => day.day === week.range.through)
      const fixture = new DatabaseSync(join(app.getPath('userData'), 'library.sqlite'))
      fixture.prepare('INSERT INTO statistics_hours(session_id,day,hour,ms) SELECT id,?,12,90000 FROM statistics_sessions LIMIT 1')
        .run(week.range.from)
      fixture.close()
      await nav('Главная')
      await wait("document.querySelector('.home-activity-chart') && document.querySelector('.home-resume')")
      const number = new Intl.NumberFormat('ru-RU')
      const activityValues = () => read("Array.from(document.querySelectorAll('.home-activity-summary dd'), node => node.textContent)")
      const todayValues = [number.format(Math.round((today?.ms ?? 0) / 60_000)), number.format(today?.plays ?? 0)]
      assert.deepEqual(await activityValues(), todayValues)
      assert.deepEqual(await read("Array.from(document.querySelector('.home-activity-body').children, node => node.className)"),
        ['home-activity-summary', 'home-activity-track', 'home-activity-chart'])
      const leader = week.dayTracks.find(track => track.day === week.range.through)
      const trackTitle = () => read("document.querySelector('.home-activity-track-copy strong').textContent")
      assert.equal(await trackTitle(), leader.title)
      assert.equal(await read("document.querySelectorAll('.home-activity-chart li').length"), 7)
      const chosenDate = () => read("document.querySelector('.home-activity-summary time').dateTime")
      assert.equal(await chosenDate(), week.range.through)
      const activityBounds = () => read("['.home-activity', '.home-activity-chart'].map(selector => document.querySelector(selector).getBoundingClientRect().toJSON())")
      const bounds = await activityBounds()
      await click('.home-activity-chart li:first-child button > span:last-child')
      assert.equal(await chosenDate(), week.range.from)
      assert.deepEqual(await activityValues(), ['2', '0'])
      assert.equal(await trackTitle(), 'Нет прослушиваний')
      assert.equal(await read("document.querySelector('.home-activity-track-cover').disabled"), true)
      assert.equal(await read("document.querySelector('.home-activity-chart li:first-child button').getAttribute('aria-pressed')"), 'true')
      assert.equal((await read("window.lumen.statistics('week')")).days.find(day => day.day === week.range.from).ms, 90_000)
      await click('.home-activity-chart li:nth-child(2) button')
      assert.deepEqual(await activityValues(), ['0', '0'])
      await click('.home-activity-chart li:last-child button')
      assert.deepEqual(await activityValues(), todayValues)
      assert.equal(await trackTitle(), leader.title)
      assert.deepEqual(await activityBounds(), bounds)
      const cleanup = new DatabaseSync(join(app.getPath('userData'), 'library.sqlite'))
      cleanup.prepare('DELETE FROM statistics_hours WHERE day=? AND hour=12').run(week.range.from)
      cleanup.close()
      const layout = () => read(`(() => {
        const resume = document.querySelector('.home-resume').getBoundingClientRect()
        const activity = document.querySelector('.home-activity').getBoundingClientRect()
        const player = document.querySelector('.player-bar').getBoundingClientRect()
        const center = document.querySelector('.player-center').getBoundingClientRect()
        const main = document.querySelector('.main-view')
        return { paired: Math.abs(resume.height - activity.height) < 1 && resume.right < activity.left,
          stacked: resume.bottom < activity.top, fits: main.scrollWidth === main.clientWidth,
          centered: Math.abs((center.left + center.right - player.left - player.right) / 2) < 1 }
      })()`)
      const screenshot = async suffix => {
        if (process.env.LUMEN_TEST_SCREENSHOT) {
          await read('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
          await writeFile(process.env.LUMEN_TEST_SCREENSHOT + suffix, (await contents.capturePage()).toPNG())
        }
      }
      assert.deepEqual(await layout(), { paired: true, stacked: false, fits: true, centered: true })
      const chartLayout = () => read(`(() => {
        const chart = document.querySelector('.home-activity-chart')
        const body = chart.parentElement.getBoundingClientRect()
        const sections = [...chart.parentElement.children].map(node => node.getBoundingClientRect())
        const bars = Array.from(chart.querySelectorAll('.home-activity-bar'), node => node.getBoundingClientRect())
        return {
          gaps: bars.slice(1).map((bar, i) => bar.left - bars[i].right),
          barWidth: bars[0].width,
          inset: body.right - chart.getBoundingClientRect().right,
          summaryInset: sections[0].left - body.left,
          oneRow: sections.every((section, i) => Math.abs(section.top + section.height / 2 - sections[0].top - sections[0].height / 2) < 1 &&
            (i === 0 || section.left >= sections[i - 1].right)),
        }
      })()`)
      const reference = await chartLayout()
      assert.equal(reference.inset, 0)
      assert.equal(reference.summaryInset, 0)
      win.setSize(1680, 900)
      await wait('innerWidth >= 1600')
      const wide = await chartLayout()
      assert.equal(wide.oneRow, true)
      assert.deepEqual(wide.gaps, Array(6).fill(6))
      assert.ok(wide.barWidth > 17 && wide.barWidth >= reference.barWidth)
      assert.deepEqual(await read(`(() => {
        const activity = document.querySelector('.home-activity')
        const cover = activity.querySelector('.home-activity-track-cover').getBoundingClientRect()
        return [cover.width, cover.height, ...['h2', '.home-activity-totals dd', '.home-activity-track-copy strong',
          '.home-activity-chart button', '.home-activity-heading button'].map(selector =>
            getComputedStyle(activity.querySelector(selector)).fontSize)]
      })()`), [44, 44, '20px', '28px', '14px', '11px', '13px'])
      await screenshot('-home.png')
      win.setSize(680, 600)
      await wait('innerWidth <= 700')
      assert.deepEqual(await layout(), { paired: false, stacked: true, fits: true, centered: true })
      const narrow = await chartLayout()
      assert.equal(narrow.inset, 0)
      assert.equal(narrow.summaryInset, 0)
      assert.ok(narrow.gaps.every(gap => gap === narrow.gaps[0]))
      await screenshot('-home-narrow.png')
      contents.setZoomFactor(1.25)
      await wait('innerWidth < 600')
      assert.deepEqual(await layout(), { paired: false, stacked: true, fits: true, centered: true })
      assert.equal(await read(`document.querySelector('.brand').getBoundingClientRect().right <
        document.querySelector('.title-search').getBoundingClientRect().left`), true)
      contents.setZoomFactor(1)
      win.setSize(1320, 820)
      await click('.home-activity-track-cover')
      await wait("navigator.mediaSession.playbackState === 'playing'")
      assert.equal(await read("navigator.mediaSession.metadata.title"), leader.title)
      await click('.player-bar .play-key')
      await click('.home-activity-heading button')
      await wait("document.querySelector('.statistics-ring')")
      assert.equal(await read("document.querySelector('.statistics-metrics dd').textContent"), '0')
      assert.ok(await read("[...document.querySelectorAll('.statistics-ranking-values small')].some(node => node.textContent === '0 мин')"))
      for (const [index, period] of ['week','month','quarter','year','all'].entries()) {
        await click(`.statistics-periods button:nth-child(${index + 1})`)
        await wait("document.querySelector('.statistics-ring')")
        assert.equal(await read("document.querySelectorAll('.statistics-comparison').length"), period === 'all' ? 0 : 8)
      }
      contents.debugger.attach('1.3')
      try {
        const main = "document.querySelector('.main-view')"
        for (const index of [0, 1]) {
          const field = "document.querySelectorAll('.statistics-controls select')[" + index + "]"
          await read(field + ".scrollIntoView({block:'center', behavior:'instant'})")
          await delay(200)
          const before = await read(main + '.scrollTop')
          const value = await read(field + '.value')
          const rect = await read(field + '.getBoundingClientRect().toJSON()')
          await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseWheel',
            x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2), deltaX: 0, deltaY: 120 })
          await wait(main + '.scrollTop > ' + before + ' && ' + main + '.scrollTop < ' + (before + 110))
          await wait(main + '.scrollTop >= ' + (before + 115))
          assert.equal(await read(field + '.value'), value)
        }
        await read(main + '.scrollTop = 0')
        console.log('PASS · Smooth wheel over both activity selectors preserves their values')
      } finally { contents.debugger.detach() }
      await read(`(() => {
        const select = document.querySelector('.statistics-controls select')
        select.value = 'month'
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      await wait("document.querySelectorAll('.statistics-bars:first-of-type button').length <= 24")
      await click('.statistics-bar')
      await wait("document.querySelector('.statistics-chart-detail span').textContent.includes('Прослушивания:')")
      if (process.env.LUMEN_TEST_SCREENSHOT) {
        await writeFile(process.env.LUMEN_TEST_SCREENSHOT + '-statistics.png', (await contents.capturePage()).toPNG())
      }
      await click('.statistics-ranking button[aria-label="Воспроизвести · Codec wav"]')
      await wait("document.querySelector('#lumen-local-audio')?.currentTime > .1")

      await read(`(async () => {
        const canvas = new OffscreenCanvas(64, 64)
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#224477'
        ctx.fillRect(0, 0, 64, 64)
        const image = await window.lumen.stageThemeImage(new Uint8Array(await (await canvas.convertToBlob({type:'image/jpeg'})).arrayBuffer()),
          new Uint8Array(ctx.getImageData(0,0,64,64).data))
        await window.lumen.saveCustomTheme(null, { name: 'Statistics test theme', imageHash: image.hash, accent: null,
          photo: { enabled: true, blur: 8, darken: 20, transparency: 15, panels: 100, saturation: 100, scale: 100, x: 50, y: 50 } })
        window.dispatchEvent(new Event('focus'))
      })()`)
      console.log('PASS · real local WAV, SoundCloud adapter, periods, charts and playback from rankings')
      // Exit without the normal shutdown handshake to check persisted checkpoints on restart.
      app.exit(0)
    } catch (error) {
      console.error(error)
      console.error(await report().catch(() => null))
      console.error(await read("({ phase: navigator.mediaSession.playbackState, name: navigator.mediaSession.metadata?.title, time: document.querySelector('.player-bar .progress input')?.value })").catch(() => null))
      app.exit(1)
    }
  })
})

await import('../dist/main/index.mjs')
