import { createFileRoute, redirect } from '@tanstack/react-router'
import { cmsHead, getTheme } from '@tanstack/cms-core'
import { getPublicDocument, resolveRedirect } from '@tanstack/cms-api/start'
import { loadNavPages, pageHref } from '../lib/public-data'
import { useCan } from '../lib/auth'
import { SiteShell } from '../components/site-shell'
import { DocsLayout } from '../components/docs-nav'
import { InteractivePageContent } from '../components/on-page-editor'
import type { DocPage } from '../components/docs-nav'
import type { NavItem } from '../components/site-shell'
import type { Doc } from '@tanstack/cms-core'
import '../app-renderers'

export const Route = createFileRoute('/p/$id')({
  loader: async ({ params, location }) => {
    const [found, pages] = await Promise.all([
      getPublicDocument({
        data: { slugOrId: params.id, preferred: ['page'] },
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
    cmsHead(loaderData?.doc, { collection: 'page', jsonLd: true }),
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
    href: pageHref(id, d),
  }))
}

function pageNav(pages: Pages): Array<NavItem> {
  return docPages(pages)
    .filter((p) => p.published && p.slug !== '/')
    .sort((a, b) => a.sidebarOrder - b.sidebarOrder)
    .map((p) => ({
      id: p.id,
      label: p.sidebarLabel || p.title,
      href: p.href,
    }))
}

function RenderedPage() {
  const { id } = Route.useParams()
  const { doc, resolvedId, pages } = Route.useLoaderData()
  const { variant } = getTheme()
  const canSeeDrafts = useCan('content.read')
  const canEdit = useCan('content.write')

  if (!doc) {
    return (
      <SiteShell nav={pageNav(pages)}>
        <p className="text-red-600">No page with id “{id}”.</p>
      </SiteShell>
    )
  }

  if (!doc.published && !canSeeDrafts) {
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
      <div className={canEdit ? 'pb-28' : undefined}>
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
