import { createServerOnlyFn } from '@tanstack/react-start'
import { defineCms, interfaceScheduleHandlers } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { seed } from './seed'
import { baseOps } from './operations'
import { definition } from './cms.definition'
import { collectionRuntimes } from './collection-runtime'

export const cms = defineCms(definition, {
  storage: createPgliteStorage,
  collections: collectionRuntimes,
  blockTypes: [],
  seed,
  ops: baseOps,
  interfaces: {
    collection: 'interfaces',
    // Server-only: a dynamic import keeps the QuickJS/code-mode (and its
    // transitive @tanstack/ai) packages out of the client bundle.
    runtime: createServerOnlyFn(
      async () =>
        (
          await import('@tanstack/cms-core/interfaces-quickjs')
        ).quickjsInterfaceRuntime(),
    ),
    scheduleSession: createServerOnlyFn(async (userId: string) =>
      (await import('./auth.server')).scheduleSession(userId),
    ),
  },
  eventHandlers: interfaceScheduleHandlers(
    'interfaces',
    createServerOnlyFn(async (ctx) =>
      (await import('@tanstack/cms-core/server')).handleInterfaceScheduleEvent(
        ctx,
      ),
    ),
  ),
  theme: { name: 'TanStack Base', tagline: 'Your shop, your data.' },
  auth: {
    roleMapping: 'override',
    getUser: createServerOnlyFn(async ({ request }) =>
      (await import('./auth.server')).dbUser(request),
    ),
  },
  // Base's worker refreshes the DB schema registry before each durable dispatch.
  events: { dispatch: 'manual' },
  security: { trustForwardedHost: true },
  ai: {
    // Server-only: a dynamic import keeps `@tanstack/ai` out of the client
    // bundle this isomorphic config is also pulled into.
    runtime: createServerOnlyFn(
      async () => (await import('@tanstack/cms-core/ai')).aiRuntime(),
    ),
    textAdapter: createServerOnlyFn(async () =>
      (await import('./ai.server')).textAdapter(),
    ),
    agentInstructions: createServerOnlyFn(async (ctx) =>
      (await import('./chat.server')).instructions(ctx),
    ),
  },
})
declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof definition
  }
}
