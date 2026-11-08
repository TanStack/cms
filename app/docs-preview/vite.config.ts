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
        virtualRouteConfig: createRoutes(definition, {
          // The full canned admin is mounted (its typed UI components expect
          // their own routes present). This is a read-only *preview* of the
          // source tree — the read-only guarantee is the source-checksum guard,
          // not the local preview DB — so the admin riding along is harmless;
          // the nav just leads with preview / search / ask.
          // Keep the CMS public docs site (preview, sitemap, robots) but swap
          // the home page for our corpus landing.
          public: { index: './home.tsx' },
          // Replace the `page` collection's catch-all with our read-only reader
          // that renders the config-driven sidebar from nav.json.
          collections: { page: './docs.$.tsx' },
          // The previewer's own routes (files under src/routes).
          custom: [
            route('/search', './search.tsx'),
            route('/ask', './ask.tsx'),
            route('/report', './report.tsx'),
            route('/ai-settings', './ai-settings.tsx'),
          ],
        }),
      },
    }),
    nitro(),
    viteReact(),
  ],
  ssr: { external: ['@tanstack/react-store'] },
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'react/jsx-dev-runtime',
      '@tanstack/react-router',
      'react-markdown',
      'remark-gfm',
    ],
  },
  resolve: {
    tsconfigPaths: true,
    dedupe: ['react', 'react-dom'],
  },
  server: {
    port: 3017,
    host: true,
  },
  build: {
    target: 'es2022',
  },
  nitro: {},
})
