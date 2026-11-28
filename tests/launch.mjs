// Electron-only harness. This file is excluded from the packaged application.
import { app, BrowserWindow, dialog } from 'electron'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { writeFile } from 'node:fs/promises'

app.setPath('userData', process.env.LUMEN_TEST_PROFILE)
const timeout = setTimeout(() => { console.error('Launch timed out'); app.exit(1) }, 25000)
app.once('browser-window-created', (_event, win) => {
  win.webContents.on('preload-error', (_e, _path, error) => { console.error(error); app.exit(1) })
  win.webContents.on('console-message', details => {
    if (details.level === 'error') console.error(details.message)
  })
  win.webContents.once('did-finish-load', async () => {
    try {
      const read = script => win.webContents.executeJavaScript(script)
      for (let i = 0; i < 100 && !(await read("document.querySelector('footer')?.innerText.includes('Медиатека готова')")); i++) {
        await delay(50)
      }
      assert.equal(await read("document.querySelector('h1')?.textContent"), 'Медиатека.')
      assert.equal(await read("document.querySelector('button')?.disabled"), false)
      assert.equal(await read("getComputedStyle(document.querySelector('footer')).display"), 'flex')
      assert.equal(await read("typeof require + '/' + typeof process"), 'undefined/undefined')
      assert.deepEqual(await read('Object.keys(window.lumen).sort()'), ['importFile', 'status'])
      const status = await read('window.lumen.status()')
      assert.equal(status.trackCount, 0)
      assert.deepEqual(status.providers.map(p => p.id), ['local', 'soundcloud'])
      assert.equal(win.webContents.getURL(), 'lumen://app/index.html')
      assert.equal(BrowserWindow.getAllWindows().length, 1)
      if (process.env.LUMEN_TEST_SCREENSHOT) {
        await read('document.fonts.ready.then(() => true)')
        await delay(300)
        await writeFile(process.env.LUMEN_TEST_SCREENSHOT, (await win.webContents.capturePage()).toPNG())
      }
      // Substitute only the OS picker. Click through the production renderer, IPC, parser and database.
      dialog.showOpenDialog = async () => ({ canceled: false,
        filePaths: [fileURLToPath(new URL('./fixtures/Tone.wav', import.meta.url))] })
      await read("document.querySelector('button').click()")
      for (let i = 0; i < 100 && await read("document.querySelector('button').disabled"); i++) await delay(50)
      assert.equal(await read("document.querySelector('.summary').textContent"), '1 трек')
      assert.equal((await read('window.lumen.status()')).trackCount, 1)
      console.log('PASS · Electron window, rendered library, isolated renderer, preload IPC, SQLite, both providers, WAV import')
      clearTimeout(timeout)
      app.quit()
    } catch (error) {
      console.error(error)
      app.exit(1)
    }
  })
})
await import('../dist/main/index.mjs')
