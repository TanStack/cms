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
          rootFile: './__root.tsx',
          public: false,
          custom: [
            route('/', './index.tsx'),
            route('/setup', './setup.tsx'),
            route('/login', './login.tsx'),
            route('/invite/$token', './invite.$token.tsx'),
            route('/prm-settings', './prm-settings.tsx'),
            route('/people', './people.tsx'),
            route('/people/$id', './person.tsx'),
            route('/groups', './groups.tsx'),
            route('/groups/$id', './group.tsx'),
            route('/events/$id', './event.tsx'),
            route('/stale', './stale.tsx'),
            route('/ask', './ask.tsx'),
            route('/api/prm-auth/$action', './api.prm-auth.$action.ts'),
          ],
        }),
      },
    }),
    // Keep PGlite (the default embedded store) intact so Nitro traces its
    // adjacent WASM / data / extension assets into .output. Bundling it
    // drops pglite.data and pg_trgm.tar.gz and the store never opens.
    nitro({ traceDeps: ['@electric-sql/pglite*'] }),
    viteReact(),
  ],
  // Externalize @tanstack/react-store so its CJS use-sync-external-store shim
  // resolves the single bundled React copy at runtime instead of being inlined
  // into the app chunk (which pulls in a second React and crashes production
  // SSR with "Invalid hook call"). Nitro's lib bundler shares the single
  // bundled React like every other dep.
  ssr: { external: ['@electric-sql/pglite', '@tanstack/react-store'] },
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'react/jsx-dev-runtime',
      '@tanstack/react-router',
      '@tanstack/react-db',
      '@tanstack/db',
      '@tanstack/query-core',
      '@tanstack/query-db-collection',
      'zod',
      'react-markdown',
      'remark-gfm',
    ],
  },
  resolve: {
    tsconfigPaths: true,
    dedupe: ['react', 'react-dom'],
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
