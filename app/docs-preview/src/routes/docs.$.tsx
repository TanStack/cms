/**
 * `/docs/$` — the read-only docs reader. Replaces the CMS's built-in collection
 * catch-all for the `page` collection so the sidebar comes from the ingested
 * `nav.json` (config-first order) and the body renders read-only, with its
 * relative Markdown links rewritten to `/docs/<slug>` so cross-links work.
 */
import {
  createFileRoute,
  Link,
  notFound,
  redirect,
} from '@tanstack/react-router'
import { cmsHead } from '@tanstack/cms-core'
import { get, resolveRedirect } from '@tanstack/cms-api/start'
import type { Doc } from '@tanstack/cms-core'
import { DevNav } from '../components/shell'
import { DocsMarkdown } from '../components/docs-markdown'
import { DocsSidebar, flattenNav } from '../components/docs-sidebar'
import { getNav } from '../ingest.api'
import { docHref, rewriteLinks } from '../lib/links'
import type { NavData } from '../ingest-artifacts.server'

interface DocsPage {
  id: string
  doc: Doc
  slug: string
  nav: NavData | null
}

export const Route = createFileRoute('/docs/$')({
  loader: async ({ params, location }): Promise<DocsPage> => {
    const locator = params._splat ?? ''
    const nav = await getNav()
    if (!locator) {
      // /docs has no page of its own; land on the first nav entry.
      const first = flattenNav(nav)[0]
      if (first) throw redirect({ href: docHref(first.slug) })
      throw notFound()
    }
    const found = await get({ data: { collection: 'page', locator } })
    if (!found) {
      const match = await resolveRedirect({ data: { path: location.pathname } })
      if (match) throw redirect({ href: match.to, statusCode: match.status })
      throw notFound()
    }
    return {
      id: found.id,
      doc: found.doc,
      slug: String(found.doc.slug ?? locator),
      nav,
    }
  },
  head: ({ loaderData }) => {
    const data = loaderData as DocsPage | undefined
    return data
      ? cmsHead(data.doc, { collection: 'page' })
      : { meta: [{ title: 'Not found' }] }
  },
  component: DocsReader,
  notFoundComponent: () => (
    <Shell>
      <p className="text-[var(--cms-muted,#6b7280)]">No page here.</p>
    </Shell>
  ),
})

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-white text-[var(--cms-fg,#353841)]">
      <DevNav />
      <div className="mx-auto flex w-full max-w-[82rem] gap-10 px-6">
        {children}
      </div>
    </div>
  )
}

function blockMarkdown(doc: Doc): string {
  const blocks = (doc as { blocks?: Array<{ markdown?: string }> }).blocks
  return blocks?.map((b) => b.markdown ?? '').join('\n\n') ?? ''
}

function DocsReader() {
  const { doc, slug, nav } = Route.useLoaderData() as DocsPage
  const flat = flattenNav(nav)
  const idx = flat.findIndex((p) => p.slug === slug)
  const prev = idx > 0 ? flat[idx - 1] : undefined
  const next = idx >= 0 && idx < flat.length - 1 ? flat[idx + 1] : undefined
  const markdown = rewriteLinks(blockMarkdown(doc), slug)

  return (
    <Shell>
      <DocsSidebar nav={nav} currentSlug={slug} />
      <main className="min-w-0 flex-1 py-8">
        <article
          className="prose styled-markdown max-w-none"
          style={{ maxWidth: 'var(--cms-content-width, 46rem)' }}
        >
          <h1>{String(doc.title ?? '')}</h1>
          <DocsMarkdown>{markdown}</DocsMarkdown>
        </article>
        <nav className="mt-12 flex max-w-[46rem] justify-between border-t border-[var(--cms-border,#e6e8eb)] pt-6 text-sm">
          {prev ? (
            <Link
              to={docHref(prev.slug)}
              className="text-[var(--cms-accent,#3b5bff)]"
            >
              ← {prev.title}
            </Link>
          ) : (
            <span />
          )}
          {next ? (
            <Link
              to={docHref(next.slug)}
              className="text-right text-[var(--cms-accent,#3b5bff)]"
            >
              {next.title} →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      </main>
    </Shell>
  )
}
