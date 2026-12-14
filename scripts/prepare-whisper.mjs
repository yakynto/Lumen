import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { access, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

if (process.platform !== 'win32' || process.arch !== 'x64') process.exit(0)
const directory = 'dist/lyrics-native'
const version = 'v1.8.6'
const marker = join(directory, version)
const files = ['whisper-cli.exe', 'ggml-base.dll', 'ggml.dll', 'ggml-cpu.dll', 'whisper.dll',
  'Whisper.cpp-LICENSE.txt', 'Whisper-LICENSE.txt', 'Silero-VAD-LICENSE.txt']
try { await Promise.all([access(marker), ...files.map(file => access(join(directory, 'Release', file)))]); process.exit(0) }
catch { /* Prepare the build inputs when missing. */ }

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(90_000) })
  if (!response.ok) throw new Error(`Native lyrics dependency: HTTP ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}
const archive = await download(`https://github.com/ggml-org/whisper.cpp/releases/download/${version}/whisper-bin-x64.zip`)
if (createHash('sha256').update(archive).digest('hex') !== 'b07ea0b1b4115a38e1a7b07debf581f0b77d999925f8acb8f39d322b0ba0a822') {
  throw new Error('Invalid whisper.cpp archive checksum')
}
await mkdir(directory, { recursive: true })
const zip = join(directory, 'whisper.zip')
await writeFile(zip, archive)
try {
  execFileSync(join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe'),
    ['-xf', zip, '-C', directory, ...files.slice(0, 5).map(file => `Release/${file}`)], { windowsHide: true })
  const licenses = [
    ['Whisper.cpp-LICENSE.txt', `https://raw.githubusercontent.com/ggml-org/whisper.cpp/${version}/LICENSE`],
    ['Whisper-LICENSE.txt', 'https://raw.githubusercontent.com/openai/whisper/v20250625/LICENSE'],
    ['Silero-VAD-LICENSE.txt', 'https://raw.githubusercontent.com/snakers4/silero-vad/v5.1.2/LICENSE'],
  ]
  await Promise.all(licenses.map(async ([name, url]) => writeFile(join(directory, 'Release', name), await download(url))))
  await writeFile(marker, version)
} finally { await rm(zip, { force: true }) }
