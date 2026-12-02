import { build } from 'esbuild'
import { copyFile } from 'node:fs/promises'

// Ship self-contained bundles. The sandboxed preload can only require Electron.
await Promise.all([
  build({ entryPoints: ['src/providers/soundcloud/widgetBridge.ts'], outfile: 'dist/widget/bridge.js',
    platform: 'browser', bundle: true, format: 'iife' }),
  build({ entryPoints: ['src/recommendations/decodeAudio.ts'], outfile: 'dist/main/decode-audio.js',
    platform: 'browser', bundle: true, format: 'iife' }),
  build({
    entryPoints: ['src/main/index.ts'], outfile: 'dist/main/index.mjs',
    platform: 'node', target: 'node24', bundle: true, format: 'esm', external: ['electron'],
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  }),
  build({
    entryPoints: ['src/preload/index.ts'], outfile: 'dist/preload/index.cjs',
    platform: 'node', target: 'node24', bundle: true, format: 'cjs', external: ['electron'],
  }),
])
await Promise.all([
  copyFile('node_modules/@fontsource-variable/inter/LICENSE', 'dist/Inter-LICENSE.txt'),
  copyFile('node_modules/lucide-react/LICENSE', 'dist/Lucide-LICENSE.txt'),
  copyFile('build/lumen.ico', 'dist/main/lumen.ico'),
])
