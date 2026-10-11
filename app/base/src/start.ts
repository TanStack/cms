import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import './cms.config'

const schemaRegistry = createMiddleware().server(async ({ request, next }) => {
  const { withSchemaRegistry } = await import('./schema-registry.server')
  return withSchemaRegistry(
    !['GET', 'HEAD', 'OPTIONS'].includes(request.method),
    next,
  )
})

const apiAuth = createMiddleware().server(async ({ request, next }) => {
  const { guardApiRequest } = await import('./auth.server')
  const denied = await guardApiRequest(request)
  return denied ?? next()
})
const functionAuth = createMiddleware({ type: 'function' }).server(
  async ({ serverFnMeta, next }) => {
    // Metadata is embedded by the compiler, not provided by an RPC caller.
    if (!['getBaseState', 'getAuthSession'].includes(serverFnMeta.name)) {
      const { requireAuthenticated } = await import('@tanstack/cms-core/server')
      await requireAuthenticated(getRequest())
    }
    return next()
  },
)
export const startInstance = createStart(() => ({
  requestMiddleware: [
    createCsrfMiddleware({ filter: (ctx) => ctx.handlerType === 'serverFn' }),
    schemaRegistry,
    apiAuth,
  ],
  functionMiddleware: [functionAuth],
}))
