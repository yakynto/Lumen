import { app, BrowserWindow, dialog } from 'electron'
import assert from 'node:assert/strict'
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'

app.setPath('userData', process.env.LUMEN_TEST_PROFILE)

app.once('browser-window-created', (_event, win) => {
  const contents = win.webContents
  const setTitleBarOverlay = win.setTitleBarOverlay.bind(win)
  let caption
  win.setTitleBarOverlay = options => { setTitleBarOverlay(options); caption = options }
  contents.setBackgroundThrottling(false)
  contents.once('did-finish-load', async () => {
    const read = async script => {
      try { return await contents.executeJavaScript(script, true) }
      catch (error) { throw new Error('Renderer check failed: ' + script, { cause: error }) }
    }
    const click = selector => read(`document.querySelector(${JSON.stringify(selector)}).click()`)
    const button = label => read(`Array.from(document.querySelectorAll('#custom-themes-heading ~ button, .custom-themes button'))
      .find(button => button.textContent.trim() === ${JSON.stringify(label)}).click()`)
    async function wait(expression) {
      for (let i = 0; i < 100; i++) {
        if (await read(expression)) return
        await delay(50)
      }
      assert.fail('Expected custom theme condition: ' + expression)
    }

    try {
      contents.session.enableNetworkEmulation({ offline: true })
      await wait("!!document.querySelector('.nav-item[aria-label=\"Настройки\"]')")
      await click('.nav-item[aria-label="Настройки"]')
      if (process.env.LUMEN_TEST_CUSTOM_THEMES === 'restart') {
        await wait("!!document.querySelector('.settings-index [data-category=fullscreen][aria-current=page]')")
      }
      await click('[data-category="appearance"]')
      await wait("!!document.querySelector('#custom-themes-heading')")
      const readThemes = () => read('window.lumen.customThemes()')
      const themeState = () => read(`({
        id: document.documentElement.dataset.theme,
        photo: document.documentElement.hasAttribute('data-theme-photo'),
        accent: getComputedStyle(document.documentElement).getPropertyValue('--accent'),
        background: getComputedStyle(document.documentElement).getPropertyValue('--bg'),
        text: getComputedStyle(document.documentElement).getPropertyValue('--text'),
        scheme: document.documentElement.style.colorScheme,
        image: getComputedStyle(document.querySelector('.theme-wallpaper-image'), '::before').backgroundImage,
      })`)
      const form = '.custom-theme-editor'
      if (process.env.LUMEN_TEST_CUSTOM_THEMES !== 'restart') {
        const standard = await read(`Array.from(document.querySelectorAll('.theme-picker .theme-thumbnail'), preview => {
          const { width, height, top } = preview.getBoundingClientRect()
          return { ratio: width / height, top, background: getComputedStyle(preview).backgroundColor }
        })`)
        assert.equal(standard.length, 3)
        assert.ok(standard.every(card => Math.abs(card.ratio - 16 / 9) < .02 && card.top === standard[0].top))
        assert.equal(new Set(standard.map(card => card.background)).size, 3)
        if (process.env.LUMEN_TEST_SCREENSHOT) {
          await read('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
          await writeFile(process.env.LUMEN_TEST_SCREENSHOT.replace(/\.png$/, '-standard.png'), (await contents.capturePage()).toPNG())
        }
        const categories = await read("Array.from(document.querySelectorAll('.settings-index button'), button => button.dataset.category)")
        assert.deepEqual(categories, ['general', 'appearance', 'motion', 'effects', 'playback', 'fullscreen', 'overlay', 'wave', 'local',
          'metadata', 'lyrics', 'providers', 'shortcuts', 'statistics', 'zapret', 'data'])
        for (const id of categories) {
          await click('[data-category="' + id + '"]')
          assert.deepEqual(await read("Array.from(document.querySelectorAll('.settings-content > .settings-group:not([hidden])'), node => node.id)"),
            ['settings-' + id])
        }
        await read(`(() => {
          const input = document.querySelector('.settings-search input')
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'таймлайн')
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })()`)
        await wait("!!document.querySelector('.settings-results button')")
        await click('.settings-results button')
        await wait("document.querySelector('.settings-index [aria-current=page]').dataset.category === 'fullscreen' && !!document.querySelector('.settings-match')")
        await read(`(() => {
          const input = document.querySelector('#settings-fullscreen input[type=number]')
          input.focus()
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '115')
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })()`)
        await read("document.querySelector('#settings-fullscreen input[type=number]').blur()")
        await wait("(async () => (await window.lumen.settings()).fullscreenScale === 115)()")
        await click('#settings-fullscreen button[aria-label="Сбросить · Масштаб всего плеера"]')
        await wait("(async () => (await window.lumen.settings()).fullscreenScale === 100)()")
        await click('[data-category="appearance"]')
        await click('.nav-item[aria-label="Главная"]')
        await click('.nav-item[aria-label="Настройки"]')
        await wait("document.querySelector('.settings-index [aria-current=page]').dataset.category === 'appearance'")
        win.setSize(680, 600)
        await wait("innerWidth <= 710")
        assert.equal(await read("document.querySelector('.main-view').clientWidth === document.querySelector('.main-view').scrollWidth"), true)
        contents.setZoomFactor(1.25)
        await wait("innerWidth < 600")
        assert.equal(await read("document.querySelector('.settings-content').clientWidth === document.querySelector('.settings-content').scrollWidth"), true)
        contents.setZoomFactor(1)
        win.setSize(1320, 820)
        await wait("innerWidth >= 1200")
        console.log('PASS · Settings categories, alias search, retained navigation and narrow layout')
      }
      const profile = app.getPath('userData')
      if (process.env.LUMEN_TEST_CUSTOM_THEMES === 'restart') {
        const [theme, legacy] = await readThemes()
        assert.equal(theme.name, 'Моя тема (копия)')
        assert.equal(theme.photo.blur, 32)
        assert.deepEqual([theme.photo.brightness, theme.photo.flipX, theme.photo.flipY, theme.photo.invert, theme.photo.fill],
          [160, true, true, true, 'stretch'])
        assert.equal(theme.colors.mode, 'manual')
        assert.equal(theme.colors.values.accent, '#123456')
        assert.equal(theme.colors.values.bg, '#232332')
        assert.equal(theme.colors.brightness, 112)
        assert.ok(legacy.lightness > 0)
        assert.ok(legacy.inverted.lightness > 0)
        assert.notEqual(legacy.dominant, '#7f7f7f')
        assert.notEqual(legacy.palette.bg, theme.palette.bg)
        assert.equal((await themeState()).accent, theme.palette.accent)
        assert.equal((await themeState()).id, theme.id)
        assert.equal((await themeState()).photo, true)
        assert.match((await themeState()).image, new RegExp(theme.imageHash))
        await wait("document.querySelector('.custom-theme-card img')?.naturalWidth > 0")
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fileURLToPath(new URL('./fixtures/Tone.wav', import.meta.url))] })
        await read(`(async () => {
          await window.lumen.importFiles()
          const track = (await window.lumen.library()).tracks[0]
          for (const action of [{ kind: 'favorite', track, value: true }, { kind: 'played', track },
            { kind: 'createPlaylist', name: 'Проверка карточек' }]) await window.lumen.updateLibrary(action)
          window.dispatchEvent(new Event('focus'))
        })()`)
        await click('[data-category="effects"]')
        await click('[data-preset="Winter"]')
        await click('[data-fx-link]')
        await wait("!!document.querySelector('.fx-scene')?.width")
        for (const [index, selectedTheme] of [[1, theme], [2, legacy], [1, theme]]) {
          await click('.nav-item[aria-label="Настройки"]')
          await click('[data-category="appearance"]')
          await click(`.custom-theme-card:nth-child(${index}) .custom-theme-select`)
          await wait(`document.documentElement.dataset.theme === '${selectedTheme.id}' &&
            !document.documentElement.hasAttribute('data-theme-changing')`)
          if (index === 2) {
            await click('[data-category="effects"]')
            await click('[data-preset="Deep Space"]')
          } else {
            assert.ok(await read('window.lumen.settings().then(s => s.effects.mix.layers.Snowfall.enabled)'))
          }
          await click('.nav-item[aria-label="Локальная музыка"]')
          await wait("!!document.querySelector('.track-menu-anchor > button')")
          await click('.track-menu-anchor > button')
          await click('.track-menu-add-playlist')
          await wait("!!document.querySelector('.add-to-playlists-dialog:modal')")
          assert.deepEqual(await read(`(() => {
            const style = getComputedStyle(document.querySelector('.add-to-playlists-dialog:modal'))
            const ctx = new OffscreenCanvas(1, 1).getContext('2d')
            ctx.fillStyle = style.backgroundColor
            ctx.fillRect(0, 0, 1, 1)
            return [style.getPropertyValue('--accent').trim(), ctx.getImageData(0, 0, 1, 1).data[3]]
          })()`), [selectedTheme.palette.accent, Math.round(255 * (100 - selectedTheme.photo.panels) / 100)])
          await click('.add-to-playlists-dialog button[aria-label="Закрыть"]')
          await wait("!document.querySelector('.add-to-playlists-dialog')")
        }
        const cards = '.home-playlists .playlist-card-item, .home-page .track-card'
        const backgrounds = () => read(`Array.from(document.querySelectorAll(${JSON.stringify(cards)}),
          card => getComputedStyle(card).backgroundColor)`)
        await click('.nav-item[aria-label="Главная"]')
        await wait(`document.querySelectorAll(${JSON.stringify(cards)}).length === 4`)
        assert.ok((await backgrounds()).every(color => color !== 'rgba(0, 0, 0, 0)'))
        const coverBounds = () => read(`Array.from(document.querySelectorAll('.home-page .track-card .cover'),
          cover => [cover.offsetWidth, cover.offsetHeight, getComputedStyle(cover).filter])`)
        const originalCovers = await coverBounds()
        await click('.nav-item[aria-label="Настройки"]')
        await click('.custom-theme-card:first-child .custom-theme-actions [aria-label^="Редактировать"]')
        await read(`(() => {
          const input = document.querySelector('input[type=range][aria-label="Прозрачность панелей"]')
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '100')
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })()`)
        await wait("document.documentElement.style.getPropertyValue('--theme-panel-transparency') === '100%'")
        await button('Сохранить тему')
        await wait("!document.querySelector('.custom-theme-editor')")
        await click('.nav-item[aria-label="Главная"]')
        await wait(`document.querySelectorAll(${JSON.stringify(cards)}).length === 4`)
        await read("document.querySelector('.home-page .track-card').focus()")
        assert.ok((await backgrounds()).every(color => /\/ 0\)$|^rgba\(0, 0, 0, 0\)$/.test(color)))
        assert.deepEqual(await coverBounds(), originalCovers)
        await click('.nav-item[aria-label="Настройки"]')
        await read('window.confirm = () => true; true')
        await click('.custom-theme-card:first-child .custom-theme-actions [aria-label^="Удалить"]')
        await wait("document.documentElement.dataset.theme === 'lumen-default'")
        await click('.custom-theme-actions [aria-label^="Удалить"]')
        await wait("!document.querySelector('.custom-theme-card')")
        assert.deepEqual(await readThemes(), [])
        assert.deepEqual(await readdir(join(profile, 'theme-images')), [])
        console.log('PASS · Custom theme restores after restart and deleting the last copy returns to the default theme')
        app.quit()
        return
      }

      const swatches = [['red', '#ff2424'], ['blue', '#2441ff'], ['green', '#1acd47'],
        ['violet', '#a42aff'], ['white', '#ffffff'], ['black', '#000000']]
      const fixtures = [['dark', 'png', ['#181b35']], ['light', 'jpeg', ['#fff8df']],
        ['color', 'webp', ['#cb4168', '#19b7c8', '#5835bc']],
        ...swatches.map(([name, color]) => [name, 'png', [color]])]
      for (const [name, format, colors] of fixtures) {
        const bytes = await read(`(async () => {
          const canvas = new OffscreenCanvas(120, 80)
          const ctx = canvas.getContext('2d')
          const colors = ${JSON.stringify(colors)}
          colors.forEach((color, i) => { ctx.fillStyle = color; ctx.fillRect(i * 40, 0, colors.length === 1 ? 120 : 40, 80) })
          const blob = await canvas.convertToBlob({ type: 'image/${format}', quality: .94 })
          if (blob.type !== 'image/${format}') throw new Error('Unsupported test fixture format')
          return Array.from(new Uint8Array(await blob.arrayBuffer()))
        })()`)
        await writeFile(join(profile, `${name}.${format}`), Uint8Array.from(bytes))
      }
      assert.equal(await read('window.lumen.stageThemeImage(new Uint8Array(32)).then(() => false, () => true)'), true)
      const defaultState = await themeState()
      await button('Создать свою тему')
      await wait(`!!document.querySelector('${form}')`)
      const fill = (selector, value) => read(`(() => {
        const input = document.querySelector(${JSON.stringify(selector)})
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)})
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      await fill(form + ' input.select', 'Проверка отмены')
      contents.debugger.attach('1.3')
      async function pick(path) {
        const { root } = await contents.debugger.sendCommand('DOM.getDocument')
        const { nodeId } = await contents.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: form + ' input[type=file]' })
        await contents.debugger.sendCommand('DOM.setFileInputFiles', { files: [path], nodeId })
      }
      const accents = new Set()
      try {
        const swatchPalettes = new Map()
        for (const [name] of swatches) {
          const previous = (await themeState()).image
          await pick(join(profile, name + '.png'))
          await wait(`getComputedStyle(document.querySelector('.theme-wallpaper-image'), '::before').backgroundImage !== ${JSON.stringify(previous)}`)
          swatchPalettes.set(name, await themeState())
        }
        assert.equal(new Set([...swatchPalettes.values()].map(theme => theme.background)).size, 6)
        const rgb = color => color.slice(1).match(/../g).map(channel => parseInt(channel, 16))
        for (const [name, channel] of [['red', 0], ['blue', 2], ['green', 1], ['violet', 2]]) {
          const colors = rgb(swatchPalettes.get(name).accent)
          assert.equal(colors[channel], Math.max(...colors))
        }
        for (const name of ['white', 'black']) {
          assert.equal(new Set(rgb(swatchPalettes.get(name).accent)).size, 1)
          assert.equal(new Set(rgb(swatchPalettes.get(name).background)).size, 1)
          assert.equal(swatchPalettes.get(name).scheme, name === 'white' ? 'light' : 'dark')
        }
        const lastSwatch = (await themeState()).image
        await pick(join(profile, 'dark.png'))
        await wait(`getComputedStyle(document.querySelector('.theme-wallpaper-image'), '::before').backgroundImage !== ${JSON.stringify(lastSwatch)}`)
        accents.add((await themeState()).accent)
        assert.equal((await themeState()).photo, true)
        assert.deepEqual(await readThemes(), [])
        await button('Отмена')
        await button('Закрыть без сохранения')
        assert.deepEqual(await themeState(), defaultState)
        const defaultText = await read("document.documentElement.style.getPropertyValue('--text')")
        for (let i = 0; i < 50 && caption?.symbolColor !== defaultText; i++) await delay(20)
        assert.deepEqual(caption, { color: '#00000000', symbolColor: defaultText, height: 38 })
        await button('Создать свою тему')
        await fill(form + ' input.select', 'Фотография')
        await pick(join(profile, 'light.jpeg'))
        await wait("document.querySelector('.custom-theme-drop img')?.naturalWidth > 0")
        accents.add((await themeState()).accent)
        const previous = (await themeState()).image
        const { x, y } = await read(`(() => {
          const zone = document.querySelector('.custom-theme-drop')
          zone.scrollIntoView({ block: 'center' })
          const rect = zone.getBoundingClientRect()
          return { x: rect.left + 12, y: rect.top + 12 }
        })()`)
        for (const type of ['dragEnter', 'dragOver', 'drop']) {
          await contents.debugger.sendCommand('Input.dispatchDragEvent', {
            type, x, y, data: { items: [], files: [join(profile, 'color.webp')], dragOperationsMask: 1 },
          })
        }
        await wait(`getComputedStyle(document.querySelector('.theme-wallpaper-image'), '::before').backgroundImage !== ${JSON.stringify(previous)}`)
        accents.add((await themeState()).accent)
        assert.equal(accents.size, 3)
      } finally { contents.debugger.detach() }

      const check = form + ' input[type=checkbox]'
      const accent = (await themeState()).accent
      const sampleBackground = async () => {
        const area = await read(`(() => {
          const rect = document.querySelector('.theme-preview-app').getBoundingClientRect()
          return { x: Math.floor(rect.right - 28), y: Math.floor(rect.bottom - 58), width: 3, height: 3 }
        })()`)
        return (await contents.capturePage(area)).toBitmap().toString('hex')
      }
      const backgroundWithPhoto = await sampleBackground()
      await click(check)
      assert.equal((await themeState()).photo, false)
      assert.equal((await themeState()).accent, accent)
      let backgroundWithoutPhoto = await sampleBackground()
      for (let i = 0; i < 25 && backgroundWithoutPhoto === backgroundWithPhoto; i++) {
        await delay(30)
        backgroundWithoutPhoto = await sampleBackground()
      }
      assert.notEqual(backgroundWithoutPhoto, backgroundWithPhoto)
      await click(check)
      await fill(form + ' input[type=range]', '32')
      assert.equal(await read("document.documentElement.style.getPropertyValue('--theme-photo-blur')"), '32px')
      const wallpaper = () => read(`(() => {
        const style = getComputedStyle(document.querySelector('.theme-wallpaper-image'), '::before')
        return { filter: style.filter, size: style.backgroundSize, transform: style.transform }
      })()`)
      const fitPhoto = mode => read(`(() => {
        const input = document.querySelector('[aria-label="Режим заполнения фона"]')
        input.value = ${JSON.stringify(mode)}
        input.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      const tryEffects = async (automatic = false) => {
        const before = await themeState()
        await fill('[aria-label="Яркость изображения"]', '160')
        for (const effect of ['Отражение по горизонтали', 'Отражение по вертикали', 'Инверсия цветов']) {
          await click('[aria-label="' + effect + '"]')
        }
        await fitPhoto('contain')
        assert.equal((await wallpaper()).size, 'contain')
        await fitPhoto('stretch')
        const styled = await wallpaper()
        assert.equal(styled.size, '100% 100%')
        assert.match(styled.filter, /brightness\(1\.6\).*invert\(1\)/)
        assert.equal(styled.transform, 'matrix(-1, 0, 0, -1, 0, 0)')
        if (automatic) {
          assert.notEqual((await themeState()).accent, before.accent)
          assert.notEqual((await themeState()).background, before.background)
          await click('[aria-label="Инверсия цветов"]')
          assert.deepEqual(await themeState(), before)
        } else assert.deepEqual(await themeState(), before)
      }
      await tryEffects(true)
      await button('Сбросить параметры')
      assert.equal(await read("document.documentElement.style.getPropertyValue('--theme-photo-blur')"), '8px')
      assert.equal((await wallpaper()).size, 'cover')
      assert.match((await wallpaper()).filter, /brightness\(1\).*invert\(0\)/)
      await fill(form + ' input[type=range]', '32')
      const paletteMode = mode => read(`(() => {
        const select = document.querySelector('.custom-interface-colors select')
        select.value = '${mode}'
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      const photoSettings = (await themeState()).image
      await paletteMode('manual')
      await fill('[aria-label="Основной текст · HEX"]', '#abcdef')
      for (let i = 0; i < 50 && caption?.symbolColor !== '#abcdef'; i++) await delay(20)
      assert.deepEqual(caption, { color: '#00000000', symbolColor: '#abcdef', height: 38 })
      assert.equal(await read("window.lumen.previewCaptionColor('black').then(() => false, () => true)"), true)
      const currentCaption = caption
      const opaqueBar = await read("getComputedStyle(document.querySelector('.titlebar')).backgroundColor")
      const waveSurface = "getComputedStyle(document.querySelector('.wave-theme-sample')).backgroundColor"
      const waveGlow = "getComputedStyle(document.querySelector('.wave-theme-sample .wave-visual')).backgroundImage"
      const opaqueWave = await read(waveSurface)
      const automaticGlow = await read(waveGlow)
      await fill('input[type=range][aria-label="Прозрачность панелей"]', '60')
      assert.notEqual(await read("getComputedStyle(document.querySelector('.titlebar')).backgroundColor"), opaqueBar)
      assert.notEqual(await read(waveSurface), opaqueWave)
      assert.equal(caption, currentCaption)
      await fill('[aria-label="Основной фон · HEX"]', '#232332')
      assert.equal(await read("document.documentElement.style.getPropertyValue('--bg')"), '#232332')
      await fill('[aria-label="Акцент"]', '#123456')
      assert.equal((await themeState()).accent, '#123456')
      assert.notEqual(await read(waveGlow), automaticGlow)
      assert.equal(await read("getComputedStyle(document.querySelector('.theme-preview-app .theme-wallpaper')).position"), 'absolute')
      if (process.env.LUMEN_TEST_SCREENSHOT) {
        await delay(220)
        await writeFile(process.env.LUMEN_TEST_SCREENSHOT, (await contents.capturePage()).toPNG())
      }
      for (const [label, value] of [['Яркость интерфейса', '112'], ['Насыщенность интерфейса', '75'], ['Цветовой оттенок интерфейса', '45']]) {
        await fill(`[aria-label="${label}"]`, value)
      }
      assert.notEqual((await themeState()).accent, '#123456')
      assert.equal((await themeState()).image, photoSettings)
      assert.equal(await read("document.documentElement.style.getPropertyValue('--theme-photo-blur')"), '32px')
      await paletteMode('automatic')
      await paletteMode('manual')
      assert.equal(await read("document.querySelector('[aria-label=\"Основной фон · HEX\"]').value"), '#232332')
      await button('Восстановить цвета из изображения')
      assert.equal((await themeState()).accent, accent)
      assert.equal(await read("document.documentElement.style.getPropertyValue('--theme-photo-blur')"), '32px')
      const generatedText = (await themeState()).text
      for (let i = 0; i < 50 && caption?.symbolColor !== generatedText; i++) await delay(20)
      assert.deepEqual(caption, { color: '#00000000', symbolColor: generatedText, height: 38 })
      await paletteMode('manual')
      await fill('[aria-label="Основной фон · HEX"]', '#232332')
      await fill('[aria-label="Акцент"]', '#123456')
      await fill('[aria-label="Яркость интерфейса"]', '112')
      await tryEffects()
      await button('Сохранить тему')
      await wait("!!document.querySelector('.custom-theme-select[aria-pressed=true]')")
      let [theme] = await readThemes()
      assert.match(theme.id, /^custom-/)
      assert.equal(theme.photo.blur, 32)
      assert.equal(theme.colors.values.accent, '#123456')
      const files = await readdir(join(profile, 'theme-images'))
      assert.deepEqual(files.sort(), [theme.imageHash + '-thumb.jpg', theme.imageHash + '.jpg'])
      await unlink(join(profile, 'color.webp'))
      await click('.custom-theme-actions [aria-label^="Редактировать"]')
      await fill(form + ' input.select', 'Моя тема')
      await button('Сохранить тему')
      await wait("document.querySelector('.custom-theme-select')?.textContent.includes('Моя тема')")
      await click('.custom-theme-actions [aria-label^="Дублировать"]')
      await wait("document.querySelectorAll('.custom-theme-card').length === 2")
      const themes = await readThemes()
      theme = themes[1]
      assert.equal(theme.imageHash, themes[0].imageHash)
      await click('.brand-theme')
      await wait(`document.documentElement.dataset.theme === '${theme.id}'`)
      await read('window.lumen.overlay.preview()')
      const overlay = BrowserWindow.getAllWindows().find(window => window.getTitle() === 'Lumen Overlay')
      const readOverlay = expression => overlay.webContents.executeJavaScript(expression, true)
      const overlayAccent = () => readOverlay(`getComputedStyle(document.querySelector('.overlay-player') ?? document.body)
        .getPropertyValue('--overlay-accent').trim()`)
      for (let attempt = 0; attempt < 50 && await overlayAccent() !== theme.palette.accent; attempt++) await delay(50)
      assert.equal(await overlayAccent(), theme.palette.accent)
      assert.equal(await readOverlay('document.documentElement.dataset.theme'), theme.id)
      await readOverlay('window.lumenOverlay.command({ kind: "hide" })')
      console.log('PASS · Overlay reflects the saved custom palette')
      await click('.player-bar .speed-trigger')
      await wait("!!document.querySelector('.speed-popover:popover-open')")
      assert.deepEqual(await read(`(() => {
        const panel = document.querySelector('.speed-popover:popover-open')
        const tokens = getComputedStyle(panel)
        const fill = getComputedStyle(panel.querySelector('.speed-rail i'))
        return [tokens.getPropertyValue('--theme-panel-transparency').trim(),
          tokens.getPropertyValue('--accent').trim(), fill.backgroundColor]
      })()`), [theme.photo.panels + '%', theme.palette.accent, await read(`(() => {
        const paint = document.createElement('span')
        paint.style.color = ${JSON.stringify(theme.palette.accent)}
        document.body.append(paint)
        const color = getComputedStyle(paint).color
        paint.remove()
        return color
      })()`)])
      await read("document.querySelector('.speed-popover:popover-open').hidePopover()")
      const archive = join(profile, 'preview.lumentheme')
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: archive })
      await click('.custom-theme-card:nth-child(2) [aria-label^="Экспорт темы"]')
      for (let attempt = 0; attempt < 30; attempt++) {
        try { await readFile(archive); break } catch { await delay(50) }
      }
      const exported = JSON.parse(await readFile(archive, 'utf8'))
      assert.equal(exported.format, 'lumen-theme')
      assert.equal(exported.settings.photo.blur, theme.photo.blur)
      assert.deepEqual(exported.palette, theme.palette)
      assert.ok(Buffer.from(exported.image, 'base64').length > 100)
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [archive] })
      await button('Импорт темы')
      await wait("document.querySelectorAll('.custom-theme-card').length === 3")
      const restored = (await readThemes()).at(-1)
      assert.deepEqual(restored.palette, theme.palette)
      assert.deepEqual(restored.photo, theme.photo)
      assert.deepEqual(restored.colors, theme.colors)
      await click('.custom-theme-card:nth-child(2) .custom-theme-select')
      await click('.brand-theme')
      await wait(`document.documentElement.dataset.theme === '${restored.id}'`)
      await read("window.confirm = () => true; true")
      await click('.custom-theme-card:nth-child(3) .custom-theme-actions [aria-label^="Удалить"]')
      await wait("document.querySelectorAll('.custom-theme-card').length === 2")
      await click('.custom-theme-card:nth-child(2) .custom-theme-select')
      await wait(`document.documentElement.dataset.theme === '${theme.id}'`)
      const invalid = join(profile, 'invalid.lumentheme')
      await writeFile(invalid, JSON.stringify({ ...exported, palette: { ...exported.palette, bg: 'url(https://example.test/)' } }))
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [invalid] })
      assert.equal(await read('window.lumen.importCustomTheme().then(() => false, () => true)'), true)
      assert.equal((await readThemes()).length, 2)
      await read("window.confirm = () => false; true")
      await click('.custom-theme-card:first-child .custom-theme-actions [aria-label^="Удалить"]')
      assert.equal((await readThemes()).length, 2)
      await read("window.confirm = () => true; true")
      await click('.custom-theme-card:first-child .custom-theme-actions [aria-label^="Удалить"]')
      await wait("document.querySelectorAll('.custom-theme-card').length === 1")
      await click('input[name=lumen-theme][value=light]')
      await click('.brand-theme')
      await wait(`document.documentElement.dataset.theme === '${theme.id}'`)
      assert.deepEqual((await readdir(join(profile, 'theme-images'))).sort(), files.sort())
      await click('[data-category="fullscreen"]')
      await click('input[name="fullscreen-style"][value="ambient-glow"]')
      await read(`(() => {
        const select = Array.from(document.querySelectorAll('.settings-fullscreen select'))
          .find(select => Array.from(select.options).some(option => option.value === 'artwork'))
        select.value = 'theme'
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      await click('#open-fullscreen-preview')
      await wait("!!document.querySelector('.full-player[data-fullscreen-style=ambient-glow][data-background-source=theme]')")
      assert.equal(await read("getComputedStyle(document.querySelector('.theme-wallpaper-image'), '::before').visibility"), 'hidden')
      await click('#exit-fullscreen')
      await wait("!document.querySelector('.full-player')")
      assert.equal(await read("getComputedStyle(document.querySelector('.theme-wallpaper-image'), '::before').visibility"), 'visible')
      const { lightness: _previousAnalysis, inverted: _previousInversion, ...legacyDraft } = theme
      const legacy = { ...legacyDraft, id: 'custom-b47145c3-250e-4379-8e2d-5857673029ee',
        name: 'Старая автоматическая тема', dominant: '#7f7f7f',
        colors: { mode: 'automatic', values: {}, brightness: 100, saturation: 100, hue: 0 } }
      const db = new DatabaseSync(join(profile, 'library.sqlite'))
      try { db.prepare('INSERT INTO custom_themes (id, value) VALUES (?, ?)').run(legacy.id, JSON.stringify(legacy)) }
      finally { db.close() }
      console.log('PASS · Local PNG, JPEG and WebP loading, drop, preview, reset, cancellation, save, rename, duplicate and delete')
      app.quit()
    } catch (error) { console.error(error); app.exit(1) }
  })
})

await import('../dist/main/index.mjs')
