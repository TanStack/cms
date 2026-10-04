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

export default defineConfig({
  plugins: [tailwindcss(), tanstackStart(), nitro(), viteReact()],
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
      '@tanstack/ai',
      '@tanstack/ai-anthropic',
      '@tanstack/ai-gemini',
      '@tanstack/ai-mcp',
    ],
  },
  nitro: {},
})
