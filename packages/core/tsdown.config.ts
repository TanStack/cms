import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/definition.ts',
    'src/read.ts',
    'src/server.ts',
    'src/ai.ts',
    'src/webmcp.ts',
    'src/interfaces-quickjs.ts',
    'src/flags.ts',
    'src/storage.ts',
    'src/storage/conformance.ts',
    'src/document-state/acceptance.ts',
    'src/media.ts',
    'src/media/conformance.ts',
  ],
  format: 'esm',
  platform: 'neutral',
  unbundle: true,
  dts: true,
  sourcemap: true,
  clean: true,
  // The default store dynamically imports the embedded Postgres engine; keep it
  // (and PGlite) external — core never bundles store-postgres or the WASM.
  deps: {
    neverBundle: [
      /^node:/,
      /^@tanstack\/cms-store-postgres/,
      /^@electric-sql\/pglite/,
    ],
  },
})
