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
