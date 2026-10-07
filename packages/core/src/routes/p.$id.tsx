import { createFileRoute } from '@tanstack/react-router'
import { listDocs } from '../server/api'
import { getTheme } from '../lib/theme'
import { useCmsAuth } from '../lib/auth'
import { SiteShell } from '../components/site-shell'
import { DocsLayout } from '../components/docs-nav'
import { InteractivePageContent } from '../components/on-page-editor'
import type { DocPage } from '../components/docs-nav'
import type { NavItem } from '../components/site-shell'
import type { Doc } from '../schema'

export const Route = createFileRoute('/p/$id')({
  loader: async ({ params }) => {
    const store = await listDocs()
    const doc = store.page?.[params.id] ?? null
    return { doc, pages: store.page ?? {} }
  },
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
  const { doc, pages } = Route.useLoaderData()
  const { variant } = getTheme()
  const { isAdmin } = useCmsAuth()

  if (!doc) {
    return (
      <SiteShell nav={pageNav(pages)}>
        <p className="text-red-600">No page with id “{id}”.</p>
      </SiteShell>
    )
  }

  const content = <InteractivePageContent key={id} id={id} doc={doc} />

  return (
    <SiteShell nav={pageNav(pages)}>
      <div className={isAdmin ? 'pb-28' : undefined}>
        {variant === 'docs' ? (
          <DocsLayout pages={docPages(pages)} currentId={id}>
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
