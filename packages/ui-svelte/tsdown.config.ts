import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/vite.ts'],
  format: 'esm',
  platform: 'neutral',
  unbundle: true,
  dts: true,
  sourcemap: true,
  clean: true,
  deps: { neverBundle: [/^node:/, /^@tanstack\//, /^svelte/, /\.css\?url$/] },
  copy: [{ from: 'src/styles.css', to: 'dist' }],
})
