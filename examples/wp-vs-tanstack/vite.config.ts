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
        // The public site is app-owned (full-bleed marketing blocks rendered by
        // ./src/cms.renderers.tsx), so replace the core's starter home/page/post
        // routes: our home at `/`, clean-URL pages via the `page` catch-all
        // (publicPrefix '/'), and a blog. Admin + API routes are the core's.
        virtualRouteConfig: createRoutes(definition, {
          rootFile: './__root.tsx',
          public: { index: './index.tsx', page: false, post: false },
          collections: { page: './pages.catchall.tsx' },
          custom: [
            route('/blog', './blog.tsx'),
            route('/blog/$slug', './blog.slug.tsx'),
          ],
          renderers: '../cms.renderers.tsx',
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
    port: 3020,
    host: true,
  },
  build: {
    target: 'es2022',
  },
  nitro: {},
})
