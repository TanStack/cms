/**
 * Public view for a `post` — the flat-body collection most migrated blogs use
 * (EmDash, WordPress, Payload). Supports interactive on-page editing and
 * object-scoped AI editing (title, author, excerpt, featured image, and full
 * Markdown editor for body) when signed in as an admin.
 */
import { createFileRoute } from '@tanstack/react-router'
import { listDocs } from '../server/api'
import { SiteShell } from '../components/site-shell'
import { InteractivePostContent } from '../components/on-page-editor'
import type { NavItem } from '../components/site-shell'
import type { Doc } from '../schema'

export const Route = createFileRoute('/post/$id')({
  loader: async ({ params }) => {
    const store = await listDocs()
    const doc = store.post?.[params.id] ?? null
    return { doc, pages: store.page ?? {} }
  },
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
    }))
}

function PostPage() {
  const { id } = Route.useParams()
  const { doc, pages } = Route.useLoaderData()
  const nav = pageNav(pages)

  if (!doc) {
    return (
      <SiteShell nav={nav}>
        <p className="text-red-600">No post with id “{id}”.</p>
      </SiteShell>
    )
  }

  return (
    <SiteShell nav={nav}>
      <InteractivePostContent key={id} id={id} doc={doc} />
    </SiteShell>
  )
}
