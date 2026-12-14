import { app, dialog } from 'electron'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { checkMovingProgress } from './progress-electron.mjs'

const profile = process.env.LUMEN_TEST_PROFILE
app.setPath('userData', profile)
const timeout = setTimeout(() => { console.error('Lumen Layout smoke test timed out'); app.exit(1) }, 32_000)
const fixtureTitle = 'The Shape of Silence — A Long Night on the Coast, Before the Morning Comes'
const screenshotDir = process.env.LUMEN_PRESET_SCREENSHOTS
const selector = id => `.full-player .layout-canvas [data-layout-part="${id}"]`
const parts = ['cover', 'title', 'artist', 'favorite', 'progress', 'elapsed', 'duration', 'play', 'previous', 'next',
  'shuffle', 'repeat', 'volume', 'speed', 'queue', 'logo', 'wave-badge', 'wave-dislike', 'wave-rebuild', 'wave-settings']

app.once('browser-window-created', (_event, window) => {
  const contents = window.webContents
  contents.once('did-finish-load', async () => {
    const read = script => contents.executeJavaScript(script, true)
    const query = value => 'document.querySelector(' + JSON.stringify(value) + ')'
    const click = async value => read(query(value) + '.click()')
    async function capture(name) {
      if (!screenshotDir) return
      await mkdir(screenshotDir, { recursive: true })
      await delay(240)
      const image = await contents.capturePage()
      await writeFile(join(screenshotDir, name + '.png'), image.resize({ width: 1280 }).toPNG())
    }
    async function wait(script) {
      for (let i = 0; i < 80; i++) {
        const result = await read(`Boolean(${script})`)
        if (result) return result
        await delay(50)
      }
      assert.fail(script)
    }
    const saved = "JSON.parse(localStorage.getItem('lumen-fullscreen-layouts-v1'))"
    const openEditor = '.full-player .layout-surface'
    const original = '.full-player .full-stage .feature-cover'
    const active = '.layout-library select'
    async function setInput(target, value) {
      await read(`(() => {
        const element = ${query(target)}
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, ${JSON.stringify(value)})
        element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
      })()`)
    }
    const point = async target => read(`(() => {
      const {x,y,width,height} = ${query(target)}.getBoundingClientRect()
      return { x: Math.round(x + width/2), y: Math.round(y + height/2) }
    })()`)
    async function drag(target, dx, dy, modifiers = []) {
      const { x, y } = await point(target)
      const button = 'left'
      contents.sendInputEvent({ type: 'mouseMove', x, y })
      contents.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount: 1, modifiers })
      if (dx || dy) {
        await delay(20)
        contents.sendInputEvent({ type: 'mouseMove', x: x + dx, y: y + dy, movementX: dx, movementY: dy, modifiers: ['leftButtonDown', ...modifiers] })
        await delay(20)
      }
      contents.sendInputEvent({ type: 'mouseUp', x: x + dx, y: y + dy, button, clickCount: 1, modifiers })
    }
    const keyboard = async (code, key, options = {}) => read(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', ${JSON.stringify({
      bubbles: true, cancelable: true, code, key, ...options,
    })}))`)
    try {
      await wait(query('.nav-item[aria-label="Настройки"]'))
      if (process.env.LUMEN_TEST_LAYOUT === 'restart') {
        await wait(`${saved}?.layouts.find(layout => layout.id === ${saved}.active)?.name === 'Round trip'`)
        await wait("document.documentElement.dataset.theme?.startsWith('custom-')")
        await click('#enter-fullscreen')
        await wait(query('.full-player [data-layout-part="title"]'))
        assert.equal(await read(`!!${query(openEditor)}`), false)
        assert.equal(await read("getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()"), '#bd50af')
        console.log('PASS · Custom fullscreen composition and user theme restored on restart')
        clearTimeout(timeout)
        app.quit()
        return
      }
      await read("window.lumen.updateSettings({ motion: { mode: 'off' } })")
      const source = await readFile(new URL('./fixtures/Tone.wav', import.meta.url))
      const pcm = Buffer.concat([source.subarray(0, 44), ...Array(600).fill(source.subarray(44))])
      pcm.writeUInt32LE(pcm.length - 44, 40)
      const artwork = await readFile(new URL('../src/renderer/assets/vinyl.jpg', import.meta.url))
      const frames = [
        ['TIT2', Buffer.from('\x00' + fixtureTitle.replace(' — ', ' - '), 'latin1')],
        ['TPE1', Buffer.from('\x00North Atlantic Quartet', 'latin1')],
        ['APIC', Buffer.concat([Buffer.from('\x00image/jpeg\x00\x03\x00', 'latin1'), artwork])],
      ].map(([kind, body]) => {
        const header = Buffer.concat([Buffer.from(kind), Buffer.alloc(6)])
        header.writeUInt32BE(body.length, 4)
        return Buffer.concat([header, body])
      })
      const size = frames.reduce((length, frame) => length + frame.length, 0)
      const id3 = Buffer.from([73, 68, 51, 3, 0, 0, size >> 21 & 127, size >> 14 & 127, size >> 7 & 127, size & 127])
      const chunk = Buffer.from('id3 \0\0\0\0', 'latin1')
      chunk.writeUInt32LE(size + id3.length, 4)
      const tone = Buffer.concat([pcm, chunk, id3, ...frames, Buffer.alloc(size % 2)])
      tone.writeUInt32LE(tone.length - 8, 4)
      const track = join(profile, 'Layout tone.wav')
      await writeFile(track, tone)
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [track] })
      await click('.nav-item[aria-label="Локальная музыка"]')
      await wait(query('[data-import-files]:enabled'))
      await click('[data-import-files]')
      const trackRow = '.track-identity[title^="The Shape of Silence"]'
      await wait(query(trackRow))
      await read(query(trackRow) + '.dispatchEvent(new MouseEvent("dblclick", {bubbles:true}))')
      await wait("navigator.mediaSession.playbackState === 'playing'")
      await click('#enter-fullscreen')
      await wait(query(original))
      const classicGeometry = () => read(`[
        '.full-header .brand-theme', '.full-stage .feature-cover', '.full-stage .full-track-title',
        '.full-stage .progress input', '.full-stage .transport', '.full-stage .volume',
        '.full-stage .volume input', '.full-stage .speed-trigger', '.full-classic-footer .full-queue-toggle'
      ].map(selector => document.querySelector('.full-player ' + selector).getBoundingClientRect().toJSON())`)
      const initialClassic = await classicGeometry()
      assert.equal(initialClassic[0].y, 8)
      assert.ok(Math.abs((initialClassic[5].left + initialClassic[5].right) / 2 - await read('innerWidth / 2')) < .5)
      assert.equal(await read(`(() => {
        const pencil = document.getElementById('edit-fullscreen-layout').getBoundingClientRect()
        const exit = document.getElementById('exit-fullscreen').getBoundingClientRect()
        return pencil.right === exit.left && pencil.top === exit.top && pencil.left > innerWidth / 2
      })()`), true)
      await click('#edit-fullscreen-layout')
      await wait(query(openEditor))
      await wait(query(selector('logo') + '[data-follows-classic]'))
      assert.deepEqual(await classicGeometry(), initialClassic)
      const actualLogo = '.full-player .full-header .brand-theme'
      await drag(selector('logo'), 10, 70)
      await wait(query(actualLogo + '[data-layout-suppressed]'))
      await click('.layout-toolbar [aria-label="Сбросить компоновку"]')
      await wait(`!${query(actualLogo + '[data-layout-suppressed]')}`)
      assert.deepEqual(await classicGeometry(), initialClassic)
      console.log('PASS · Classic logo, volume slider, speed and other elements preserve native geometry in the editor and after Reset')
      const grid = '.layout-toolbar [aria-label="Сетка"]'
      const gridLayer = '.full-player .layout-grid'
      const canvas = '.full-player .layout-canvas'
      const workspace = '.layout-workspace'
      const inspector = '.layout-inspector'
      const checkGrid = step => wait(`(() => {
        const layer = ${query(gridLayer)}
        if (!layer) return false
        const stage = ${query(workspace)}
        const drawing = layer.getBoundingClientRect()
        const viewport = stage.getBoundingClientRect()
        const plane = ${query(canvas)}.getBoundingClientRect()
        const style = getComputedStyle(layer)
        const last = value => value.split(',').at(-1).trim()
        return drawing.top === 0 && drawing.left === viewport.left &&
          drawing.right === viewport.right && drawing.bottom === innerHeight &&
          last(style.backgroundSize) === '${step}px ${step}px' &&
          Math.abs(parseFloat(last(style.backgroundPositionX)) - (plane.left - drawing.left)) < 1 &&
          Math.abs(parseFloat(last(style.backgroundPositionY)) - (plane.top - drawing.top)) < 1
      })()`)
      await wait(`(() => {
        const toolbar = document.querySelector('.layout-toolbar').getBoundingClientRect()
        const stage = document.querySelector('.layout-workspace').getBoundingClientRect()
        const dock = ${query(inspector)}.getBoundingClientRect()
        return toolbar.bottom <= dock.top && stage.right <= dock.left &&
          Math.abs(toolbar.left + toolbar.width / 2 - stage.width / 2) < 1 &&
          Math.abs(${query(canvas)}.getBoundingClientRect().width - innerWidth) < 1
      })()`)
      for (const step of [16, 24, 32, 48]) {
        await setInput('.layout-guides select', String(step))
        await checkGrid(step)
      }
      await read(query(workspace) + '.scrollTo(55, 0)')
      await wait(query(workspace) + '.scrollLeft === 55')
      await checkGrid(48)
      await read(query(workspace) + '.scrollTo(0, 0)')
      await checkGrid(48)
      const leftFullscreen = once(window, 'leave-full-screen')
      window.setFullScreen(false)
      await leftFullscreen
      window.setContentSize(880, 620)
      await wait('innerHeight === 620')
      await checkGrid(48)
      const enteredFullscreen = once(window, 'enter-full-screen')
      window.setFullScreen(true)
      await enteredFullscreen
      await checkGrid(48)
      await drag(grid, 0, 0)
      await wait(`!${query(gridLayer)}`)
      await drag(grid, 0, 0)
      await checkGrid(48)
      await setInput('.layout-toolbar select', 'Horizontal')
      await wait(`${query(canvas)}?.dataset.adaptivePreset === 'Horizontal'`)
      for (const label of ['Привязка к центру', 'Умные направляющие']) {
        await read(`[...document.querySelectorAll('.layout-guides label')].find(label => label.textContent.trim() === ${JSON.stringify(label)}).querySelector('input').click()`)
      }
      await drag(selector('cover'), 25, 30)
      await wait(`(() => {
        const stage = ${query(canvas)}.getBoundingClientRect()
        const box = ${query(selector('cover'))}.getBoundingClientRect()
        const onGrid = value => Math.abs(value - Math.round(value / 48) * 48) < 1
        return onGrid(box.left + box.width / 2 - stage.left) && onGrid(box.top + box.height / 2 - stage.top)
      })()`)
      await read("document.querySelector('.layout-guides input[type=checkbox]').click()")
      await click('.layout-toolbar [aria-label="Выбор элемента и свойства"]')
      await wait(`!${query(inspector)}`)
      await checkGrid(48)
      console.log('PASS · Full-height grid below the toolbar, in fullscreen and windowed mode, with matching snap coordinates')
      for (const part of ['wave-dislike', 'wave-rebuild', 'wave-settings']) {
        await wait(`(() => {
          const item = ${query(selector(part))}
          const button = item.querySelector('button').getBoundingClientRect()
          const frame = item.getBoundingClientRect()
          return button.width >= 24 && button.width <= 44 && Math.abs(button.width - button.height) < 1 &&
            Math.abs(frame.width - button.width) < 1 && Math.abs(frame.height - button.height) < 1
        })()`)
      }
      for (const part of parts) {
        const target = selector(part)
        const before = await read(query(target) + '.style.left')
        const direction = part === 'queue' ? -14 : 14
        await drag(target, direction, 3)
        await wait(`${query(target)}.style.left !== ${JSON.stringify(before)}`)
        await keyboard('KeyZ', 'z', { ctrlKey: true })
        await wait(`${query(target)}.style.left === ${JSON.stringify(before)}`)
      }
      const cover = selector('cover')
      await drag(cover, 0, 0)
      const oldWidth = await read(query(cover) + '.style.width')
      await drag(cover + ' [data-corner="1,1"]', 24, 18)
      await wait(`${query(cover)}.style.width !== ${JSON.stringify(oldWidth)}`)
      const resized = await read(query(cover) + '.style.width')
      await keyboard('KeyZ', 'z', { ctrlKey: true })
      await wait(`${query(cover)}.style.width === ${JSON.stringify(oldWidth)}`)
      await keyboard('KeyZ', 'Z', { ctrlKey: true, shiftKey: true })
      await wait(`${query(cover)}.style.width === ${JSON.stringify(resized)}`)
      await drag(selector('title'), 0, 0, ['shift'])
      assert.equal(await read("document.querySelectorAll('.full-player .layout-handle').length"), 4)
      await click('.layout-toolbar [aria-label="Выбор элемента и свойства"]')
      await wait(query('.layout-properties h2'))
      await read("[...document.querySelectorAll('.layout-properties button')].find(button => button.textContent.trim() === 'Сгруппировать').click()")
      await click('.layout-toolbar [aria-label="Выбор элемента и свойства"]')
      const groupCover = await read(query(cover) + '.style.left')
      const groupTitle = await read(query(selector('title')) + '.style.left')
      await drag(cover, -20, 0)
      await wait(`${query(cover)}.style.left !== ${JSON.stringify(groupCover)} && ${query(selector('title'))}.style.left !== ${JSON.stringify(groupTitle)}`)
      assert.equal(await read("navigator.mediaSession.playbackState"), 'playing')
      await drag(selector('progress'), 0, 0)
      await click('.layout-toolbar [aria-label="Выбор элемента и свойства"]')
      await wait(query('.layout-properties h2'))
      await read("[...document.querySelectorAll('.layout-properties label')].find(label => label.textContent.trim() === 'Закрепить положение').querySelector('input').click()")
      await wait(query(selector('progress') + '[data-locked]'))
      await click('.layout-toolbar [aria-label="Выбор элемента и свойства"]')
      const locked = await read(query(selector('progress')) + '.style.left')
      await drag(selector('progress'), 35, 0)
      assert.equal(await read(query(selector('progress')) + '.style.left'), locked)
      await drag(selector('logo'), 0, 0)
      const previousLogo = await read(query(selector('logo')) + '.style.left')
      await keyboard('ArrowRight', 'ArrowRight')
      await wait(`${query(selector('logo'))}.style.left !== ${JSON.stringify(previousLogo)}`)
      await keyboard('Escape', 'Escape')
      await wait(query(original))
      assert.equal(await read(saved), null)
      console.log('PASS · All 20 elements drag with the mouse, corner resize, grouping, undo/redo and cancel while audio plays')

      await click('#exit-fullscreen')
      await wait(`!${query('.full-player')}`)
      await click('.nav-item[aria-label="Настройки"]')
      await read("window.lumen.updateSettings({ motion: { mode: 'standard' } })")
      await click('[data-category="effects"]')
      await click('[data-preset="Autumn Breeze"]')
      await click('[data-category="fullscreen"]')
      const scaleInput = '.settings-fullscreen input[aria-label="Масштаб всего плеера"]'
      const changeScale = async scale => {
        await setInput(scaleInput, String(scale))
        await wait(`window.lumen.settings().then(value => value.fullscreenScale === ${scale})`)
      }
      for (const preset of ['Horizontal', 'Minimal', 'Cinematic']) {
        await setInput(active, preset)
        await wait(`${saved}?.active === '${preset}'`)
        await click('#open-fullscreen-preview')
        await wait(`${query(canvas)}?.dataset.adaptivePreset === '${preset}' &&
          ${query(selector('cover') + ' .cover-front[data-ready=true]')}?.naturalWidth > 0`)
        const verify = `(() => {
          const plane = ${query(canvas)}.getBoundingClientRect()
          const items = Object.fromEntries([...document.querySelectorAll('.full-player [data-layout-part]:not([hidden])')]
            .map(node => [node.dataset.layoutPart, node.getBoundingClientRect()]))
          const { cover, title, artist, favorite, play, previous, next, progress, volume, queue } = items
          const center = box => box.left + box.width / 2
          if (!cover || !title || !artist || !progress || Math.abs(cover.width - cover.height) > 1) return false
          if (!Object.values(items).every(rect => rect.left >= plane.left-1 && rect.right <= plane.right+1 &&
            rect.top >= plane.top-1 && rect.bottom <= plane.bottom+1)) return false
          const gap = play.left - previous.right
          if (gap < 0 || Math.abs(gap - (next.left - play.right)) > 1 || gap > play.width * .25) return false
          const copy = document.querySelector('.full-player .layout-canvas .full-track-title')
          if (getComputedStyle(copy).textOverflow !== 'ellipsis' || getComputedStyle(copy).whiteSpace !== 'nowrap') return false
          if (!volume || !favorite || !items.speed || !queue || volume.right > items.speed.left || items.speed.right > queue.left) return false
          if ('${preset}' === 'Horizontal') return cover.right < title.left && title.right < favorite.left &&
            title.bottom <= artist.top && artist.bottom < progress.top && Math.abs(progress.left - title.left) < 1 &&
            Math.abs(progress.right - favorite.right) < 1 && progress.bottom < play.top && play.bottom < volume.top
          if ('${preset}' === 'Minimal') return Math.abs(center(cover) - center(play)) < 1 &&
            cover.bottom < title.top && title.bottom < artist.top && artist.bottom < progress.top && progress.bottom < play.top &&
            play.bottom < favorite.top && favorite.right < volume.left && Math.abs(center(title) - center(progress)) < 1
          const separateRows = title.bottom < play.top && volume.bottom < play.top && favorite.right < volume.left
          const singleRow = favorite.right < items.shuffle.left && items.repeat.right < volume.left
          return cover.bottom < title.top && cover.bottom < play.top && (singleRow || separateRows) && play.bottom < progress.top &&
            Math.abs(progress.left - plane.left - (plane.right - progress.right)) < 1 &&
            getComputedStyle(${query(canvas)}, '::before').backgroundImage.startsWith('linear-gradient')
        })()`
        await wait(verify)
        await wait(`${query('.full-player .fx-scene')}?.width > 0`)
        await capture(preset + '-fullscreen')
        const windowed = once(window, 'leave-full-screen')
        window.setFullScreen(false)
        await windowed
        window.setContentSize(1000, 680)
        await wait('innerHeight === 680')
        await wait(verify)
        await capture(preset + '-windowed')
        for (const zoom of [.8, 1.25, 1.5]) {
          contents.setZoomFactor(zoom)
          await wait(`Math.abs(devicePixelRatio - ${zoom}) < .02`)
          await wait(verify)
        }
        contents.setZoomFactor(1)
        await click('#exit-fullscreen')
        await wait(`!${query('.full-player')}`)
        for (const scale of [75, 150]) {
          await changeScale(scale)
          await click('#open-fullscreen-preview')
          await wait(`${query(canvas)}?.dataset.adaptivePreset === '${preset}'`)
          await wait(verify)
          const getCover = () => read(query(selector('cover')) + '.getBoundingClientRect().toJSON()')
          const normal = await getCover()
          await click('#edit-fullscreen-layout')
          await wait(`!!${query(openEditor)} && ${query(canvas)}?.dataset.adaptivePreset === '${preset}'`)
          await wait(`JSON.stringify(${query(selector('cover'))}.getBoundingClientRect().toJSON()) === ${JSON.stringify(JSON.stringify(normal))}`)
          await keyboard('Escape', 'Escape')
          await wait(`!${query(openEditor)}`)
          await click('#exit-fullscreen')
          await wait(`!${query('.full-player')}`)
        }
        await changeScale(100)
      }
      console.log('PASS · Three adaptive presets with long metadata, artwork, windowed/fullscreen geometry, interface zoom and player scaling')
      await setInput(active, 'Horizontal')
      await wait(`${saved}?.active === 'Horizontal'`)
      await click('#open-fullscreen-preview')
      const progress = selector('progress') + ' input'
      await wait(`${query(progress)}?.valueAsNumber > 0`)
      await checkMovingProgress(read, progress)
      const placed = await read(query(selector('cover')) + '.getBoundingClientRect().toJSON()')
      await click('#edit-fullscreen-layout')
      await wait(query(openEditor))
      assert.deepEqual(await read(query(selector('cover')) + '.getBoundingClientRect().toJSON()'), placed)
      await keyboard('Escape', 'Escape')
      await wait(`!${query(openEditor)}`)
      assert.deepEqual(await read(query(selector('cover')) + '.getBoundingClientRect().toJSON()'), placed)
      const favorite = selector('favorite') + ' button'
      await click(favorite)
      await wait(`${query(favorite)}?.getAttribute('aria-pressed') === 'true'`)
      await click('#exit-fullscreen')
      await wait(`!${query('.full-player')}`)
      await wait(query('.player-bar [aria-pressed="true"] .lucide-heart'))
      await setInput(active, 'Classic')
      await wait(`${saved}?.active === 'Classic'`)
      await click('#open-fullscreen-layout')
      await wait(query(openEditor))
      await setInput('.layout-toolbar select', 'Minimal')
      await setInput('.layout-inspector select', 'volume')
      await read("[...document.querySelectorAll('.layout-properties label')].find(label => label.textContent.trim() === 'Видимый элемент').querySelector('input').click()")
      await setInput('.layout-inspector select', 'logo')
      await read("[...document.querySelectorAll('.layout-properties label')].find(label => label.textContent.trim() === 'Видимый элемент').querySelector('input').click()")
      await setInput('.layout-inspector input[maxlength="64"]', 'Cinema test')
      await click('.layout-toolbar .primary')
      await wait(`${saved}?.layouts[0]?.name === 'Cinema test' && !${query(openEditor)}`)
      await wait(`!${query(selector('progress'))}?.hidden && ${query(selector('volume'))}?.hidden`)
      assert.ok(await read(query(selector('play')) + ' && !' + query(selector('play')) + '.hidden'))
      for (const [width, height] of [[810, 500], [1536, 650]]) {
        contents.enableDeviceEmulation({ screenPosition: 'desktop', screenSize: { width, height }, viewSize: { width, height },
          viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 0, scale: 1 })
        await wait(`innerWidth === ${width}`)
        await wait(`[...document.querySelectorAll('.full-player .layout-item:not([hidden]), #exit-fullscreen, #edit-fullscreen-layout')].every(element => {
          const r = element.getBoundingClientRect()
          return r.left >= -1 && r.top >= -1 && r.right <= innerWidth+1 && r.bottom <= innerHeight+1
        })`)
      }
      contents.disableDeviceEmulation()
      for (const zoom of [.8, 1.25, 1.5]) {
        contents.setZoomFactor(zoom)
        await wait(`Math.abs(devicePixelRatio - ${zoom}) < .02`)
        await click('#edit-fullscreen-layout')
        await wait(`(() => {
          const plane = ${query(canvas)}
          return !!plane?.dataset.editing && Math.abs(plane.getBoundingClientRect().width - innerWidth) < 1
        })()`)
        await checkGrid(24)
        await keyboard('Escape', 'Escape')
        await wait(`!${query(openEditor)}`)
      }
      contents.setZoomFactor(1)
      await click(selector('logo') + ' .brand-theme')
      await wait("window.lumen.settings().then(value => value.theme === 'monochrome')")
      await click(selector('logo') + ' .brand-theme')
      await wait("window.lumen.settings().then(value => value.theme === 'light')")
      await wait(`!!${query('.full-player .layout-canvas')}`)
      await click('#exit-fullscreen')
      await wait(`!${query('.full-player')}`)
      await wait(`document.activeElement.id === 'open-fullscreen-layout'`)
      await wait(query(active))
      const exportFile = join(profile, 'shared.lumenlayout')
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: exportFile })
      await read(`[...document.querySelectorAll('.layout-library button')].find(b => b.textContent.trim() === 'Экспортировать').click()`)
      let payload
      for (let i = 0; i < 40 && !payload; i++) {
        try { payload = JSON.parse(await readFile(exportFile, 'utf8')) } catch { await delay(50) }
      }
      assert.equal(payload?.design.base, 'Minimal')
      assert.equal(payload.design.adaptive, true)
      assert.equal(payload.design.presetVersion, 2)
      assert.equal(payload.design.items.volume.hidden, true)
      assert.equal(payload.name, 'Cinema test')
      const bad = join(profile, 'bad.lumenlayout')
      await writeFile(bad, JSON.stringify({ ...payload, design: { ...payload.design, items: { title: { color: 'url(javascript:1)' } } } }))
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [bad] })
      await assert.rejects(() => read('window.lumen.importFullscreenLayout()'), /Invalid Lumen Layout/)
      await writeFile(exportFile, JSON.stringify({ ...payload, name: 'Round trip' }))
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [exportFile] })
      await read(`[...document.querySelectorAll('.layout-library button')].find(b => b.textContent.trim() === 'Импортировать').click()`)
      await wait(`${saved}?.layouts.length === 2 && ${saved}.layouts.find(layout => layout.id === ${saved}.active)?.name === 'Round trip'`)
      await read(`(async () => {
        const canvas = new OffscreenCanvas(64, 64)
        const context = canvas.getContext('2d')
        context.fillStyle = '#303d52'
        context.fillRect(0, 0, 64, 64)
        const photo = await canvas.convertToBlob({ type: 'image/jpeg' })
        const pixels = context.getImageData(0, 0, 64, 64).data
        const image = await window.lumen.stageThemeImage(new Uint8Array(await photo.arrayBuffer()), Uint8Array.from(pixels))
        await window.lumen.saveCustomTheme(null, { name: 'Layout test theme', imageHash: image.hash, accent: null,
          photo: { enabled: true, x: 50, y: 50, blur: 8, darken: 20, transparency: 15, panels: 25, saturation: 100, scale: 100 },
          colors: { mode: 'manual', values: { accent: '#bd50af' }, brightness: 100, saturation: 100, hue: 0 } })
      })()`)
      console.log('PASS · Settings entry, presets, stable geometry, shared likes, multiple resolutions and zoom levels, themes and native import/export validation')
      clearTimeout(timeout)
      app.quit()
    } catch (error) {
      clearTimeout(timeout)
      console.error(error)
      app.exit(1)
    }
  })
})

await import('../dist/main/index.mjs')
