import { createServerOnlyFn } from '@tanstack/react-start'
import { defineCms } from '@tanstack/cms-core'
import { collections } from './model'
import { seed } from './seed'
import { baseOps } from './operations'

export const cms = defineCms({
  collections,
  blockTypes: [],
  seed,
  ops: baseOps,
  theme: { name: 'TanStack Base', tagline: 'Your shop, your data.' },
  auth: {
    roleMapping: 'override',
    getUser: createServerOnlyFn(async ({ request }) =>
      (await import('./auth.server')).dbUser(request),
    ),
  },
  // V0 has no background analyses or dispatcher worker.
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
