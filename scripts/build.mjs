import { build } from 'esbuild'
import { copyFile, readFile, readdir } from 'node:fs/promises'
import { dirname } from 'node:path'

// Use the same theme directory in esbuild (main/preload) and Vite (renderer).
const themeRegistry = {
  name: 'theme-registry',
  setup(build) {
    build.onLoad({ filter: /[\\/]themes[\\/]ThemeRegistry\.ts$/ }, async ({ path }) => {
      const source = await readFile(path, 'utf8')
      const files = (await readdir(new URL('../src/themes/definitions/', import.meta.url))).filter(name => name.endsWith('.ts')).sort()
      const imports = files.map((name, index) => `import theme${index} from ${JSON.stringify('./definitions/' + name)}`)
      const definitions = files.map((name, index) => `${JSON.stringify('./definitions/' + name)}: theme${index}`)
      return { loader: 'ts', resolveDir: dirname(path), contents: imports.join('\n') + '\n' +
        source.replace(/^const definitions = import\.meta\.glob.*$/m, 'const definitions = {' + definitions.join(', ') + '}') }
    })
  },
}

// Ship self-contained bundles. The sandboxed preload can only require Electron.
await Promise.all([
  build({ entryPoints: ['src/main/statisticsWorker.ts'], outfile: 'dist/main/statistics-worker.mjs',
    platform: 'node', target: 'node24', bundle: true, format: 'esm' }),
  build({ entryPoints: ['src/providers/soundcloud/widgetBridge.ts'], outfile: 'dist/widget/bridge.js',
    platform: 'browser', bundle: true, format: 'iife' }),
  build({ entryPoints: ['src/recommendations/decodeAudio.ts'], outfile: 'dist/main/decode-audio.js',
    platform: 'browser', bundle: true, format: 'iife' }),
  build({
    entryPoints: ['src/main/index.ts'], outfile: 'dist/main/index.mjs',
    platform: 'node', target: 'node24', bundle: true, format: 'esm', external: ['electron'],
    plugins: [themeRegistry],
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  }),
  build({
    entryPoints: ['src/preload/index.ts'], outfile: 'dist/preload/index.cjs',
    platform: 'node', target: 'node24', bundle: true, format: 'cjs', external: ['electron'],
    plugins: [themeRegistry],
  }),
  build({
    entryPoints: ['src/preload/overlay.ts'], outfile: 'dist/preload/overlay.cjs',
    platform: 'node', target: 'node24', bundle: true, format: 'cjs', external: ['electron'],
  }),
])
await Promise.all([
  copyFile('node_modules/@fontsource-variable/inter/LICENSE', 'dist/Inter-LICENSE.txt'),
  copyFile('node_modules/lucide-react/LICENSE', 'dist/Lucide-LICENSE.txt'),
  copyFile('node_modules/yaml/LICENSE', 'dist/YAML-LICENSE.txt'),
  copyFile('build/lumen.ico', 'dist/main/lumen.ico'),
])
