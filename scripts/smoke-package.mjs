import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const exe = fileURLToPath(new URL('../release/win-unpacked/Lumen.exe', import.meta.url))
const profile = await mkdtemp(join(tmpdir(), 'lumen-packaged-smoke-'))
const child = spawn(exe, ['--user-data-dir=' + profile, '--remote-debugging-port=0',
  '--remote-debugging-address=127.0.0.1'], { windowsHide: true, stdio: 'inherit' })
const closed = new Promise((resolve, reject) => { child.once('close', resolve); child.once('error', reject) })
closed.catch(() => {})
let socket
try {
  // Chromium chooses a free loopback port and writes it inside this test profile.
  let target
  for (let i = 0; i < 100 && !target && child.exitCode === null; i++) {
    await delay(120)
    try {
      const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)
      const response = await fetch('http://127.0.0.1:' + Number(port) + '/json/list', { signal: AbortSignal.timeout(1000) })
      target = (await response.json()).find(item => item.url === 'lumen://app/index.html')
    } catch { /* Discovery file and endpoint become available asynchronously. */ }
  }
  assert.ok(target, 'Packaged renderer must open')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
    AbortSignal.timeout(5000).addEventListener('abort', () => reject(new Error('Debugger connection timeout')))
  })
  const expression = `(async () => {
    for (let i = 0; i < 100 && !document.querySelector('footer i.ready'); i++) {
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    return { heading: document.querySelector('h1')?.textContent,
      ready: !!document.querySelector('footer i.ready'), status: await window.lumen.status() }
  })()`
  const reply = new Promise((resolve, reject) => {
    socket.addEventListener('message', event => {
      const packet = JSON.parse(event.data)
      if (packet.id === 1) resolve(packet.result?.result?.value)
    })
    AbortSignal.timeout(7000).addEventListener('abort', () => reject(new Error('Packaged IPC timeout')))
  })
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
  const result = await reply
  assert.equal(result?.heading, 'Медиатека.')
  assert.equal(result.ready, true)
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(result.status.version, manifest.version)
  assert.equal(result.status.trackCount, 0)
  assert.deepEqual(result.status.providers.map(item => item.id), ['local', 'soundcloud'])
  console.log('PASS · Packaged Lumen.exe, app.asar, renderer, version, IPC and isolated SQLite')
} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ id: 2, method: 'Browser.close' }))
    socket.close()
  }
  const timeout = setTimeout(() => child.kill(), 2000)
  try { await closed } finally {
    clearTimeout(timeout)
    await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
  }
}
