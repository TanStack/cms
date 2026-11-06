/**
 * Public view for a `post` — the flat-body collection most migrated blogs use
 * (EmDash, WordPress, Payload). Supports interactive on-page editing and
 * object-scoped AI editing (title, author, excerpt, featured image, and full
 * Markdown editor for body) when signed in as an admin.
 */
import { createFileRoute, redirect } from '@tanstack/react-router'
import { cmsHead } from '@tanstack/cms-core'
import { getPublicDocument, resolveRedirect } from '@tanstack/cms-api/start'
import { loadNavPages, pageHref } from '../lib/public-data'
import { useCan } from '../lib/auth'
import { SiteShell } from '../components/site-shell'
import { InteractivePostContent } from '../components/on-page-editor'
import type { NavItem } from '../components/site-shell'
import type { Doc } from '@tanstack/cms-core'
import '../app-renderers'

export const Route = createFileRoute('/post/$id')({
  loader: async ({ params, location }) => {
    const [found, pages] = await Promise.all([
      getPublicDocument({
        data: { slugOrId: params.id, preferred: ['post'] },
      }),
      loadNavPages(),
    ])
    if (!found) {
      const match = await resolveRedirect({
        data: { path: location.pathname },
      })
      if (match) throw redirect({ href: match.to, statusCode: match.status })
    }
    return {
      doc: (found?.doc ?? null) as Doc | null,
      resolvedId: found?.id ?? params.id,
      pages,
    }
  },
  head: ({ loaderData }) =>
    cmsHead(loaderData?.doc, { collection: 'post', jsonLd: true }),
  component: PostPage,
})

type Pages = Record<string, Doc>
const str = (v: unknown) => (typeof v === 'string' ? v : '')

function pageNav(pages: Pages): Array<NavItem> {
  return Object.entries(pages)
    .filter(([, d]) => d.published && str(d.slug) !== '/')
    .sort(
      (a, b) =>
        (typeof a[1].sidebarOrder === 'number' ? a[1].sidebarOrder : 0) -
        (typeof b[1].sidebarOrder === 'number' ? b[1].sidebarOrder : 0),
    )
    .map(([id, d]) => ({
      id,
      label: str(d.sidebarLabel) || str(d.title) || id,
      href: pageHref(id, d),
    }))
}

function PostPage() {
  const { id } = Route.useParams()
  const { doc, resolvedId, pages } = Route.useLoaderData()
  const canSeeDrafts = useCan('content.read')
  const nav = pageNav(pages)

  if (!doc) {
    return (
      <SiteShell nav={nav}>
        <p className="text-red-600">No post with id “{id}”.</p>
      </SiteShell>
    )
  }

  if (!doc.published && !canSeeDrafts) {
    return (
      <SiteShell nav={nav}>
        <p className="text-[var(--cms-muted)]">
          Not found or unpublished draft.
        </p>
      </SiteShell>
    )
  }

  return (
    <SiteShell nav={nav}>
      <InteractivePostContent key={resolvedId} id={resolvedId} doc={doc} />
    </SiteShell>
  )
}
