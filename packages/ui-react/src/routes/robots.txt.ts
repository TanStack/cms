/**
 * `GET /robots.txt` — crawl rules (admin and API paths disallowed) plus the
 * sitemap location.
 *
 * Thin TanStack Start route over `handleRobotsApi` from `@tanstack/cms-api`.
 */
import { createFileRoute } from '@tanstack/react-router'
import { handleRobotsApi } from '@tanstack/cms-api'

export const Route = createFileRoute('/robots.txt')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleRobotsApi(request),
    },
  },
})
