import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/api/base-auth/$action')({
  server: {
    handlers: {
      POST: async ({ request, params }) =>
        (await import('../auth.server')).handleAuth(request, params.action),
    },
  },
})
