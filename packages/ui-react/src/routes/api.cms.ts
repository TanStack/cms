/**
 * `POST /api/cms` — WebMCP JSON-RPC op dispatcher.
 *
 * Thin TanStack Start route: all logic lives in `@tanstack/cms-api`
 * (`handleCmsApi`), which bare API servers mount directly.
 */
import { createFileRoute } from '@tanstack/react-router'
import { handleCmsApi } from '@tanstack/cms-api'

export const Route = createFileRoute('/api/cms')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleCmsApi(request),
      POST: ({ request }: { request: Request }) => handleCmsApi(request),
    },
  },
})
