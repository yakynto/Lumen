import { app, dialog } from 'electron'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { writeFile } from 'node:fs/promises'

app.setPath('userData', process.env.LUMEN_TEST_PROFILE)

app.once('browser-window-created', (_event, win) => {
  const contents = win.webContents
  contents.once('did-finish-load', async () => {
    const read = script => contents.executeJavaScript(script, true)
    const click = selector => read('document.querySelector(' + JSON.stringify(selector) + ').click()')
    async function wait(expression) {
      for (let attempt = 0; attempt < 120; attempt++) {
        if (await read(expression)) return
        await delay(50)
      }
      assert.fail('Lumen Motion condition: ' + expression)
    }
    const mode = '.motion-mode input'
    const choose = value => click(value === 'off' ? '#motion-enabled' : mode + '[value=' + value + ']')
    const playerGeometry = () => read(`Array.from(document.querySelectorAll('.player-center, .player-center button, .player-center .progress'), node => {
      const {x, y, width, height} = node.getBoundingClientRect()
      return [x, y, width, height]
    })`)
    const select = (selector, value) => read(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)})
      node.value = ${JSON.stringify(value)}
      node.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    const stored = value => wait("(async () => (await window.lumen.settings()).motion.mode === '" + value + "')()")
    const emulate = value => contents.debugger.sendCommand('Emulation.setEmulatedMedia',
      { features: [{ name: 'prefers-reduced-motion', value }] })
    const restart = process.env.LUMEN_TEST_MOTION === 'restart'
    const followSystem = '#motion-follow-system'
    const capture = async name => {
      if (!process.env.LUMEN_TEST_SCREENSHOT) return
      await read("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
      await writeFile(process.env.LUMEN_TEST_SCREENSHOT + '-' + name + '.png', (await win.capturePage()).toPNG())
    }

    try {
      contents.debugger.attach('1.3')
      await wait("!!document.querySelector('.nav-item[aria-label=Настройки]')")
      console.log('Windows requests reduced motion:', await read("matchMedia('(prefers-reduced-motion: reduce)').matches"))
      await emulate(restart ? 'reduce' : 'no-preference')
      await wait("document.visibilityState === 'visible' && !document.documentElement.hasAttribute('data-motion-hidden')")
      await click('.nav-item[aria-label=Настройки]')
      await click('[data-category=motion]')
      await wait("!document.querySelector('#settings-motion').hidden")
      if (restart) {
        assert.deepEqual(await read(`(async () => {
          const value = (await window.lumen.settings()).motion
          return [value.mode, value.speed, value.intensity, value.fps, value.groups.wave, value.followSystem, value.wheelScroll]
        })()`), ['custom', 125, 45, 30, true, false, { enabled: false, speed: 135, smoothing: 70, inertia: 60 }])
        assert.equal(await read("document.documentElement.hasAttribute('data-motion-wave')"), true)
        assert.equal(await read("document.documentElement.style.getPropertyValue('--motion-wave-1-curve')"), 'steps(288, end)')
        assert.deepEqual(await read("(async () => { const { playbackRate, preservePitch } = await window.lumen.settings(); return [playbackRate, preservePitch] })()"),
          [1.25, false])
        assert.equal(await read("document.querySelector('.player-bar .speed-trigger').textContent"), '1.25×')
        await click('.nav-item[aria-label="Локальная музыка"]')
        await wait("!!document.querySelector('.track-identity')")
        await read("document.querySelector('.track-identity').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))")
        await wait("document.querySelector('#lumen-local-audio')?.currentTime > .1")
        assert.deepEqual(await read("(() => { const audio = document.querySelector('#lumen-local-audio'); return [audio.playbackRate, audio.preservesPitch] })()"),
          [1.25, false])
        console.log('PASS · Local playback speed and pitch preferences survive a full restart')
        console.log('PASS · Lumen Motion settings survive a full restart')
        app.exit(0)
        return
      }

      const geometry = await playerGeometry()
      assert.ok(geometry.length > 3)
      assert.deepEqual(await read("Array.from(document.querySelectorAll('.motion-mode input'), option => option.value)"),
        ['performance', 'standard', 'ultra', 'custom'])
      assert.equal(await read("document.querySelector('#motion-follow-system').checked"), false)
      assert.equal(await read("!!document.querySelector('.motion-preview')"), false)
      await choose('off')
      await stored('off')
      await choose('performance')
      await stored('performance')
      assert.deepEqual(await read(`[
        document.documentElement.hasAttribute('data-motion-pages'),
        document.documentElement.hasAttribute('data-motion-cards'),
        document.documentElement.style.getPropertyValue('--motion-page')
      ]`), [true, false, '145ms'])
      await choose('standard')
      await stored('standard')
      assert.equal(await read("document.documentElement.style.getPropertyValue('--motion-page')"), '230ms')
      await choose('ultra')
      await stored('ultra')
      await read(`(() => {
        const outer = document.createElement('div')
        outer.id = 'wheel-fixture'
        outer.style.cssText = 'position:fixed;left:160px;top:170px;width:300px;height:260px;overflow:auto;z-index:2000'
        outer.innerHTML = '<div id="wheel-inner"><div><input id="wheel-range" type="range"></div></div><div></div>'
        outer.firstElementChild.style.cssText = 'height:170px;overflow:auto'
        outer.firstElementChild.firstElementChild.style.height = '3400px'
        outer.lastElementChild.style.height = '1300px'
        document.body.append(outer)
      })()`)
      const wheel = (deltaY, y = 225) => contents.debugger.sendCommand('Input.dispatchMouseEvent',
        { type: 'mouseWheel', x: 208, y, deltaX: 0, deltaY })
      const innerTop = "document.querySelector('#wheel-inner').scrollTop"
      const outerTop = "document.querySelector('#wheel-fixture').scrollTop"
      await read(innerTop + ' = 500')
      await wheel(120)
      await wait(innerTop + ' > 500 && ' + innerTop + ' < 610')
      const reversingAt = await read(innerTop)
      await wheel(-120)
      await wait(innerTop + ' < ' + reversingAt)
      await delay(550)
      assert.equal(await read(outerTop), 0)
      await read(innerTop + ' = 9999')
      await wheel(120)
      await wait(outerTop + ' > 0')
      await read(outerTop + ' = 0')
      await read(innerTop + ' = 0')
      await wheel(8)
      await wait(innerTop + ' === 8')
      await delay(100)
      assert.equal(await read(innerTop), 8)
      for (const html of ['<input type="range" value="35">', '<select><option>A</option><option>B</option></select>']) {
        await read(`document.querySelector('#wheel-inner > div').innerHTML = '${html}'`)
        await read(innerTop + ' = 0')
        const control = "document.querySelector('#wheel-inner > div > *')"
        const value = await read(control + '.value')
        const rect = await read(control + '.getBoundingClientRect().toJSON()')
        await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseWheel',
          x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2), deltaX: 0, deltaY: 120 })
        await wait(innerTop + ' > 0 && ' + innerTop + ' < 110')
        await wait(innerTop + ' >= 115')
        assert.equal(await read(control + '.value'), value)
        await delay(400)
      }
      await choose('performance')
      await stored('performance')
      await read(innerTop + ' = 20')
      await wheel(120)
      await wait(innerTop + ' === 140')
      await read("document.querySelector('#wheel-fixture').remove()")
      await choose('ultra')
      await stored('ultra')
      console.log('PASS · Mouse wheel momentum, fast reversal, nested scroll chaining and native input paths')
      await read("document.querySelector('[data-category=general]').click()")
      assert.equal(await read("getComputedStyle(document.querySelector('[aria-current=page] .settings-active-marker')).transform"), 'none')
      await click('[data-category=motion]')
      assert.deepEqual(await playerGeometry(), geometry)
      console.log('PASS · Motion presets, opacity-only entrances and fixed player geometry')

      const panelToggle = '.title-tools button'
      const panel = "document.querySelector('.track-panel-slot')"
      const workspace = "document.querySelector('.workspace')"
      const progress = side => "Number(getComputedStyle(" + workspace + ").getPropertyValue('--" + side + "-panel-open'))"
      const geometryAtPanel = () => read(`(() => {
        const bounds = selector => {
          const { left, right, width, top } = document.querySelector(selector).getBoundingClientRect()
          return { left, right, width, top }
        }
        return {
          left: bounds('.sidebar'), content: bounds('.main-view'), right: bounds('.track-panel-slot'),
          panel: bounds('.track-panel'), cover: bounds('.track-panel .feature-cover'),
          icon: bounds('.sidebar .nav-item svg'), wallpaper: bounds('#lumen-wallpaper'),
        }
      })()`)
      const seekPanel = (side, fraction) => read(`(() => {
        const effect = ${workspace}.getAnimations().find(animation => animation.transitionProperty === '--${side}-panel-open')
        if (!effect) return false
        effect.pause()
        effect.currentTime = effect.effect.getTiming().duration * ${fraction}
        return true
      })()`)
      const resumePanel = side => read(workspace + ".getAnimations().find(animation => animation.transitionProperty === '--" + side + "-panel-open')?.play()")
      const movePanel = async (side, button, target, label, check) => {
        await click(button)
        // Check the two ends before taking the middle frame without a capture timing race.
        assert.equal(await seekPanel(side, .025), true)
        const start = await read(progress(side))
        assert.ok(target === 1 ? start < .07 : start > .93)
        assert.equal(await seekPanel(side, .975), true)
        const end = await read(progress(side))
        assert.ok(target === 1 ? end > .93 : end < .07)
        assert.equal(await seekPanel(side, .45), true)
        const mid = await read(progress(side))
        assert.ok(mid > 0 && mid < 1)
        await check(await geometryAtPanel(), mid)
        await capture(label)
        await resumePanel(side)
        await wait(progress(side) + ' === ' + target)
      }

      const wide = await geometryAtPanel()
      const wideRight = async (state, mid) => {
        assert.ok(Math.abs(state.right.width - wide.panel.width * mid) < 1)
        assert.equal(state.content.right, state.right.left)
        assert.equal(state.panel.left, state.right.left)
        assert.equal(state.cover.width, wide.cover.width)
        assert.deepEqual(state.wallpaper, wide.wallpaper)
        assert.deepEqual(await playerGeometry(), geometry)
      }
      await movePanel('right', panelToggle, 0, 'wide-panel-closing', wideRight)
      assert.equal(await read(panel + '.clientWidth'), 0)
      await movePanel('right', panelToggle, 1, 'wide-panel-opening', wideRight)
      await click(panelToggle)
      assert.equal(await seekPanel('right', .45), true)
      const interrupted = await read(progress('right'))
      await resumePanel('right')
      await click(panelToggle)
      const reversal = await read(progress('right'))
      assert.ok(reversal > 0 && Math.abs(reversal - interrupted) < .32)
      await wait(progress('right') + ' === 1')
      const wideLeft = async state => {
        assert.equal(state.left.right, state.content.left)
        assert.ok(state.left.width > 60 && state.left.width < wide.left.width)
        assert.equal(state.icon.width, wide.icon.width)
        assert.deepEqual(await playerGeometry(), geometry)
      }
      await movePanel('left', '.collapse-button', 0, 'sidebar-closing', wideLeft)
      await movePanel('left', '.collapse-button', 1, 'sidebar-opening', wideLeft)
      assert.deepEqual(await playerGeometry(), geometry)
      await capture('wide-panel')
      win.setSize(960, 640)
      await wait("matchMedia('(max-width: 1090px)').matches && " + panel + '.inert')
      const narrowGeometry = await playerGeometry()
      const narrow = await geometryAtPanel()
      const narrowRight = async (state, mid) => {
        assert.deepEqual(state.content, narrow.content)
        assert.ok(Math.abs(narrow.right.left - state.right.left - mid * narrow.right.width) < 1)
        assert.ok(Math.abs(state.cover.width - narrow.cover.width) < .01)
        assert.equal(await read("Number(getComputedStyle(document.querySelector('.drawer-shade')).opacity)"), mid)
        assert.deepEqual(await playerGeometry(), narrowGeometry)
      }
      await movePanel('drawer', panelToggle, 1, 'drawer-entering', narrowRight)
      await capture('drawer-open')
      await movePanel('drawer', panelToggle, 0, 'drawer-closing', narrowRight)
      assert.equal(await read(panel + '.inert'), true)
      assert.equal(await read('getComputedStyle(' + panel + ').pointerEvents'), 'none')
      assert.deepEqual(await playerGeometry(), narrowGeometry)
      await click(followSystem)
      await wait("(async () => (await window.lumen.settings()).motion.followSystem)()")
      await emulate('reduce')
      await wait("document.documentElement.hasAttribute('data-motion-reduced')")
      const reducedDrawer = await geometryAtPanel()
      await movePanel('drawer', panelToggle, 1, 'reduced-drawer', async (state, mid) => {
        assert.equal(state.right.left, reducedDrawer.right.left)
        assert.equal(await read('Number(getComputedStyle(' + panel + ').opacity)'), mid)
      })
      await click(panelToggle)
      await wait(progress('drawer') + ' === 0')
      await emulate('no-preference')
      await wait("!document.documentElement.hasAttribute('data-motion-reduced')")
      await click(followSystem)
      await choose('custom')
      win.setSize(680, 600)
      await wait('Math.abs(innerWidth - 680) < 3')
      const compactPlayer = await playerGeometry()
      const narrowLeft = async state => {
        assert.equal(state.content.left, state.left.right)
        assert.ok(state.left.width > 55 && state.left.width < 178)
        assert.equal(state.icon.width, wide.icon.width)
        assert.deepEqual(await playerGeometry(), compactPlayer)
        assert.ok(await read(`(() => {
          const toggle = document.querySelector('#motion-follow-system')
          const slider = document.querySelector('#settings-motion input[aria-label="Интенсивность эффектов"]')
          const row = slider.closest('.setting-range-row')
          const title = row.querySelector('strong').getBoundingClientRect()
          return Math.abs(toggle.closest('label').getBoundingClientRect().right - toggle.getBoundingClientRect().right) < 1 &&
            slider.getBoundingClientRect().left >= title.right
        })()`))
      }
      await movePanel('left', '.collapse-button', 0, 'compact-sidebar-closing', narrowLeft)
      assert.deepEqual(await read(`(() => Array.from(document.querySelectorAll('.sidebar .nav-item'), button => {
        const bounds = button.getBoundingClientRect()
        const sidebar = button.closest('.sidebar').getBoundingClientRect()
        const icon = button.querySelector('svg').getBoundingClientRect()
        const center = icon.left + icon.width / 2
        return [bounds, sidebar].some(rect => Math.abs(rect.left + rect.width / 2 - center) > 1)
          ? button.getAttribute('aria-label') : null
      }).filter(Boolean))()`), [])
      await capture('compact-icons-centered')
      await movePanel('left', '.collapse-button', 1, 'compact-sidebar-opening', narrowLeft)
      win.setSize(960, 640)
      await wait('Math.abs(innerWidth - 960) < 3')
      await choose('custom')
      const selector = '#settings-motion .settings-subsection select'
      await wait("!!document.querySelector('#settings-motion .settings-subsection select')")
      await read("document.querySelector('#settings-motion .settings-subsection select').scrollIntoView({block:'center'})")
      await read("document.querySelector('" + selector + "').showPicker()")
      await wait("document.querySelector('" + selector + "').matches(':open')")
      if (process.env.LUMEN_TEST_SCREENSHOT) await delay(240)
      await capture('dropdown')
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
      await wait("!document.querySelector('" + selector + "').matches(':open')")
      await click('#enter-fullscreen')
      await wait("!!document.querySelector('.full-player:not(.full-player-closing)')")
      assert.deepEqual(await playerGeometry(), narrowGeometry)
      assert.deepEqual(await read(`Array.from(document.querySelectorAll('.full-player .feature-cover, .full-player .full-controls'), node => {
        const style = getComputedStyle(node)
        return [style.transform, style.scale, style.animationName]
      })`), [['none', 'none', 'none'], ['none', 'none', 'none']])
      await capture('fullscreen-entering')
      await wait("Number(getComputedStyle(document.querySelector('.full-player')).opacity) === 1")
      await capture('fullscreen')
      await click('#exit-fullscreen')
      await wait("!document.querySelector('.shell').inert")
      await wait("!document.querySelector('.full-player')")
      win.setSize(1320, 820)
      await wait('innerWidth >= 1200')
      console.log('PASS · Shared panel progress, continuous reversal and stable cover, wallpaper and player geometry')

      await click('[data-category=appearance]')
      await click('.custom-theme-create')
      await wait("!!document.querySelector('.theme-editor-dialog[open]')")
      await read(`(async () => {
        const editor = document.querySelector('.theme-editor-dialog')
        const name = editor.querySelector('input.select')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(name, 'Panel motion fixture')
        name.dispatchEvent(new Event('input', { bubbles: true }))
        const canvas = new OffscreenCanvas(120, 80)
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#224466'
        ctx.fillRect(0, 0, 120, 80)
        ctx.fillStyle = '#335655'
        ctx.fillRect(22, 16, 56, 46)
        const file = new File([await canvas.convertToBlob()], 'panel.png', { type: 'image/png' })
        const transfer = new DataTransfer()
        transfer.items.add(file)
        const input = editor.querySelector('input[type=file]')
        input.files = transfer.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      await wait("document.querySelector('.theme-editor-dialog button[type=submit]')?.disabled === false")
      await click('.theme-editor-dialog button[type=submit]')
      await wait("!document.querySelector('.theme-editor-dialog') && document.documentElement.hasAttribute('data-theme-photo')")
      await read(`(async () => {
        for (let i = 1; i <= 6; i++) await window.lumen.updateLibrary({ kind: 'createPlaylist', name: 'Подборка ' + i })
        window.dispatchEvent(new Event('focus'))
      })()`)
      await click('.nav-item[aria-label="Плейлисты"]')
      await wait("document.querySelectorAll('.playlist-grid .playlist-card').length === 6")
      const themed = await geometryAtPanel()
      assert.equal(themed.wallpaper.width, 1320)
      const themedCheck = async state => {
        assert.deepEqual(state.wallpaper, themed.wallpaper)
        assert.equal(state.content.right, state.right.left)
        assert.equal(state.content.left, state.left.right)
        assert.deepEqual(await read(`Array.from(document.querySelectorAll('.playlist-grid .cover'), cover => {
          const rect = cover.getBoundingClientRect()
          return [rect.width === rect.height, getComputedStyle(cover).transform]
        })`), Array.from({ length: 6 }, () => [true, 'none']))
      }
      await movePanel('right', panelToggle, 0, 'wallpaper-right-closing-cards', themedCheck)
      await movePanel('left', '.collapse-button', 0, 'wallpaper-sidebar-closing-cards', themedCheck)
      await movePanel('right', panelToggle, 1, 'wallpaper-right-opening-cards', themedCheck)
      await movePanel('left', '.collapse-button', 1, 'wallpaper-sidebar-opening-cards', themedCheck)
      await click('.nav-item[aria-label=Настройки]')
      await click('[data-category=motion]')
      await wait("!document.querySelector('#settings-motion').hidden")
      console.log('PASS · Custom wallpaper stays fixed while playlist cards retain their proportions')

      await read(`(() => {
        const node = document.querySelector('input[type=number][aria-label="Скорость анимаций · значение"]')
        node.focus()
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, '125')
        node.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      await read('document.activeElement.blur()')
      await stored('custom')
      assert.equal(await read("document.documentElement.style.getPropertyValue('--motion-page')"), '184ms')
      await select('#settings-motion .settings-row:nth-of-type(3) select, #settings-motion .settings-subsection select', '30')
      await wait("(async () => (await window.lumen.settings()).motion.fps === 30)()")
      await choose('standard')
      await stored('standard')
      assert.equal(await read("!!document.querySelector('#settings-motion .settings-subsection')"), false)
      await choose('custom')
      await stored('custom')
      assert.equal(await read("document.querySelector('#settings-motion .settings-subsection select').value"), '30')
      const groups = '#settings-motion .settings-subsection:last-of-type input[role=switch]'
      assert.equal(await read("document.querySelectorAll(" + JSON.stringify(groups) + ").length"), 15)
      const smooth = () => read("Array.from(document.querySelectorAll('#settings-motion label')).find(row => row.textContent.trim() === 'Плавная прокрутка').querySelector('input').click()")
      await smooth()
      await wait("(async () => !(await window.lumen.settings()).motion.wheelScroll.enabled)()")
      await smooth()
      await wait("(async () => (await window.lumen.settings()).motion.wheelScroll.enabled)()")
      const toggleWave = () => read("Array.from(document.querySelectorAll('#settings-motion label')).find(row => row.textContent.trim() === 'Визуализация Lumen Wave').querySelector('input').click()")
      await toggleWave()
      await wait("!document.documentElement.hasAttribute('data-motion-wave')")
      await toggleWave()
      await wait("document.documentElement.hasAttribute('data-motion-wave')")

      await click(followSystem)
      await wait("(async () => (await window.lumen.settings()).motion.followSystem)()")
      await emulate('reduce')
      await wait("document.documentElement.hasAttribute('data-motion-reduced') && !document.documentElement.hasAttribute('data-motion-wave')")
      assert.equal(await read("document.documentElement.hasAttribute('data-motion-fullscreen')"), true)
      await click('[data-category=general]')
      assert.equal(await read("getComputedStyle(document.querySelector('#settings-general')).animationName"), 'motion-in')
      await click('[data-category=motion]')
      await click(followSystem)
      await wait("document.documentElement.hasAttribute('data-motion-wave') && !document.documentElement.hasAttribute('data-motion-reduced')")
      await emulate('no-preference')
      await wait("document.documentElement.hasAttribute('data-motion-wave')")

      await read(`(() => {
        const list = document.createElement('div')
        list.id = 'motion-test-list'
        list.style.cssText = 'position:fixed;inset:80px auto auto 50px;width:280px;height:220px;overflow:auto;z-index:100'
        for (let i = 0; i < 2500; i++) {
          const row = document.createElement('div')
          row.className = 'search-track-row'
          row.style.height = '48px'
          row.textContent = 'Track ' + (i + 1)
          list.append(row)
        }
        document.body.append(list)
      })()`)
      const entered = "document.querySelectorAll('#motion-test-list [data-motion-entered]').length"
      await wait(entered + ' > 0')
      const initial = await read(entered)
      assert.ok(initial <= 7)
      assert.equal(await read("getComputedStyle(document.querySelector('#motion-test-list').lastElementChild).animationName"), 'none')
      await read("document.querySelector('#motion-test-list').scrollTop = 35000")
      await wait(entered + ' > ' + initial)
      assert.ok(await read(entered) <= 14)
      await read("document.querySelector('#motion-test-list').remove()")
      win.minimize()
      await wait("document.documentElement.hasAttribute('data-motion-hidden')")
      win.restore()
      await wait("!document.documentElement.hasAttribute('data-motion-hidden')")
      console.log('PASS · Reduced motion, paused effects while minimized and viewport-only animation for a 2500-row list')

      await click('[data-category=appearance]')
      const themes = await read("Array.from(document.querySelectorAll('input[name=lumen-theme]'), input => input.value)")
      assert.equal(themes.length, 3)
      for (const id of themes.reverse()) {
        await click('input[name=lumen-theme][value="' + id + '"]')
        await wait('document.documentElement.dataset.theme === ' + JSON.stringify(id))
        await click('[data-category=motion]')
        await click('[data-category=appearance]')
      }
      await click('[data-category=motion]')
      win.setSize(680, 540)
      await wait('innerWidth <= 710')
      contents.setZoomFactor(1.25)
      await wait('innerWidth < 600')
      const overflow = await read(`(() => {
        const content = document.querySelector('.settings-content')
        return [
          content.scrollWidth - content.clientWidth,
          Array.from(document.querySelectorAll('#settings-motion *')).filter(node => node.getBoundingClientRect().right > content.getBoundingClientRect().right)
            .slice(0, 8).map(node => [node.tagName, node.className, node.clientWidth, node.textContent.slice(0, 40)])
        ]
      })()`)
      assert.equal(overflow[0], 0, JSON.stringify(overflow))
      contents.setZoomFactor(1)
      await click('#settings-motion > .motion-settings > button')
      await stored('standard')
      assert.equal(await read("(async () => (await window.lumen.settings()).motion.speed)()"), 100)

      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fileURLToPath(new URL('./fixtures/codecs/tone.wav', import.meta.url))] })
      await read("window.lumen.importFiles().then(() => window.dispatchEvent(new Event('focus')))")
      await click('.nav-item[aria-label="Локальная музыка"]')
      await wait("!!document.querySelector('.track-identity')")
      await click('.player-tools .volume button')
      await read("document.querySelector('.track-identity').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))")
      await wait("document.querySelector('#lumen-local-audio')?.currentTime > .1")
      await click('.player-bar .play-key')
      await wait("document.querySelector('#lumen-local-audio').paused")
      const speedTrigger = '.player-bar .speed-trigger'
      const speedPopover = '.speed-popover:popover-open'
      const speedAudio = "document.querySelector('#lumen-local-audio')"
      const speedCenter = () => read("document.querySelector('.player-center').getBoundingClientRect().x")
      const speedSlider = speedPopover + ' input'
      const speedKey = async (key, windowsVirtualKeyCode) => {
        await contents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode })
        await contents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode })
      }
      const centerBeforeSpeed = await speedCenter()
      await read("window.speedAudio = " + speedAudio)
      const positionBeforeSpeed = await read(speedAudio + '.currentTime')
      await click(speedTrigger)
      await wait("document.querySelector('.speed-popover:popover-open input') === document.activeElement")
      assert.equal(await read(`(() => {
        const panel = document.querySelector('${speedPopover}').getBoundingClientRect()
        const button = document.querySelector('${speedTrigger}').getBoundingClientRect()
        return panel.left >= 7 && panel.right <= innerWidth - 7 && Math.abs(button.top - panel.bottom - 8) <= 1
      })()`), true, 'speed popover should remain in the viewport above its trigger')
      for (const [index, rate] of [0.5, 0.75, 0.85, 1, 1.15, 1.25, 1.5, 1.75, 2].entries()) {
        await click(speedPopover + ' .speed-stops button:nth-child(' + (index + 1) + ')')
        assert.equal(await read(speedAudio + '.playbackRate'), rate)
        assert.equal(await read(speedAudio + ' === window.speedAudio && window.speedAudio.paused'), true)
      }
      assert.equal(await read(speedAudio + '.currentTime'), positionBeforeSpeed)
      assert.equal(await speedCenter(), centerBeforeSpeed)
      await capture('playback-speed')
      await click(speedPopover + ' .speed-reset')
      await wait("(async () => (await window.lumen.settings()).playbackRate === 1)()")
      await click(speedPopover + ' [aria-label="Уменьшить скорость"]')
      assert.equal(await read(speedAudio + '.playbackRate'), .85)
      await click(speedPopover + ' [aria-label="Увеличить скорость"]')
      assert.equal(await read(speedAudio + '.playbackRate'), 1)
      await read(`document.querySelector('${speedSlider}').focus()`)
      await speedKey('ArrowRight', 39)
      await wait(speedAudio + '.playbackRate === 1.15')
      const drag = await read(`(() => {
        const {left, top, width, height} = document.querySelector('${speedSlider}').getBoundingClientRect()
        return { x: left + width / 2, end: left + width - 8, y: top + height / 2 }
      })()`)
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: drag.x, y: drag.y, button: 'left', buttons: 1, clickCount: 1 })
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: drag.end, y: drag.y, button: 'left', buttons: 1 })
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: drag.end, y: drag.y, button: 'left' })
      await wait(speedAudio + '.playbackRate === 2')
      await speedKey('Escape', 27)
      await wait("!document.querySelector('.speed-popover:popover-open')")
      console.log('PASS · All nine native playback speeds, fixed controls and anchored popover')

      await click('#enter-fullscreen')
      await wait("!!document.querySelector('.full-player:not(.full-player-closing) .speed-trigger')")
      await click('.full-player .speed-trigger')
      await wait(`document.querySelector('${speedSlider}') === document.activeElement`)
      assert.equal(await read(`(() => {
        const panel = document.querySelector('${speedPopover}').getBoundingClientRect()
        const button = document.querySelector('.full-player .speed-trigger').getBoundingClientRect()
        return panel.left >= 7 && panel.right <= innerWidth - 7 && Math.abs(button.top - panel.bottom - 8) <= 1
      })()`), true)
      await click(speedPopover + ' .speed-reset')
      await speedKey('Escape', 27)
      await wait("!document.querySelector('.speed-popover:popover-open')")
      assert.ok(await read("!!document.querySelector('.full-player:not(.full-player-closing)')"))
      await click('#exit-fullscreen')
      await wait("!document.querySelector('.full-player')")

      await click('.player-bar .play-key')
      await wait('!'+ speedAudio + '.paused')
      await click(speedTrigger)
      const livePosition = await read(`(() => {
        const audio = window.speedAudio
        const before = audio.currentTime
        document.querySelector('${speedPopover} .speed-stops button:last-child').click()
        return { before, after: audio.currentTime, rate: audio.playbackRate, paused: audio.paused,
          sameElement: document.querySelector('#lumen-local-audio') === audio }
      })()`)
      assert.equal(livePosition.rate, 2)
      assert.equal(livePosition.paused, false)
      assert.equal(livePosition.sameElement, true)
      assert.ok(Math.abs(livePosition.after - livePosition.before) < 0.1)
      await wait(speedAudio + '.currentTime > ' + (livePosition.after + .3))
      await speedKey('Escape', 27)
      await click('.player-bar .play-key')
      await wait(speedAudio + '.paused')
      const pausedPosition = await read(speedAudio + '.currentTime')

      await click('.nav-item[aria-label=Настройки]')
      await click('[data-category=playback]')
      await click('#settings-playback [aria-label="Сохранять высоту тона"]')
      await wait(speedAudio + '.preservesPitch === false')
      await click(speedTrigger)
      await click(speedPopover + ' .speed-stops button:nth-child(6)')
      await speedKey('Escape', 27)
      await wait("(async () => (await window.lumen.settings()).playbackRate === 1.25)()")
      assert.equal(await read(speedAudio + '.currentTime'), pausedPosition)
      console.log('PASS · Native keyboard and drag input, fullscreen menu, pitch setting and continuous playback through a rate change')
      await click('.player-bar .play-key')
      const position = await read("(window.motionTestAudio = document.querySelector('#lumen-local-audio')).currentTime")
      await click('.nav-item[aria-label=Настройки]')
      await click('[data-category=motion]')
      await wait("!document.querySelector('#settings-motion').hidden")
      await choose('off')
      await stored('off')
      await choose('ultra')
      await stored('ultra')
      await wait("document.querySelector('#lumen-local-audio') === window.motionTestAudio && !window.motionTestAudio.paused && window.motionTestAudio.currentTime > " + (position + .15))
      console.log('PASS · Local playback advances on the same audio element while changing Motion presets')

      await choose('custom')
      await stored('custom')
      await read(`(async () => {
        const value = (await window.lumen.settings()).motion
        await window.lumen.updateSettings({ motion: { ...value, speed: 125, intensity: 45, fps: 30, followSystem: false,
          wheelScroll: { enabled: false, speed: 135, smoothing: 70, inertia: 60 } } })
      })()`)
      console.log('PASS · All standard themes, narrow window, reset and SQLite save')
      contents.debugger.detach()
      app.exit(0)
    } catch (error) {
      console.error(error)
      app.exit(1)
    }
  })
})

await import('../dist/main/index.mjs')
