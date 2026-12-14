import { app, dialog } from 'electron'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, writeFile, unlink } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

const profile = process.env.LUMEN_TEST_PROFILE
const fixtures = process.env.LUMEN_VIDEO_FIXTURES
app.setPath('userData', profile)
app.once('browser-window-created', (_, win) => {
  const page = win.webContents
  page.once('did-finish-load', async () => {
    const read = s => page.executeJavaScript(s, true)
    const q = s => 'document.querySelector(' + JSON.stringify(s) + ')'
    const click = s => read(q(s) + '.click()')
    const wait = async s => {
      for (let i = 0; i < 130; ++i) {
        if (await read('Boolean(' + s + ')')) return
        await delay(50)
      }
      throw Error(s + ' ' + await read("document.querySelector('.playlist-import-error')?.textContent"))
    }
    const change = (s, value) => read(`(() => {
      const el = ${q(s)}
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${JSON.stringify(value)})
      el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input', { bubbles:true }))
    })()`)
    const current = q('#lumen-wallpaper video')
    const form = '.custom-theme-editor'
    const archive = join(profile, 'clip.lumentheme')
    try {
      await wait(q('.nav-item[aria-label="Настройки"]'))
      if (process.env.LUMEN_TEST_VIDEO_RESTART) {
        await wait(current + '?.currentTime > .1')
        assert.equal(await read(current + '.playbackRate'), 1.25)
        console.log('PASS · Video and settings restored')
        app.quit()
        return
      }
      await click('.nav-item[aria-label="Настройки"]')
      await wait(q('[data-category="appearance"]'))
      await click('[data-category="appearance"]')
      await click('.custom-theme-create')
      await wait(q(form))
      await change(form + ' input.select', 'Video test')
      await click('.theme-background-types button:last-child')
      page.debugger.attach('1.3')
      const pick = async file => {
        const { root } = await page.debugger.sendCommand('DOM.getDocument')
        const { nodeId } = await page.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: form + ' input[type=file]' })
        await page.debugger.sendCommand('DOM.setFileInputFiles', { files: [file], nodeId })
      }
      await writeFile(join(profile, 'bad.mp4'), Buffer.alloc(60))
      await pick(join(profile, 'bad.mp4'))
      await wait(q('.playlist-import-error'))
      for (const kind of ['gif', 'webp', 'webm', 'mov', 'mp4']) {
        await pick(join(fixtures, 'test.' + kind))
        const animation = ['gif','webp'].includes(kind)
        const surface = q('.theme-preview-app ' + (animation ? 'canvas.theme-video' : 'video.theme-video'))
        await wait(q('.custom-theme-drop small') + '.textContent.startsWith("' + kind.toUpperCase() + ' ") && ' + surface)
        if (!animation) await wait(surface + '.currentTime > .1 && ' + surface + '.muted && ' + surface + '.loop && !' + surface + '.controls')
        else {
          const first = await read(surface + '.toDataURL()')
          await delay(320)
          assert.notEqual(await read(surface + '.toDataURL()'), first)
        }
        console.log('PASS ·', kind)
      }
      page.debugger.detach()
      const settings = '.custom-theme-drop + fieldset'
      await change(settings + ' select', 'both')
      await change(settings + ' input[type=range]', '1.25')
      await change('.custom-interface-colors select', 'dynamic')
      await click(settings + ' input[role=switch]')
      await wait(q(form + ' video') + '.paused')
      await click(settings + ' button')
      await wait(q(form + ' button[type=submit]:enabled'))
      await click(settings + ' input[role=switch]')
      await change(settings + ' label:nth-child(2) select', 'performance')
      await wait('!' + q('.theme-video'))
      await change(settings + ' label:nth-child(2) select', 'ultra')
      await wait(q(form + ' video') + '?.currentTime > .1')
      if (process.env.LUMEN_VIDEO_SCREEN) await writeFile(process.env.LUMEN_VIDEO_SCREEN, (await page.capturePage()).resize({width:1100}).toPNG())
      await click(form + ' button[type=submit]')
      await wait('!' + q(form) + ' && ' + current + '?.currentTime > .1')
      await read('window.clip=' + current + '; true')
      await click('[data-category="effects"]')
      await click('[data-preset="Deep Space"]')
      await click('[data-fx-option="music"]')
      await wait(q('.fx-scene') + '?.width > 0')
      await read(`(()=>{
        window.liveSpectrum = 0
        const sample = AnalyserNode.prototype.getByteFrequencyData
        AnalyserNode.prototype.getByteFrequencyData = function(bins) {
          sample.call(this, bins)
          window.liveSpectrum = Math.max(window.liveSpectrum, ...bins)
        }
      })()`)
      win.minimize()
      await wait('clip.paused')
      win.restore()
      await wait('!clip.paused')
      const source = await readFile(new URL('./fixtures/Tone.wav', import.meta.url))
      const pcm = Buffer.concat([source.subarray(0, 44), ...Array(240).fill(source.subarray(44))])
      pcm.writeUInt32LE(pcm.length - 44, 40)
      pcm.writeUInt32LE(pcm.length - 8, 4)
      const tracks = [join(profile, 'Aster.wav'), join(profile, 'Nova.wav')]
      await writeFile(tracks[0], pcm)
      pcm.fill(0, 44)
      await writeFile(tracks[1], pcm)
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: tracks })
      await click('.nav-item[aria-label="Локальная музыка"]')
      await wait(q('[data-import-files]:enabled'))
      await click('[data-import-files]')
      await wait("document.querySelectorAll('.track-identity').length >= 2")
      await read("window.starts=0; clip.addEventListener('loadstart',()=>++window.starts)")
      for (const index of [0,1]) {
        await read("document.querySelectorAll('.track-identity')[" + index + "].dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
        await delay(900)
        await wait("navigator.mediaSession.playbackState==='playing'")
        assert.ok(await read("window.starts===0 && window.clip===" + current + " && !clip.paused"))
      }
      assert.ok(await read('window.liveSpectrum>0'), 'Real local spectrum required')
      console.log('PASS · Live audio spectrum with video and two effects')
      await click('.nav-item[aria-label="Главная"]')
      await click('#enter-fullscreen')
      await wait(q('.full-player .fx-scene') + '?.width > 0')
      await delay(450)
      assert.ok(await read("window.clip===" + current + " && !clip.paused && getComputedStyle(document.querySelector('#lumen-wallpaper')).visibility==='visible'"))
      await click('#exit-fullscreen')
      await wait('!' + q('.full-player'))
      const accent = () => read("getComputedStyle(document.documentElement).getPropertyValue('--accent')")
      const before = await accent()
      app.getAppMetrics()
      if (process.env.LUMEN_GPU_PID) await writeFile(process.env.LUMEN_GPU_PID, String(app.getAppMetrics().find(m=>m.type==='GPU')?.pid))
      await delay(process.env.LUMEN_GPU_PID ? 12500 : 5300)
      const metrics = app.getAppMetrics()
      console.log('Lumen CPU %, working set MiB, GPU PID, video decode feature', metrics.reduce((s,m)=>s+m.cpu.percentCPUUsage,0),
        metrics.reduce((s,m)=>s+m.memory.workingSetSize,0)/1024, metrics.find(m=>m.type==='GPU')?.pid, app.getGPUFeatureStatus().video_decode)
      console.log('Video quality', await read('JSON.stringify([clip.getVideoPlaybackQuality().totalVideoFrames,clip.getVideoPlaybackQuality().droppedVideoFrames,clip.currentTime])'))
      assert.notEqual(await accent(), before)
      assert.ok(await read('window.clip===' + current + ' && !clip.paused'))
      await click('.nav-item[aria-label="Настройки"]')
      await click('[data-category="appearance"]')
      dialog.showSaveDialog = async () => ({ canceled:false, filePath:archive })
      dialog.showOpenDialog = async () => ({ canceled:false, filePaths:[archive] })
      const theme = await read('window.lumen.customThemes().then(t=>t[0])')
      assert.equal(theme.video.rate, 1.25)
      await read('window.lumen.exportCustomTheme(' + JSON.stringify(theme.id) + ')')
      const bytes = await readFile(archive)
      bytes[bytes.length - 1] ^= 1
      await writeFile(archive, bytes)
      assert.equal(await read('window.lumen.importCustomTheme().then(()=>false,()=>true)'),true)
      bytes[bytes.length - 1] ^= 1
      await writeFile(archive, bytes)
      await unlink(join(profile,'theme-images','media',theme.video.hash + '.media'))
      await click('input[name=lumen-theme][value=light]')
      await wait("document.documentElement.dataset.theme==='light' && !" + current)
      await click('.custom-theme-select')
      await wait("document.documentElement.hasAttribute('data-theme-photo')")
      await delay(650)
      console.log('fallback', await read("[document.documentElement.dataset.theme, !!document.querySelector('.theme-video'), getComputedStyle(document.querySelector('#lumen-wallpaper .theme-wallpaper-image'),'::before').backgroundImage]"))
      assert.ok(await read('!' + current + " && getComputedStyle(document.querySelector('#lumen-wallpaper .theme-wallpaper-image'),'::before').backgroundImage.includes('theme-image')"))
      await click('input[name=lumen-theme][value=light]')
      await wait("document.documentElement.dataset.theme==='light'")
      await click('.custom-themes .section-heading button')
      await wait("document.querySelectorAll('.custom-theme-select').length===2 && " + current + '?.currentTime>.1')
      console.log('PASS · One muted surface, preview, pause, rate, poster, Motion, dynamic palette, fullscreen, fallback and verified archive')
      app.quit()
    } catch (error) { console.error(error); app.exit(1) }
  })
})
await import('../dist/main/index.mjs')
