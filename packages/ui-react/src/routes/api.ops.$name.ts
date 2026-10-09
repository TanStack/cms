/**
 * `GET|POST /api/ops/:name` — UI operation dispatcher (typed-client backend).
 *
 * Thin TanStack Start route: all logic lives in `@tanstack/cms-api`
 * (`createCmsApiHandler`), which bare API servers mount directly.
 */
import { createFileRoute } from '@tanstack/react-router'
import { createCmsApiHandler } from '@tanstack/cms-api'

const handle = createCmsApiHandler()

export const Route = createFileRoute('/api/ops/$name')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handle(request),
      POST: ({ request }: { request: Request }) => handle(request),
    },
  },
})
