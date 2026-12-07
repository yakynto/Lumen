import { app, dialog, session } from 'electron'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const profile = process.env.LUMEN_TEST_PROFILE
app.setPath('userData', profile)
const live = process.env.LUMEN_TEST_LIVE === '1'
const root = live ? process.env.LUMEN_TEST_ZAPRET_DIR : join(profile, 'portable')
if (!root) throw new Error('Set LUMEN_TEST_ZAPRET_DIR to an existing local installation.')
if (!live) {
  await mkdir(root)
  for (const dir of ['utils', 'lists', 'bin']) await mkdir(join(root, dir))
  await writeFile(join(root, 'service.bat'), 'set "LOCAL_VERSION=1.10.4"')
  for (const filename of ['general.bat','general (ALT12).bat','regional custom.bat']) await writeFile(join(root, filename), '')
  await writeFile(join(root,'lists','ipset-all.txt'), '')
  await writeFile(join(root,'utils','game_filter.enabled'), 'mode=udp\nudp=3500-3800')
}
app.once('ready', () => {
  if (!live) session.defaultSession.protocol.handle('https', req => {
    if (req.url === 'https://api.github.com/repos/Flowseal/zapret-discord-youtube/releases/latest')
      return Response.json({ tag_name: '1.10.5', draft: false, prerelease: false, published_at: '2026-11-01', body: 'Fixture notes' })
    return new Response('', { status: 503 })
  })
})
app.once('browser-window-created', (_event, window) => {
  window.webContents.once('did-finish-load', async () => {
    const read = script => window.webContents.executeJavaScript(script, true)
    const snapshot = () => read('window.lumen.zapret.snapshot()')
    async function wait(script, timeout = 15000) {
      const start = performance.now()
      while (performance.now() - start < timeout) {
        if (await read('Boolean(' + script + ')')) return
        await delay(80)
      }
      const observed = await read("({page:document.querySelector('h1')?.textContent, visibility:document.visibilityState, notice:document.querySelector('.settings-feedback')?.textContent, busy:document.querySelector('.zap-section')?.ariaBusy})")
      throw new Error('Timed out: ' + script + ' ' + JSON.stringify(observed))
    }
    const button = name => read('Array.from(document.querySelectorAll("button")).find(el => el.textContent.trim() === ' +
      JSON.stringify(name) + ' && !el.disabled).click()')
    const ready = () => wait("document.querySelector('.zap-section[aria-busy=false]')")
    try {
      await wait("document.querySelector('.nav-item[aria-label=\"Настройки\"]')")
      if (live) {
        window.webContents.setAudioMuted(true)
        await read("document.querySelector('.nav-item[aria-label=\"SoundCloud\"]').click()")
        await read("(() => { const input=document.getElementById('provider-search'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Forss Flickermood'); input.dispatchEvent(new Event('input',{bubbles:true})) })()")
        await wait("document.querySelector('.search-track-play:enabled')")
        await read("document.querySelector('.search-track-play').click()")
        await wait("Number(document.querySelector('input[aria-label=\"Позиция воспроизведения\"]').value) > 500", 39000)
      }
      await read("document.querySelector('.nav-item[aria-label=\"Настройки\"]').click()")
      if (!live) {
        window.hide()
        await wait("document.visibilityState === 'hidden'")
      }
      await button('Zapret')
      await ready()
      if (!live) {
        window.show()
        await wait("document.visibilityState === 'visible'")
        await ready()
      }
      const initial = await snapshot()
      assert.equal(initial.prefs.autoCheck, false)
      await assert.rejects(read("window.lumen.zapret.selectProfile('../outside.bat')"))
      await assert.rejects(read("window.lumen.zapret.autoCheck('true')"))
      await assert.rejects(read("window.lumen.zapret.diagnose({widget:'pass',playback:'pass',elapsed:-1})"))
      if (initial.location === 'none') assert.equal(initial.installation, null)
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] })
      await button('Выбрать папку')
      await wait("document.querySelector('.zap-source small')?.textContent === 'Выбрана в Lumen.'")
      const data = await snapshot()
      const profiles = (await readdir(root, { withFileTypes: true })).filter(e => e.isFile() && /\.bat$/i.test(e.name) && !/^service/i.test(e.name))
      assert.equal(data.installation.profiles.length, profiles.length)
      assert.equal(data.installation.version, '1.10.4')
      assert.ok(!JSON.stringify(data).includes(root.replaceAll('\\','\\\\')))
      await button('Режимы')
      assert.equal(await read("document.querySelector('.zap-field select').options.length"), profiles.length + 1)
      await read("(() => { const el=document.querySelector('.zap-field select'); el.selectedIndex=1; el.dispatchEvent(new Event('change',{bubbles:true})) })()")
      await ready()
      assert.ok((await snapshot()).prefs.profile)
      await button('Дополнительные настройки')
      assert.ok(await read("document.querySelector('.zap-section').textContent.includes('Game Filter')"))
      if (!live) {
        assert.deepEqual(data.installation.game, { mode: 'udp', tcp: '1024-65535', udp: '3500-3800' })
        assert.equal(data.installation.ipset, 'any')
        await writeFile(join(root, 'utils', 'game_filter.enabled'), 'mode=tcp\ntcp=4000')
        await button('Обновить статус')
        await wait("document.querySelector('.zap-section').textContent.includes('4000')")
      }
      await button('Обновления')
      await button('Проверить релизы GitHub')
      await ready()
      const release = (await snapshot()).release
      assert.ok(release?.at > 0)
      if (!live) assert.equal(release.version, '1.10.5')
      await read("document.querySelector('.zap-section [role=switch]').click()")
      await ready()
      assert.equal((await snapshot()).prefs.autoCheck, true)
      await button('Диагностика и тестирование')
      await button('Проверить в Lumen')
      await wait("document.querySelector('.zap-report .zap-checks')", 60000)
      const last = (await snapshot()).history[0]
      assert.equal(last.soundcloud.length, 6)
      assert.equal(last.soundcloud.at(-1).status, live ? 'pass' : 'unknown')
      const target = join(profile, 'diagnostic.json')
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target })
      await button('Экспорт отчёта')
      await ready()
      assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), last)
      await button('Журнал событий')
      await button('Очистить')
      await wait("document.querySelector('.zap-dialog[open]')")
      await button('Очистить журнал')
      await ready()
      assert.equal((await snapshot()).events.length, 0)
      await read("Array.from(document.querySelectorAll('.zap-nav button')).find(button => button.textContent.trim() === 'Основные').click()")
      await wait("document.querySelector('.zap-overview')")
      if (process.env.LUMEN_TEST_SCREENSHOT) {
        await delay(250)
        await writeFile(process.env.LUMEN_TEST_SCREENSHOT, (await window.webContents.capturePage()).toPNG())
      }
      await button('Сбросить настройки раздела')
      await button('Сбросить')
      await ready()
      const reset = await snapshot()
      assert.equal(reset.prefs.profile, null)
      assert.equal(reset.prefs.autoCheck, false)
      assert.equal(reset.history.length, 1)
      console.log('PASS · Zapret UI, profiles, settings, updates, diagnostics, export and log', JSON.stringify({
        live, profiles: profiles.length, game: data.installation.game, ipset: data.installation.ipset, reports: data.installation.reports.length,
        fakes: data.installation.fakes.length, system: data.system, release: release.version ?? release.error,
        checks: last.soundcloud.map(r => [r.label, r.status, r.detail]),
      }))
      app.quit()
    } catch (error) { console.error(error); app.exit(1) }
  })
})
await import('../dist/main/index.mjs')
