import { createServerFn } from '@tanstack/react-start'
import { getAuthSession } from '@tanstack/cms-api/start'

export const getBaseState = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { needsSetup } = await import('./auth.server')
    return { needsSetup: await needsSetup(), session: await getAuthSession() }
  },
)
