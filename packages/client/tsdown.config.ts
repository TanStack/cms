import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/db.ts', 'src/query.ts'],
  format: 'esm',
  platform: 'neutral',
  unbundle: true,
  dts: true,
  sourcemap: true,
  clean: true,
  deps: { neverBundle: [/^node:/] },
})
