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
const recommendations = process.argv.includes('--recommendations-live')
const likesOnly = process.argv.includes('--soundcloud-likes')
const reportOnly = process.argv.includes('--soundcloud-playlist-report')
const favoritesOnly = process.argv.includes('--favorites-view')
const statistics = process.argv.includes('--statistics')
const effects = process.argv.includes('--effects')
const videoThemes = process.argv.includes('--video-themes')
const customThemes = process.argv.includes('--custom-themes')
const themeTransition = process.argv.includes('--theme-transition')
const motion = process.argv.includes('--motion')
const overlay = process.argv.includes('--overlay')
const layout = process.argv.includes('--layout')
const metadata = process.argv.includes('--metadata')
const lyrics = process.argv.includes('--lyrics')
const lyricsAi = process.argv.includes('--lyrics-ai')
const wave = process.argv.includes('--wave')
const soundCloud = process.argv.includes('--soundcloud') || process.argv.includes('--soundcloud-live') || recommendations || likesOnly || reportOnly || wave
const zapret = process.argv.includes('--zapret') || process.argv.includes('--zapret-live')
const test = effects ? '../tests/effects-electron.mjs' : videoThemes ? '../tests/video-themes-electron.mjs' : statistics ? '../tests/statistics-electron.mjs' : customThemes ? '../tests/custom-themes-electron.mjs'
  : themeTransition ? '../tests/theme-transition-electron.mjs'
  : motion ? '../tests/motion-electron.mjs'
  : layout ? '../tests/layout-electron.mjs'
  : metadata ? '../tests/metadata-electron.mjs'
  : lyrics ? '../tests/lyrics-electron.mjs'
  : lyricsAi ? '../tests/lyrics-ai-electron.mjs'
  : overlay ? '../tests/overlay-electron.mjs'
  : zapret ? '../tests/zapret-electron.mjs' : soundCloud ? '../tests/soundcloud-electron.mjs' : '../tests/launch.mjs'
await writeFile(join(harness, 'main.mjs'), 'import ' + JSON.stringify(new URL(test, import.meta.url).href))
const live = process.argv.includes('--soundcloud-live') || process.argv.includes('--zapret-live') || recommendations
const env = { ...process.env, LUMEN_TEST_PROFILE: profile, LUMEN_TEST_LIVE: live ? '1' : '0',
  LUMEN_TEST_WAVE: wave ? '1' : '0',
  LUMEN_TEST_PLAYLIST_REPORT: reportOnly ? '1' : '0',
  LUMEN_TEST_RECOMMENDATIONS: recommendations ? '1' : '0' }
delete env.ELECTRON_RUN_AS_NODE
async function launch(overrides, deadline) {
  const child = spawn(electron, [harness], { env: { ...env, ...overrides }, stdio: 'inherit', windowsHide: true })
  const timeout = setTimeout(() => child.kill(), deadline)
  try {
    return await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('close', code => resolve(code ?? 1))
    })
  } finally { clearTimeout(timeout) }
}
try {
  if (!likesOnly) {
    process.exitCode = await launch({ LUMEN_TEST_LIKES: '', LUMEN_TEST_FAVORITES_VIEW: favoritesOnly ? 'check' : '' },
      effects || videoThemes ? 90000 : zapret ? 115000 : recommendations ? 175000 : soundCloud ? 85000 : lyricsAi ? 90_000 : 35000)
  }
  if (!process.exitCode && !soundCloud && !zapret && !themeTransition) {
    process.exitCode = await launch(effects ? { LUMEN_TEST_EFFECTS_RESTART: '1' } : videoThemes ? { LUMEN_TEST_VIDEO_RESTART: '1' } : customThemes ? { LUMEN_TEST_CUSTOM_THEMES: 'restart' }
      : statistics ? { LUMEN_TEST_STATISTICS: 'restart' } : motion ? { LUMEN_TEST_MOTION: 'restart' }
        : overlay ? { LUMEN_TEST_OVERLAY: 'restart' } : layout ? { LUMEN_TEST_LAYOUT: 'restart' }
          : metadata ? { LUMEN_TEST_METADATA_RESTART: '1' }
          : lyrics ? { LUMEN_TEST_LYRICS_RESTART: '1' } : lyricsAi ? { LUMEN_TEST_LYRICS_AI_RESTART: '1' }
        : favoritesOnly ? { LUMEN_TEST_FAVORITES_VIEW: 'restart' } : { LUMEN_TEST_LOCAL_RESTART: '1' }, 15000)
  }
  if (!process.exitCode && soundCloud && !live && !reportOnly && !wave) {
    process.exitCode = await launch({ LUMEN_TEST_LIKES: 'import' }, 35000)
    if (!process.exitCode) process.exitCode = await launch({ LUMEN_TEST_LIKES: 'restart' }, 30000)
  }
  if (!process.exitCode && wave && !live) {
    process.exitCode = await launch({ LUMEN_TEST_WAVE_RESTART: '1' }, 15000)
  }
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
