import { createServerOnlyFn } from '@tanstack/react-start'
import { defineCms, interfaceScheduleHandlers } from '@tanstack/cms-core'
import { aiRuntime } from '@tanstack/cms-core/ai'
import { quickjsInterfaceRuntime } from '@tanstack/cms-core/interfaces-quickjs'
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
    runtime: quickjsInterfaceRuntime(),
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
    runtime: aiRuntime(),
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
