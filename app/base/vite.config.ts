import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { index, route } from '@tanstack/virtual-file-routes'
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'
import { definition } from './src/cms.definition'

const quickjsPackages = [
  'quickjs-emscripten',
  'quickjs-emscripten-core',
  '@jitl/quickjs-wasmfile-release-sync',
  '@jitl/quickjs-wasmfile-release-asyncify',
  '@jitl/quickjs-wasmfile-debug-sync',
  '@jitl/quickjs-wasmfile-debug-asyncify',
]

export default defineConfig({
  plugins: [
    tanstackCms(),
    tailwindcss(),
    tanstackStart({
      router: {
        virtualRouteConfig: createRoutes(definition, {
          rootFile: './__root.tsx',
          public: false,
          admin: { agent: './agent.tsx' },
          custom: [
            index('./home.tsx'),
            route('/setup', './setup.tsx'),
            route('/collections', './collections.tsx'),
            route('/interfaces', './interfaces.tsx'),
            route('/login', './login.tsx'),
            route('/accept-invite', './accept-invite.tsx'),
            route('/c/$collection', './c.$collection.tsx'),
            route('/r/$report', './r.$report.tsx'),
            route('/p/$page', './p.$page.tsx'),
            route('/api/base-auth/$action', './api.base-auth.$action.ts'),
          ],
        }),
      },
    }),
    nitro({
      plugins: ['./src/boot.server.ts'],
      traceDeps: quickjsPackages.map((name) => `${name}*`),
    }),
    viteReact(),
  ],
  // Keep QuickJS packages intact so Nitro traces their adjacent WASM assets.
  // @tanstack/react-store is also externalized so its CJS
  // use-sync-external-store shim resolves the single bundled React copy at
  // runtime instead of being inlined into the app chunk (which pulls in a
  // second React and crashes production SSR with "Invalid hook call").
  // Nitro's lib bundler shares React with every other dep.
  ssr: { external: [...quickjsPackages, '@tanstack/react-store'] },
  // Prebundle the complete browser dependency set once so linked workspace
  // routes do not trigger a second React optimizer generation mid-hydration.
  optimizeDeps: {
    noDiscovery: true,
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
      'react-markdown',
      'remark-gfm',
      'zod',
    ],
  },
  resolve: { tsconfigPaths: true, dedupe: ['react', 'react-dom'] },
  server: { port: 3000, strictPort: true, host: '127.0.0.1' },
  build: { target: 'es2022' },
})
