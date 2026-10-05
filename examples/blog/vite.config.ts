import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Make .env / .env.local provider keys visible to server functions in dev.
// Vite only exposes VITE_* to the client; our server code reads process.env
// (ANTHROPIC_API_KEY, etc.), so merge the loaded env into process.env here.
// ponytail: dev convenience. In prod, set real env vars.
const env = loadEnv(process.env.NODE_ENV ?? 'development', process.cwd(), '')
for (const [key, value] of Object.entries(env)) {
  if (process.env[key] === undefined) process.env[key] = value
}

// The CMS routes physically live in the @tanstack-cms/core package. We point
// the TanStack Start router generator at that directory, so this app's route
// tree is generated from files shipped by the package — the "routes in another
// package" test. Resolved through this app's node_modules symlink so it works
// regardless of where pnpm places the sources.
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
    port: 3003,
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
