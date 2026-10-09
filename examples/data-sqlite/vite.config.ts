import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { route } from '@tanstack/virtual-file-routes'
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'

export default defineConfig({
  plugins: [
    tailwindcss(),
    tanstackStart({
      router: {
        // CMS admin + API, plus the app-owned live-query storefront at /.
        virtualRouteConfig: cmsVirtualRoutes({
          // Data-layer demo: the CMS contributes admin + API only;
          // the app owns / with its live-query storefront.
          include: { public: false, admin: true, api: true },
          children: [route('/', './home.tsx')],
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
    port: 3012,
    host: true,
  },
  build: {
    target: 'es2022',
  },
  ssr: {
    noExternal: [
      '@tanstack/cms-core',
      '@tanstack/cms-api',
      '@tanstack/cms-client',
    ],
  },
  nitro: {},
})
