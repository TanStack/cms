/**
 * `GET /api/media/$name` — uploaded media bytes.
 *
 * Thin TanStack Start route: all logic lives in `@tanstack/cms-api`
 * (`handleMediaApi`), which bare API servers mount directly.
 */
import { createFileRoute } from '@tanstack/react-router'
import { handleMediaApi } from '@tanstack/cms-api'

export const Route = createFileRoute('/api/media/$name')({
  server: {
    handlers: {
      GET: ({
        request,
        params,
      }: {
        request: Request
        params: { name: string }
      }) => handleMediaApi(request, params.name),
      HEAD: ({
        request,
        params,
      }: {
        request: Request
        params: { name: string }
      }) => handleMediaApi(request, params.name),
    },
  },
})
