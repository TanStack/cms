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
        // CMS admin (owns productCopy) + API, plus the catalog view at /.
        virtualRouteConfig: cmsVirtualRoutes({
          // Data-layer demo: the CMS contributes admin + API only
          // (it owns productCopy); the app owns / with the catalog view.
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
    port: 3022,
    host: true,
  },
  build: {
    target: 'es2022',
  },
  nitro: {},
})
