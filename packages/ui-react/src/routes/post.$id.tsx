/**
 * Public view for a `post` — the flat-body collection most migrated blogs use
 * (EmDash, WordPress, Payload). Supports interactive on-page editing and
 * object-scoped AI editing (title, author, excerpt, featured image, and full
 * Markdown editor for body) when signed in as an admin.
 */
import { createFileRoute } from '@tanstack/react-router'
import { cmsHead, collections, getSlugField } from '@tanstack/cms-core'
import { listPublicDocs } from '@tanstack/cms-api/start'
import { useCmsAuth } from '../lib/auth'
import { SiteShell } from '../components/site-shell'
import { InteractivePostContent } from '../components/on-page-editor'
import type { NavItem } from '../components/site-shell'
import type { Doc } from '@tanstack/cms-core'

function matchSlug(candidateSlug: unknown, paramId: string): boolean {
  if (typeof candidateSlug !== 'string' || !candidateSlug) return false
  return (
    candidateSlug === paramId ||
    candidateSlug === '/' + paramId ||
    candidateSlug.replace(/^\/+/, '') === paramId.replace(/^\/+/, '')
  )
}

function findPostDoc(
  store: Record<string, Record<string, Doc>>,
  paramId: string,
): { doc: Doc | null; resolvedId: string } {
  const allCols = collections()
  const postSlugField =
    (allCols.post ? getSlugField(allCols.post) : undefined) ?? 'slug'
  const posts = store.post ?? {}
  if (posts[paramId]) {
    return { doc: posts[paramId], resolvedId: paramId }
  }
  for (const [docId, d] of Object.entries(posts)) {
    if (matchSlug(d[postSlugField] ?? d.slug, paramId)) {
      return { doc: d, resolvedId: docId }
    }
  }
  for (const [colName, colDocs] of Object.entries(store)) {
    if (colName === 'page' || colName === 'post') continue
    const col = allCols[colName]
    const slugField = (col ? getSlugField(col) : undefined) ?? 'slug'
    if (colDocs[paramId]) {
      return { doc: colDocs[paramId], resolvedId: paramId }
    }
    for (const [docId, d] of Object.entries(colDocs)) {
      if (matchSlug(d[slugField] ?? d.slug, paramId)) {
        return { doc: d, resolvedId: docId }
      }
    }
  }
  return { doc: null, resolvedId: paramId }
}

export const Route = createFileRoute('/post/$id')({
  loader: async ({ params }) => {
    const store = await listPublicDocs()
    const { doc, resolvedId } = findPostDoc(store, params.id)
    return { doc, resolvedId, pages: store.page ?? {} }
  },
  head: ({ loaderData }) => cmsHead(loaderData?.doc, { collection: 'post' }),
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
  const { doc, resolvedId, pages } = Route.useLoaderData()
  const { isAdmin } = useCmsAuth()
  const nav = pageNav(pages)

  if (!doc) {
    return (
      <SiteShell nav={nav}>
        <p className="text-red-600">No post with id “{id}”.</p>
      </SiteShell>
    )
  }

  if (!doc.published && !isAdmin) {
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
