import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/tools.ts',
    'src/site.ts',
    'src/virtual-routes.ts',
    'src/vite.ts',
    'src/routes/*.{ts,tsx}',
  ],
  format: 'esm',
  platform: 'neutral',
  unbundle: true,
  dts: true,
  sourcemap: true,
  clean: true,
  deps: { neverBundle: [/^node:/, /^@tanstack\//, /\.css\?url$/] },
  copy: [{ from: 'src/styles.css', to: 'dist' }],
})
