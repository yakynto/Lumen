import { app, dialog } from 'electron'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

app.setPath('userData', process.env.LUMEN_TEST_PROFILE)

app.once('browser-window-created', (_event, win) => {
  const contents = win.webContents
  const nativeColors = []
  const overlay = win.setTitleBarOverlay.bind(win)
  win.setTitleBarOverlay = options => { nativeColors.push(options.symbolColor); overlay(options) }
  contents.once('did-finish-load', async () => {
    const read = script => contents.executeJavaScript(script, true)
    const click = selector => read(`document.querySelector(${JSON.stringify(selector)}).click()`)
    const nav = label => click(`.nav-item[aria-label="${label}"]`)
    const standard = id => `input[name=lumen-theme][value="${id}"]`
    async function screenshot(name) {
      if (!process.env.LUMEN_TEST_SCREENSHOT) return
      await read('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
      await writeFile(process.env.LUMEN_TEST_SCREENSHOT + '-' + name + '.png', (await contents.capturePage()).toPNG())
    }
    async function wait(expression) {
      for (let attempt = 0; attempt < 120; attempt++) {
        if (await read(expression)) return
        await delay(50)
      }
      assert.fail('Expected theme transition condition: ' + expression)
    }

    try {
      await wait("!!document.querySelector('.brand-theme') && !document.documentElement.hasAttribute('data-motion-hidden')")
      const themes = await read(`(async () => {
        const canvas = new OffscreenCanvas(64, 64)
        const context = canvas.getContext('2d')
        const themes = []
        for (const [name, color, panels, transparency] of [['Auto', '#ad2839', 80, 12], ['Manual', '#faf3e0', 60, 35]]) {
          context.fillStyle = color
          context.fillRect(0, 0, 64, 64)
          const blob = await canvas.convertToBlob({ type: 'image/jpeg' })
          const image = await window.lumen.stageThemeImage(new Uint8Array(await blob.arrayBuffer()),
            new Uint8Array(context.getImageData(0, 0, 64, 64).data))
          const saved = await window.lumen.saveCustomTheme(null, { name, imageHash: image.hash, accent: null,
            photo: { enabled: true, blur: 4, darken: 10, transparency, panels, saturation: 100, scale: 100, x: 50, y: 50 },
            colors: name === 'Manual' ? { mode: 'manual', values: { bg: '#f0d7b6', accent: '#483b4a' },
              brightness: 100, saturation: 100, hue: 0 } : { mode: 'automatic', values: {},
              brightness: 100, saturation: 100, hue: 0 } })
          themes.push(saved.themes.find(theme => theme.name === name))
        }
        await window.lumen.updateSettings({ theme: 'lumen-default' })
        return themes
      })()`)
      const reloaded = once(contents, 'did-finish-load')
      contents.reload()
      await reloaded
      await wait("!!document.querySelector('.brand-theme') && !document.documentElement.hasAttribute('data-motion-hidden')")

      dialog.showOpenDialog = async () => ({
        canceled: false, filePaths: [fileURLToPath(new URL('./fixtures/codecs/tone.wav', import.meta.url))],
      })
      await read(`(async () => {
        await window.lumen.importFiles()
        await window.lumen.updateLibrary({ kind: 'createPlaylist', name: 'Theme fixture' })
        window.dispatchEvent(new Event('focus'))
      })()`)
      await nav('Локальная музыка')
      await wait("!!document.querySelector('.track-identity')")
      await read("document.querySelector('.track-identity').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))")
      await wait("document.querySelector('audio')?.paused === false")
      await read("window.themeAudio = document.querySelector('audio'); window.themeAudio.loop = true")
      await nav('Главная')
      await wait("!!document.querySelector('.wave-visual i') && !!document.querySelector('.home-page .track-card') && !!document.querySelector('.home-playlists .playlist-card-item')")

      await read(`window.recordTheme = async (selectors, until, interrupt = false, burst = 1) => {
        const root = document.documentElement
        const nextFrame = () => new Promise(requestAnimationFrame)
        const gradient = (selector, pseudo) => {
          const node = document.querySelector(selector)
          return node ? getComputedStyle(node, pseudo).backgroundImage : null
        }
        const palette = () => ['--bg', '--titlebar', '--panel', '--player', '--text', '--accent', '--theme-panel-transparency']
          .map(name => root.style.getPropertyValue(name))
        const layers = () => [...document.querySelectorAll('.theme-wallpaper-layer')].map(node => {
          const picture = node.querySelector('.theme-wallpaper-image')
          return [picture && getComputedStyle(picture, '::before').backgroundImage, Number(node.style.opacity),
            getComputedStyle(node).backgroundColor, picture && Number(getComputedStyle(picture.parentElement).opacity)]
        })
        const fills = ['.titlebar', '.sidebar', '.track-panel', '.player-bar', '.home-wave',
          '.home-activity', '.home-playlists .playlist-card-item', '.home-playlists .playlist-card', '.home-page .track-card']
        const fill = selector => {
          const node = document.querySelector(selector)
          return node && getComputedStyle(node).backgroundColor
        }
        const nodes = [root, ...['.titlebar', '.sidebar', '.track-panel', '.player-bar', '.play-key', '.home-page .track-card',
          '.wave-hero-copy h2', '.speed-popover:popover-open', '.statistics-bar > span'].map(selector => document.querySelector(selector)).filter(Boolean)]
        const sample = now => ({
          now, palette: palette(), layers: layers(), halo: Number(root.style.getPropertyValue('--theme-text-halo')),
          paint: nodes.map(node => {
            const style = getComputedStyle(node)
            return [style.backgroundColor, style.color, style.borderTopColor]
          }),
          gradients: [gradient('.wave-visual'), gradient('.player-bar .progress input')],
          fills: Object.fromEntries(fills.map(selector => [selector, fill(selector)])),
          resume: gradient('.home-resume'),
          glow: Number(getComputedStyle(document.querySelector('.player-bar > .artwork-atmosphere')).opacity),
          geometry: nodes.slice(0, 6).map(node => {
            const { x, y, width, height } = node.getBoundingClientRect()
            return [x, y, width, height]
          }),
          colorTransitions: document.getAnimations().filter(animation => animation instanceof CSSTransition &&
            /color|fill|stroke|--ambient-tint/.test(animation.transitionProperty))
            .map(animation => [animation.transitionProperty, animation.effect.target.className]),
          audio: document.querySelector('audio') === window.themeAudio && !window.themeAudio.paused,
        })
        const frames = [sample(performance.now())]
        const interruptions = []
        const choose = index => document.querySelector(selectors[index]).click()
        for (let i = 0; i < burst; i++) choose(0)
        for (let i = 0; i < 160; i++) {
          frames.push(sample(await nextFrame()))
          if (interrupt && selectors.length > interruptions.length + 1 &&
              frames.at(-1).palette[0] !== frames.at(-2).palette[0] &&
              (!interruptions.length || i - interruptions.at(-1).index >= 3)) {
            const visibleLayers = () => layers().filter(([, opacity]) => opacity > 0)
            const before = [palette(), visibleLayers()]
            choose(interruptions.length + 1)
            interruptions.push({ index: i, before, after: [palette(), visibleLayers()] })
          }
          if (root.dataset.theme === until && !root.hasAttribute('data-theme-changing') &&
              interruptions.length === selectors.length - 1) return { frames, interruptions }
        }
        throw new Error('Transition did not finish: ' + until)
      }; true`)

      const record = (selectors, target, interrupt = false, burst = 1) =>
        read(`window.recordTheme(${JSON.stringify(selectors)}, ${JSON.stringify(target)}, ${interrupt}, ${burst})`)
      function check({ frames }, { animated = true, gradients = false } = {}) {
        const first = frames[0], last = frames.at(-1)
        assert.ok(frames.slice(1).every(frame => frame.audio && !frame.colorTransitions.length),
          JSON.stringify(frames.slice(1).filter(frame => !frame.audio || frame.colorTransitions.length)
            .map(frame => [frame.audio, frame.colorTransitions])))
        assert.ok(frames.every(frame => JSON.stringify(frame.geometry) === JSON.stringify(first.geometry)))
        const changed = frames.filter(frame => frame.palette[0] !== first.palette[0] && frame.palette[0] !== last.palette[0])
        assert.equal(changed.length > 0, animated)
        if (!animated) return
        const channel = value => parseInt(value.slice(1, 3), 16)
        for (const frame of changed) {
          const progress = (channel(frame.palette[0]) - channel(first.palette[0])) /
            (channel(last.palette[0]) - channel(first.palette[0]))
          if (!Number.isFinite(progress) || Math.abs(channel(last.palette[0]) - channel(first.palette[0])) < 50) continue
          for (const [index, value] of frame.palette.slice(1, 6).entries()) {
            const left = channel(first.palette[index + 1]), right = channel(last.palette[index + 1])
            assert.ok(Math.abs(channel(value) - (left + (right - left) * progress)) < 2.5, 'Shared palette progress')
          }
        }
        const interior = changed.find(frame => frame.paint[1][0] !== first.paint[1][0] && frame.paint[1][0] !== last.paint[1][0])
        assert.ok(interior, 'Titlebar paints an intermediate color')
        assert.notDeepEqual(interior.paint.slice(0, 5), last.paint.slice(0, 5))
        if (gradients) for (const [i, value] of interior.gradients.entries()) {
          assert.ok(value && value !== first.gradients[i] && value !== last.gradients[i], 'Gradient follows the palette')
        }
      }

      const rgba = color => {
        const values = color.match(/[\d.]+/g).map(Number)
        return [values[0], values[1], values[2], values[3] ?? 1]
      }
      const gradientStops = value => value.match(/rgba?\([^)]+\)/g).map(rgba)
      function checkLightPhoto({ frames }, toPhoto) {
        const first = frames[0], last = frames.at(-1)
        const alpha = frame => parseFloat(frame.palette[6])
        const middle = frames.filter(frame => alpha(frame) > 3 && alpha(frame) < 77)
        assert.ok(middle.length >= 2, 'Frames during the Light/photo transition')
        assert.ok(middle.some(frame => frame.halo > .8))
        assert.equal(last.halo, 0)
        function sharedColor(from, value, to, p) {
          for (let i = 0; i < 4; i++) assert.ok(Math.abs(value[i] - (from[i] + (to[i] - from[i]) * p)) < (i === 3 ? .007 : 2),
            JSON.stringify({ from, value, to, p }))
        }
        for (const frame of middle) {
          const progress = (alpha(frame) - alpha(first)) / (alpha(last) - alpha(first))
          for (const selector of Object.keys(first.fills)) {
            if (!first.fills[selector]) continue
            sharedColor(rgba(first.fills[selector]), rgba(frame.fills[selector]), rgba(last.fills[selector]), progress)
          }
          const left = gradientStops(first.resume), right = gradientStops(last.resume)
          gradientStops(frame.resume).forEach((stop, i) => sharedColor(left[i], stop, right[i], progress))
          assert.ok(Math.abs(frame.glow - (first.glow + (last.glow - first.glow) * progress)) < .001)
          assert.equal(frame.layers.length, 2)
          const [[oldPhoto, oldScene, oldBg], [newPhoto, newScene, newBg, newPhotoOpacity]] = frame.layers
          assert.ok(Math.abs(oldScene * (1 - newScene) - (1 - progress)) < .001)
          assert.ok(Math.abs(newScene - progress) < .001)
          assert.equal(oldBg, first.paint[0][0])
          assert.equal(newBg, last.paint[0][0])
          const picture = toPhoto ? newPhoto : oldPhoto
          assert.ok(picture.includes(automatic.imageHash))
          assert.equal(toPhoto ? newPhotoOpacity : frame.layers[0][3], .88)
        }
      }

      const [automatic, manual] = themes
      for (const id of ['monochrome', 'light', automatic.id, manual.id, 'lumen-default']) {
        const captionStart = nativeColors.length
        const result = await record(['.brand-theme'], id)
        check(result, { gradients: true })
        if (id === 'light') {
          assert.ok(result.frames.some(frame => frame.halo > .5), 'Text halo covers the low-contrast part of the fade')
          assert.equal(result.frames.at(-1).halo, 0)
        }
        assert.ok(new Set(nativeColors.slice(captionStart)).size > 2)
        assert.equal(nativeColors.at(-1), result.frames.at(-1).palette[4])
        if (!id.startsWith('custom-')) await screenshot(id)
        if (id === automatic.id) {
          checkLightPhoto(result, true)
          const reverse = await record(['.brand-theme'], 'light', false, 4)
          check(reverse, { gradients: true })
          checkLightPhoto(reverse, false)
          await record(['.brand-theme'], automatic.id)
        }
      }
      await click('.player-bar .speed-trigger')
      await wait("!!document.querySelector('.speed-popover:popover-open')")
      const menu = await record(['.brand-theme'], 'monochrome')
      check(menu)
      assert.ok(menu.frames.some(frame => frame.paint.at(-1)[0] !== menu.frames[0].paint.at(-1)[0] &&
        frame.paint.at(-1)[0] !== menu.frames.at(-1).paint.at(-1)[0]))
      await read("document.querySelector('.speed-popover:popover-open').hidePopover()")
      await nav('Статистика')
      await wait("!!document.querySelector('.statistics-bar span')")
      const graph = await record(['.brand-theme'], 'light')
      check(graph)
      assert.ok(graph.frames.some(frame => frame.paint.at(-1)[0] !== graph.frames[0].paint.at(-1)[0] &&
        frame.paint.at(-1)[0] !== graph.frames.at(-1).paint.at(-1)[0]))

      await nav('Настройки')
      await click('[data-category=appearance]')
      await wait("document.querySelectorAll('.custom-theme-select').length === 2")
      const custom = name => `.custom-theme-card:has(img[src*="${themes.find(theme => theme.name === name).imageHash}"]) .custom-theme-select`
      check(await record(['.brand-theme'], automatic.id))
      const photo = await record(['.brand-theme'], manual.id)
      check(photo)
      assert.equal(await read(`document.querySelector(${JSON.stringify(custom('Manual'))}).getAttribute('aria-pressed')`), 'true')
      assert.ok(photo.frames.some(frame => frame.layers.length === 2))
      for (const frame of photo.frames.filter(frame => frame.layers.length === 2)) {
        const [[oldImage, oldScene, , oldPhotoOpacity], [newImage, newScene, , newPhotoOpacity]] = frame.layers
        assert.ok(oldImage.includes(automatic.imageHash) && newImage.includes(manual.imageHash))
        const progress = (parseFloat(frame.palette[6]) - 80) / -20
        assert.ok(Math.abs(newScene * newPhotoOpacity - .65 * progress) < .001)
        assert.ok(Math.abs(oldScene * (1 - newScene) * oldPhotoOpacity - .88 * (1 - progress)) < .001)
      }
      if (process.env.LUMEN_TEST_SCREENSHOT) {
        await nav('Главная')
        await wait("!!document.querySelector('.home-activity-chart')")
        await screenshot('custom-manual')
        await nav('Настройки')
        await click('[data-category=appearance]')
      }
      const rapid = await record([standard('light'), custom('Auto'), standard('monochrome'), custom('Manual')], manual.id, true)
      assert.equal(rapid.interruptions.length, 3)
      for (const { before, after } of rapid.interruptions) assert.deepEqual(after, before)
      assert.equal(rapid.frames.at(-1).layers.length, 0)
      assert.equal(rapid.frames.at(-1).palette[0], manual.palette.bg)
      assert.ok(rapid.frames.every(frame => frame.audio))

      for (const [mode, duration, target] of [
        ['performance', '120ms', 'light'], ['ultra', '400ms', 'monochrome'],
        ['standard', '250ms', 'light'], ['custom', '200ms', 'monochrome'], ['off', null, 'lumen-default'],
      ]) {
        await click('[data-category=motion]')
        await click(mode === 'off' ? '#motion-enabled' : `.motion-mode input[value=${mode}]`)
        await wait(`(async () => (await window.lumen.settings()).motion.mode === '${mode}')()`)
        if (mode === 'custom') {
          await read(`(() => {
            const input = document.querySelector('input[type=number][aria-label="Скорость анимаций · значение"]')
            input.focus()
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '125')
            input.dispatchEvent(new Event('input', { bubbles: true }))
            input.blur()
          })()`)
          await wait("(async () => (await window.lumen.settings()).motion.speed === 125)()")
        }
        await click('[data-category=appearance]')
        if (duration) assert.equal(await read("document.documentElement.style.getPropertyValue('--motion-theme')"), duration)
        check(await record([standard(target)], target), { animated: mode !== 'off' })
      }
      const instantPhoto = await record([custom('Auto')], automatic.id)
      check(instantPhoto, { animated: false })
      assert.ok(instantPhoto.frames.every(frame => !frame.layers.length))
      assert.match(await read("getComputedStyle(document.querySelector('#lumen-wallpaper .theme-wallpaper-image'), '::before').backgroundImage"),
        new RegExp(automatic.imageHash))
      await read("const logo = document.querySelector('.brand-theme'); logo.click(); logo.click()")
      await wait("document.documentElement.dataset.theme === 'lumen-default'")
      await wait("(async () => (await window.lumen.settings()).theme === 'lumen-default')()")

      const modes = scope => read(`[...document.querySelectorAll(${JSON.stringify(scope + ' .transport-mode')})].map(node => {
        const dot = getComputedStyle(node, '::after')
        return { color: getComputedStyle(node).color, opacity: Number(dot.opacity), size: [dot.width, dot.height],
          bounds: node.getBoundingClientRect().toJSON(), repeatOne: !!node.querySelector('.lucide-repeat-1') }
      })`)
      const [shuffle, repeat] = ['.player-bar .transport-mode:first-child', '.player-bar .transport-mode:last-child']
      const inactive = await modes('.player-bar')
      assert.deepEqual(inactive.map(mode => mode.opacity), [0, 0])
      await click(shuffle)
      await click(repeat)
      const active = await modes('.player-bar')
      assert.deepEqual(active.map(mode => mode.bounds), inactive.map(mode => mode.bounds))
      assert.ok(active.every((mode, i) => mode.opacity === 1 && mode.color !== inactive[i].color))
      assert.equal(active[1].repeatOne, true)
      await click(repeat)
      assert.equal((await modes('.player-bar'))[1].repeatOne, false)
      assert.equal((await modes('.player-bar'))[1].opacity, 1)

      for (const [id, accent] of [['monochrome', 'rgb(255, 255, 255)'], ['light', 'rgb(24, 24, 27)']]) {
        await click(standard(id))
        await wait(`document.documentElement.dataset.theme === '${id}'`)
        await click('#enter-fullscreen')
        await wait("!!document.querySelector('.full-player:not(.full-preview-player)')")
        for (const scope of ['.player-bar', '.full-player']) {
          assert.ok((await modes(scope)).every(mode => mode.color === accent && mode.opacity === 1 &&
            mode.size.every(size => size === '4px')))
        }
        await click('#exit-fullscreen')
        await wait("!document.querySelector('.full-player')")
      }
      await click('[data-category=motion]')
      await click('.motion-mode input[value=standard]')
      await wait("document.documentElement.hasAttribute('data-motion-controls')")
      await click(shuffle)
      assert.ok(await read(`document.querySelector(${JSON.stringify(shuffle)}).getAnimations({ subtree: true })
        .some(animation => animation.transitionProperty === 'opacity')`))
      await wait(`getComputedStyle(document.querySelector(${JSON.stringify(shuffle)}), '::after').opacity === '0'`)
      console.log('PASS · Shuffle and repeat indicators, fixed button geometry, Light, Monochrome and both players')
      console.log('PASS · frame-by-frame theme palette, Wave, player, cards, chart, native caption, photo crossfade and interruptions')
      app.exit(0)
    } catch (error) {
      console.error(error)
      app.exit(1)
    }
  })
})

await import('../dist/main/index.mjs')
