import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { route } from '@tanstack/virtual-file-routes'
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'
import { definition } from './src/cms.definition'

export default defineConfig({
  plugins: [
    tanstackCms(),
    tailwindcss(),
    tanstackStart({
      router: {
        // App-owned picks catalog alongside the optional CMS admin.
        virtualRouteConfig: createRoutes(definition, {
          public: false,
          custom: [route('/', './catalog.tsx')],
        }),
      },
    }),
    nitro(),
    viteReact(),
  ],
  resolve: {
    tsconfigPaths: true,
  },
  server: {
    strictPort: true,
    port: 3023,
    host: true,
  },
  build: {
    target: 'es2022',
  },
  nitro: {},
})
