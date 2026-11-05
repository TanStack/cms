import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/primitives.ts',
    'src/site.ts',
    'src/virtual-routes.ts',
    'src/vite.ts',
    // Opt-in react-markdown renderer subpath (`@tanstack/cms-ui-react/markdown-react`).
    // Not reachable from ./index, so it needs to be an explicit build entry.
    'src/lib/markdown-react.tsx',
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
