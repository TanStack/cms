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
        virtualRouteConfig: cmsVirtualRoutes({
          include: { public: false, admin: true, api: true },
          children: [
            route('/', './index.tsx'),
            route('/people', './people.tsx'),
            route('/people/$id', './person.tsx'),
            route('/events/$id', './event.tsx'),
            route('/stale', './stale.tsx'),
            route('/ask', './ask.tsx'),
          ],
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
    port: 3024,
    host: true,
  },
  build: {
    target: 'es2022',
  },
  nitro: {},
})
