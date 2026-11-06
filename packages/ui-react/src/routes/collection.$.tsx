/**
 * A collection's public catch-all: `createRoutes` mounts a copy at
 * `{publicPrefix}/$` for each collection with a `publicPrefix`, and serves
 * the document whose locator is the rest of the path (`/docs` is the
 * collection root). Falls back to the redirects collection, then a 404.
 */
import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import {
  cmsHead,
  collections,
  getTheme,
  publicPrefixOf,
} from '@tanstack/cms-core'
import { get, resolveRedirect } from '@tanstack/cms-api/start'
import { docPagesOf, loadNavPages, pageNavOf } from '../lib/public-data'
import { useCan } from '../lib/auth'
import { SiteShell } from '../components/site-shell'
import { DocsLayout } from '../components/docs-nav'
import { InteractiveDocument } from '../components/on-page-editor'
import type { Doc } from '@tanstack/cms-core'
import '../app-renderers'

interface CollectionPage {
  collection: string
  id: string
  doc: Doc
  pages: Record<string, Doc>
}

/** The collection mounted at this copy's `{publicPrefix}/$`. */
function mountedCollection(): string | null {
  const prefix = Route.fullPath.replace(/\/?\$$/, '')
  const found = Object.values(collections()).find(
    (c) => c.publicPrefix !== undefined && publicPrefixOf(c) === prefix,
  )
  return found?.name ?? null
}

export const Route = createFileRoute('/$')({
  loader: async ({ params, location }): Promise<CollectionPage> => {
    const collection = mountedCollection()
    const [found, pages] = await Promise.all([
      collection
        ? get({ data: { collection, locator: params._splat ?? '' } })
        : null,
      loadNavPages(),
    ])
    if (!found || !collection) {
      const match = await resolveRedirect({
        data: { path: location.pathname },
      })
      if (match) throw redirect({ href: match.to, statusCode: match.status })
      throw notFound()
    }
    return { collection, id: found.id, doc: found.doc, pages }
  },
  head: ({ loaderData }) => {
    // Typed as this file's loader; in an app the route tree types `/$` as
    // whichever route mounts there.
    const data = loaderData as CollectionPage | undefined
    return data
      ? cmsHead(data.doc, { collection: data.collection, jsonLd: true })
      : {
          meta: [
            { title: 'Not found' },
            { name: 'robots', content: 'noindex, nofollow' },
          ],
        }
  },
  component: CollectionDocument,
  notFoundComponent: NotFound,
})

function CollectionDocument() {
  const { collection, id, doc, pages } = Route.useLoaderData() as CollectionPage
  const { variant } = getTheme()
  const canEdit = useCan('content.write')
  const content = (
    <InteractiveDocument
      key={`${collection}/${id}`}
      id={id}
      doc={doc}
      collection={collection}
    />
  )
  return (
    <SiteShell nav={pageNavOf(pages)}>
      <div className={canEdit ? 'pb-28' : undefined}>
        {variant === 'docs' && collection === 'page' ? (
          <DocsLayout pages={docPagesOf(pages)} currentId={id}>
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

function NotFound() {
  return (
    <SiteShell>
      <p className="text-[var(--cms-muted)]">No page here.</p>
    </SiteShell>
  )
}
