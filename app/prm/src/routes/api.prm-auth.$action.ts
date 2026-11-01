import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/api/prm-auth/$action')({
  server: {
    handlers: {
      POST: async ({ request, params }) =>
        (await import('../auth.server')).handlePrmAuth(request, params.action),
    },
  },
})
