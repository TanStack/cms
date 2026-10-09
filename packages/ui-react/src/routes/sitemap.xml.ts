/**
 * `GET /sitemap.xml` — published documents of collections that define `path`.
 *
 * Thin TanStack Start route over `handleSitemapApi` from `@tanstack/cms-api`.
 */
import { createFileRoute } from '@tanstack/react-router'
import { handleSitemapApi } from '@tanstack/cms-api'

export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleSitemapApi(request),
    },
  },
})
