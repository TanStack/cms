import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import { index, rootRoute, route } from '@tanstack/virtual-file-routes'

export default defineConfig({
  plugins: [
    tanstackStart({
      router: {
        virtualRouteConfig: rootRoute('./__root.tsx', [
          index('./index.tsx'),
          route('/account', './account.tsx'),
          route('/product', './product.tsx'),
          route('/merged', './merged.tsx'),
          route('/entertainment', './entertainment.tsx'),
        ]),
      },
    }),
    nitro(),
    viteReact(),
  ],
  resolve: {
    tsconfigPaths: true,
    dedupe: ['react', 'react-dom'],
  },
  // @tanstack/react-store is only imported via the source-linked workspace
  // packages, so Vite's SSR build inlines it (and its CJS
  // use-sync-external-store shim) into the app chunk, where the shim's
  // require('react') resolves to a second React copy at runtime ("Invalid
  // hook call" in production SSR). Externalizing it here hands it to Nitro's
  // lib bundler, which shares the single bundled React like every other dep.
  ssr: {
    external: ['@tanstack/react-store'],
  },
  server: {
    strictPort: true,
    port: 5199,
    host: true,
  },
  build: {
    target: 'es2022',
  },
  nitro: {},
})
