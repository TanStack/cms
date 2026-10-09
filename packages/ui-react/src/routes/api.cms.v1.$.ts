/**
 * `/api/cms/v1/*` — the versioned HTTP API (ops catalog, OpenAPI document,
 * and `ops/:name`), as used by `@tanstack/cms-client`.
 *
 * Thin TanStack Start route over `createCmsApiHandler()` from `@tanstack/cms-api`.
 */
import { createFileRoute } from '@tanstack/react-router'
import { createCmsApiHandler } from '@tanstack/cms-api'

const handle = createCmsApiHandler()
const run = ({ request }: { request: Request }) => handle(request)

export const Route = createFileRoute('/api/cms/v1/$')({
  server: {
    handlers: { GET: run, POST: run },
  },
})
