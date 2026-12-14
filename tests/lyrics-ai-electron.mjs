import { app, dialog, session } from 'electron'
import assert from 'node:assert/strict'
import { copyFile, mkdir } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const profile = process.env.LUMEN_TEST_PROFILE
const restart = process.env.LUMEN_TEST_LYRICS_AI_RESTART === '1'
const externalAudio = process.env.LUMEN_TEST_AI_AUDIO
const models = process.env.LUMEN_TEST_WHISPER_MODELS
assert.ok(externalAudio && models, 'Set LUMEN_TEST_AI_AUDIO and LUMEN_TEST_WHISPER_MODELS')
app.setPath('userData', profile)
const audioPath = join(profile, 'Recognition fixture' + extname(externalAudio))
const fileTitle = basename(audioPath, extname(audioPath))
const expectedLanguage = process.env.LUMEN_TEST_AI_LANGUAGE || 'en'

app.once('ready', () => session.defaultSession.protocol.handle('https', () => new Response(null, { status: 404 })))
if (!restart) {
  const destination = join(profile, 'lyrics-ai', 'models')
  await mkdir(destination, { recursive: true })
  await copyFile(join(models, 'ggml-base-q5_1.bin'), join(destination, 'ggml-base-q5_1.bin'))
  if (!process.env.LUMEN_TEST_VAD_DOWNLOAD) {
    await copyFile(join(models, 'ggml-silero-v6.2.0.bin'), join(destination, 'ggml-silero-v6.2.0.bin'))
  }
  await copyFile(externalAudio, audioPath)
}
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [audioPath] })

app.once('browser-window-created', (_event, win) => {
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', async () => {
    const read = script => win.webContents.executeJavaScript(script, true)
      .catch(error => { throw new Error('Renderer script failed: ' + script, { cause: error }) })
    const node = selector => `document.querySelector(${JSON.stringify(selector)})`
    const click = selector => read(node(selector) + '.click()')
    const button = label => `[aria-label="${label}"]`
    const textButton = (parent, title) => read(`[...${node(parent)}.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(title)}).click()`)
    const state = () => read('window.lumen.lyricsRecognition.state()')
    async function wait(condition, attempts = 140) {
      for (let i = 0; i < attempts; i++) {
        if (await read(`Boolean(${condition})`)) return
        await delay(50)
      }
      assert.fail('Lyrics AI condition did not become true: ' + condition + '\n' + JSON.stringify(await state()))
    }
    try {
      await wait(node('[data-audio-drop]'))
      if (!restart) {
        const initial = await state()
        assert.equal(initial.available, true)
        assert.equal(initial.settings.enabled, false)
        await click(button('Настройки'))
        await click('[data-category="lyrics"]')
        const recognitionToggle = '#settings-lyrics .lyrics-recognition-settings input[type=checkbox]'
        await wait(node(recognitionToggle))
        await click(recognitionToggle)
        await wait(`${node(recognitionToggle)}.checked`)
        if (process.env.LUMEN_TEST_VAD_DOWNLOAD) {
          await read(`[...${node('#settings-lyrics')}.querySelectorAll('.settings-row')].find(row => row.textContent.includes('Silero VAD')).querySelector('button').click()`)
          for (let i = 0; i < 160 && !(await state()).models.find(model => model.id === 'vad').ready; i++) await delay(100)
          assert.equal((await state()).models.find(model => model.id === 'vad').ready, true)
        }
        const device = process.env.LUMEN_TEST_AI_GPU_DOWNLOAD ? 'gpu' : 'cpu'
        if (device === 'gpu') {
          assert.equal(initial.gpuAvailable, true)
          await read('void (window.confirm = () => true)')
          await read(`[...${node('#settings-lyrics')}.querySelectorAll('.settings-row')].find(row => row.textContent.includes('NVIDIA CUDA 12.4')).querySelector('button').click()`)
          for (let i = 0; i < 500 && !(await state()).models.find(model => model.id === 'cuda').ready; i++) await delay(100)
          assert.equal((await state()).models.find(model => model.id === 'cuda').ready, true)
        }
        const language = process.env.LUMEN_TEST_AI_FORCE_LANGUAGE || 'auto'
        await read(`window.lumen.lyricsRecognition.configure(${JSON.stringify({ ...initial.settings, enabled: true, mode: 'fast', language, device })})`)
        await click(button('Главная'))
        await click('[data-import-files]')
        await click(button('Локальная музыка'))
        const play = button(`Воспроизвести · ${fileTitle}`)
        await wait(node(play))
        const { tracks } = await read('window.lumen.library()')
        const key = { providerId: tracks[0].providerId, trackId: tracks[0].trackId }
        await assert.rejects(read(`window.lumen.lyricsRecognition.start(${JSON.stringify(key)}, false)`))
        await click(play)
        await wait(`!${node('.player-bar ' + button('Текст песни'))}?.disabled`)
      }
      await wait(`${node('.player-bar ' + button('Текст песни'))}?.disabled === false`)
      await click('.player-bar ' + button('Текст песни'))
      if (!restart) {
        await wait(`${node('[data-lyrics-state]')}?.dataset.lyricsState === 'not-found'`)
        await read('void (window.confirm = () => true)')
        await read(`void (window.fixturePlayer = ${node('#lumen-local-audio')}); void (window.fixturePosition = window.fixturePlayer.currentTime)`)
        await textButton('.lyrics-popover', 'Распознать текст с помощью ИИ')
        await wait(`${node('.lyrics-status')}?.parentElement.textContent.includes('Распознано ИИ')`, 600)
        assert.equal(await read(`${node('#lumen-local-audio')} === window.fixturePlayer && window.fixturePlayer.currentTime > window.fixturePosition`), true)
        const { tracks } = await read('window.lumen.library()')
        const key = { providerId: tracks[0].providerId, trackId: tracks[0].trackId }
        const recognized = await read(`window.lumen.lookupLyrics(${JSON.stringify(key)}, null, false)`)
        assert.equal(recognized.recognition.language, expectedLanguage)
        assert.ok(recognized.match.lines.some(row => row.timeMs >= 0 && row.text.length > 4))
        await textButton('.lyrics-popover', 'Редактировать текст и время')
        await read(`(() => {
          const element = ${node('.lyrics-edit-row textarea')};
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(element, 'Verified edit');
          element.dispatchEvent(new Event('input', { bubbles: true }));
          const time = ${node('.lyrics-edit-row input')};
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(time, String(Number(time.value) + 1));
          time.dispatchEvent(new Event('input', { bubbles: true }));
        })()`)
        await textButton('.lyrics-popover', 'Сохранить')
        await wait(`${node('.lyrics-lines')}?.textContent.includes('Verified edit')`)
        const edited = await read(`window.lumen.lookupLyrics(${JSON.stringify(key)}, null, false)`)
        assert.equal(edited.match.lines[0].timeMs, recognized.match.lines[0].timeMs + 1)
        await textButton('.lyrics-popover', 'Распознать заново')
        await textButton('.lyrics-popover', 'Отменить распознавание')
        await wait(`${node('.lyrics-popover')}?.textContent.includes('Распознавание отменено.')`)
        assert.ok((await read(`${node('.lyrics-lines')}.textContent`)).includes('Verified edit'))
      } else {
        await wait(`${node('.lyrics-lines')}?.textContent.includes('Verified edit')`)
        assert.ok((await state()).settings.enabled)
      }
      console.log(restart ? 'PASS · AI lyrics and settings restored' : 'PASS · Native AI recognition, language, authorization, edit and cancellation')
      app.quit()
    } catch (error) { console.error(error); app.exit(1) }
  })
})
await import('../dist/main/index.mjs')
