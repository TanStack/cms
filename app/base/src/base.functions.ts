import { createServerFn } from '@tanstack/react-start'
import { getAuthSession } from '@tanstack/cms-api/start'

export const getBaseState = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { needsSetup } = await import('./auth.server')
    const session = await getAuthSession()
    const { publishedSchemas } = await import('./schema-registry.server')
    return {
      needsSetup: await needsSetup(),
      session,
      schemas: publishedSchemas({
        session,
        actor: session.user?.id ?? 'anonymous',
      }),
    }
  },
)
