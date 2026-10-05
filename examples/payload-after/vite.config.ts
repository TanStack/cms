import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Make .env / .env.local provider keys visible to server functions in dev.
const env = loadEnv(process.env.NODE_ENV ?? 'development', process.cwd(), '')
for (const [key, value] of Object.entries(env)) {
  if (process.env[key] === undefined) process.env[key] = value
}

// The CMS routes physically live in @tanstack-cms/core — point the router
// generator at that package's routes dir (see the repo README).
const coreRoutesDir = fileURLToPath(
  new URL('./node_modules/@tanstack-cms/core/src/routes', import.meta.url),
)

export default defineConfig({
  plugins: [
    tailwindcss(),
    tanstackStart({
      router: {
        routesDirectory: coreRoutesDir,
        generatedRouteTree: fileURLToPath(
          new URL('./src/routeTree.gen.ts', import.meta.url),
        ),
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
      '@tanstack-cms/core',
      '@tanstack/ai',
      '@tanstack/ai-anthropic',
      '@tanstack/ai-gemini',
      '@tanstack/ai-mcp',
    ],
  },
  nitro: {},
})
