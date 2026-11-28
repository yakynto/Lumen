import electron from 'electron'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const profile = await mkdtemp(join(tmpdir(), 'lumen-smoke-'))
const harness = join(profile, 'harness')
await mkdir(harness)
const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
await writeFile(join(harness, 'package.json'), JSON.stringify({ name: manifest.name, version: manifest.version, main: 'main.mjs' }))
await writeFile(join(harness, 'main.mjs'), 'import ' + JSON.stringify(new URL('../tests/launch.mjs', import.meta.url).href))
const env = { ...process.env, LUMEN_TEST_PROFILE: profile }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(electron, [harness],
  { env, stdio: 'inherit', windowsHide: true })
const timeout = setTimeout(() => child.kill(), 35000)
try {
  process.exitCode = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', code => resolve(code ?? 1))
  })
} finally {
  clearTimeout(timeout)
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
