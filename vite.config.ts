import { defineConfig } from 'vite'
import tailwind from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [tailwind()],
  build: {
    outDir: '../../dist/renderer', emptyOutDir: true,
    rollupOptions: { input: ['index.html', 'overlay.html'].map(name =>
      fileURLToPath(new URL('./src/renderer/' + name, import.meta.url))) },
  },
})
