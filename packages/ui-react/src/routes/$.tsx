/**
 * Catch-all for unmatched paths: follows the redirects collection, else
 * renders a 404 inside the site shell.
 */
import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { resolveRedirect } from '@tanstack/cms-api/start'
import { SiteShell } from '../components/site-shell'
import '../app-renderers'

export const Route = createFileRoute('/$')({
  loader: async ({ location }) => {
    const match = await resolveRedirect({ data: { path: location.pathname } })
    if (match) throw redirect({ href: match.to, statusCode: match.status })
    throw notFound()
  },
  head: () => ({
    meta: [
      { title: 'Not found' },
      { name: 'robots', content: 'noindex, nofollow' },
    ],
  }),
  component: NotFound,
  notFoundComponent: NotFound,
})

function NotFound() {
  const { _splat } = Route.useParams()
  return (
    <SiteShell>
      <p className="text-[var(--cms-muted)]">No page at “/{_splat}”.</p>
    </SiteShell>
  )
}
