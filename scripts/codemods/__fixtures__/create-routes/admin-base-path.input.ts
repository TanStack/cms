import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'

export default defineConfig({
  plugins: [
    tailwindcss(),
    tanstackStart({
      router: {
        // Payload serves its admin at /admin; keep that URL after migrating.
        virtualRouteConfig: cmsVirtualRoutes({ adminBasePath: '/admin' }),
      },
    }),
    nitro(),
    viteReact(),
  ],
  resolve: {
    tsconfigPaths: true,
  },
  server: {
    port: 3011,
    host: true,
  },
  build: {
    target: 'es2022',
  },
  ssr: {
    noExternal: [
      '@tanstack/cms-core',
      '@tanstack/ai',
      '@tanstack/ai-anthropic',
      '@tanstack/ai-gemini',
      '@tanstack/ai-mcp',
    ],
  },
  nitro: {},
})
