/**
 * Server functions for the `/ai-settings` BYOK page. The key handling lives in
 * byok.server.ts (server-only); these just expose status / set / clear to the
 * client without the provider key ever crossing to the browser.
 */
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

export const byokStatus = createServerFn({ method: 'GET' }).handler(
  async () => {
    const m = await import('./byok.server')
    return { source: m.keySource(), model: m.resolveModel() }
  },
)

export const byokSet = createServerFn({ method: 'POST' })
  .validator(z.object({ key: z.string().min(1).max(500) }))
  .handler(async ({ data }) => {
    const m = await import('./byok.server')
    m.setStoredKey(data.key)
    return { source: m.keySource(), model: m.resolveModel() }
  })

export const byokClear = createServerFn({ method: 'POST' }).handler(
  async () => {
    const m = await import('./byok.server')
    m.clearStoredKey()
    return { source: m.keySource(), model: m.resolveModel() }
  },
)
