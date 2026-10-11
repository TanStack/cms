import { createServerOnlyFn } from '@tanstack/react-start'
import { defineCms, interfaceScheduleHandlers } from '@tanstack/cms-core'
import { collections } from './model'
import { seed } from './seed'
import { baseOps } from './operations'

export const cms = defineCms({
  collections,
  blockTypes: [],
  seed,
  ops: baseOps,
  interfaces: {
    collection: 'interfaces',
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
    textAdapter: createServerOnlyFn(async () => {
      if (!process.env.ANTHROPIC_API_KEY) return null
      const { anthropicText } = await import('@tanstack/ai-anthropic')
      return anthropicText('claude-sonnet-4-6')
    }),
  },
})
declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
