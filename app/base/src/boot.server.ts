import { definePlugin } from 'nitro'
import { fetchViteEnv } from 'nitro/vite/runtime'

// Nitro loads the Start service lazily. Warm it on production boot so its
// dispatcher starts after an idle restart, before the first external request.
export default definePlugin(() => {
  if (process.env.NODE_ENV !== 'production') return
  const url = new URL(
    '/api/cms/v1/health',
    process.env.BASE_ORIGIN ?? 'http://localhost',
  )
  void fetchViteEnv('ssr', new Request(url))
    .then((response) => {
      if (!response.ok)
        throw new Error(`Startup health check returned ${response.status}`)
    })
    .catch((error) =>
      console.error('[tanstack-base] worker startup failed', error),
    )
})
