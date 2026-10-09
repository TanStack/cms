import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [tailwindcss(), tanstackStart(), nitro(), viteReact()],
  resolve: {
    tsconfigPaths: true,
  },
  server: {
    strictPort: true,
    port: 3020,
    host: true,
  },
  build: {
    target: 'es2022',
  },
  ssr: {
    noExternal: ['@tanstack/cms-api', '@tanstack/cms-core'],
  },
})
