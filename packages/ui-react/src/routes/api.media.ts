/**
 * `POST /api/media` — upload an image (multipart `file` or raw body).
 *
 * Thin TanStack Start route: all logic lives in `@tanstack/cms-api`
 * (`handleMediaUploadApi`), which bare API servers mount directly.
 */
import { createFileRoute } from '@tanstack/react-router'
import { handleMediaUploadApi } from '@tanstack/cms-api'

export const Route = createFileRoute('/api/media')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) =>
        handleMediaUploadApi(request),
    },
  },
})
