import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { route } from '@tanstack/virtual-file-routes'
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'

export default defineConfig({
  plugins: [
    tanstackCms(),
    tailwindcss(),
    tanstackStart({
      router: {
        // App-owned picks catalog alongside the optional CMS admin.
        virtualRouteConfig: cmsVirtualRoutes({
          include: { public: false, admin: true, api: true },
          children: [route('/', './catalog.tsx')],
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
