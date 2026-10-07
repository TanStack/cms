import { createFileRoute } from '@tanstack/react-router'
import { collections, getSlugField } from '../schema'
import { listPublicDocs } from '../server/api'
import { getTheme } from '../lib/theme'
import { cmsHead } from '../lib/seo'
import { useCmsAuth } from '../lib/auth'
import { SiteShell } from '../components/site-shell'
import { DocsLayout } from '../components/docs-nav'
import { InteractivePageContent } from '../components/on-page-editor'
import type { DocPage } from '../components/docs-nav'
import type { NavItem } from '../components/site-shell'
import type { Doc } from '../schema'

function matchSlug(candidateSlug: unknown, paramId: string): boolean {
  if (typeof candidateSlug !== 'string' || !candidateSlug) return false
  return (
    candidateSlug === paramId ||
    candidateSlug === '/' + paramId ||
    candidateSlug.replace(/^\/+/, '') === paramId.replace(/^\/+/, '')
  )
}

function findPageDoc(
  store: Record<string, Record<string, Doc>>,
  paramId: string,
): { doc: Doc | null; resolvedId: string } {
  const allCols = collections()
  const pageSlugField =
    (allCols.page ? getSlugField(allCols.page) : undefined) ?? 'slug'
  const pages = store.page ?? {}
  if (pages[paramId]) {
    return { doc: pages[paramId], resolvedId: paramId }
  }
  for (const [docId, d] of Object.entries(pages)) {
    if (matchSlug(d[pageSlugField] ?? d.slug, paramId)) {
      return { doc: d, resolvedId: docId }
    }
  }
  for (const [colName, colDocs] of Object.entries(store)) {
    if (colName === 'page') continue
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

export const Route = createFileRoute('/p/$id')({
  loader: async ({ params }) => {
    const store = await listPublicDocs()
    const { doc, resolvedId } = findPageDoc(store, params.id)
    return { doc, resolvedId, pages: store.page ?? {} }
  },
  head: ({ loaderData }) => cmsHead(loaderData?.doc, { collection: 'page' }),
  component: RenderedPage,
})

type Pages = Record<string, Doc>
const str = (v: unknown) => (typeof v === 'string' ? v : '')

function docPages(pages: Pages): Array<DocPage> {
  return Object.entries(pages).map(([id, d]) => ({
    id,
    title: str(d.title) || id,
    slug: str(d.slug) || `/${id}`,
    sidebarLabel: str(d.sidebarLabel),
    sidebarOrder: typeof d.sidebarOrder === 'number' ? d.sidebarOrder : 0,
    published: Boolean(d.published),
  }))
}

function pageNav(pages: Pages): Array<NavItem> {
  return docPages(pages)
    .filter((p) => p.published && p.slug !== '/')
    .sort((a, b) => a.sidebarOrder - b.sidebarOrder)
    .map((p) => ({ id: p.id, label: p.sidebarLabel || p.title }))
}

function RenderedPage() {
  const { id } = Route.useParams()
  const { doc, resolvedId, pages } = Route.useLoaderData()
  const { variant } = getTheme()
  const { isAdmin } = useCmsAuth()

  if (!doc) {
    return (
      <SiteShell nav={pageNav(pages)}>
        <p className="text-red-600">No page with id “{id}”.</p>
      </SiteShell>
    )
  }

  if (!doc.published && !isAdmin) {
    return (
      <SiteShell nav={pageNav(pages)}>
        <p className="text-[var(--cms-muted)]">
          Not found or unpublished draft.
        </p>
      </SiteShell>
    )
  }

  const content = (
    <InteractivePageContent key={resolvedId} id={resolvedId} doc={doc} />
  )

  return (
    <SiteShell nav={pageNav(pages)}>
      <div className={isAdmin ? 'pb-28' : undefined}>
        {variant === 'docs' ? (
          <DocsLayout pages={docPages(pages)} currentId={resolvedId}>
            {content}
          </DocsLayout>
        ) : (
          <div
            className="mx-auto w-full"
            style={{ maxWidth: 'var(--cms-content-width)' }}
          >
            {content}
          </div>
        )}
      </div>
    </SiteShell>
  )
}
