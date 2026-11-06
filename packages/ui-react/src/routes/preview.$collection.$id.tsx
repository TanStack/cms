/**
 * Shareable draft preview — a tokenized, read-only view of one document's
 * draft/pending version for an unauthenticated stakeholder.
 *
 * The link carries a `?t=<token>` minted in the editor ("Share preview link").
 * The loader resolves the document via the `getPreviewDocument` op, which
 * verifies the token (valid, unexpired, bound to exactly this document) with
 * no session and is rate-limited. An invalid/expired/mismatched token yields no
 * document, so the page shows "Preview not available" — never other content.
 */
import { createFileRoute } from '@tanstack/react-router'
import { cmsHead } from '@tanstack/cms-core'
import { getPreviewDocument } from '@tanstack/cms-api/start'
import { SiteShell } from '../components/site-shell'
import { InteractiveDocument } from '../components/on-page-editor'
import type { Doc } from '@tanstack/cms-core'
import '../app-renderers'

interface PreviewSearch {
  t?: string
}

export const Route = createFileRoute('/preview/$collection/$id')({
  validateSearch: (search: Record<string, unknown>): PreviewSearch => ({
    t: typeof search.t === 'string' && search.t ? search.t : undefined,
  }),
  loaderDeps: ({ search }) => ({ t: search.t }),
  loader: async ({ params, deps }) => {
    if (!deps.t)
      return { doc: null as Doc | null, collection: params.collection }
    try {
      const result = await getPreviewDocument({
        data: { collection: params.collection, id: params.id, token: deps.t },
      })
      return {
        doc: (result?.doc ?? null) as Doc | null,
        collection: params.collection,
      }
    } catch {
      // Invalid / expired / mismatched / rate-limited: reveal nothing.
      return { doc: null as Doc | null, collection: params.collection }
    }
  },
  // Previews must never be indexed, even though the draft may be "published".
  head: ({ loaderData }) =>
    cmsHead(loaderData?.doc, {
      collection: loaderData?.collection,
      noindex: true,
    }),
  component: PreviewPage,
})

function PreviewPage() {
  const { id } = Route.useParams()
  const { doc, collection } = Route.useLoaderData()

  if (!doc) {
    return (
      <SiteShell>
        <p className="text-[var(--cms-muted)]">
          Preview not available. This link may have expired or been revoked.
        </p>
      </SiteShell>
    )
  }

  return (
    <SiteShell>
      <div
        className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900"
        role="status"
      >
        Draft preview — shared read-only link. Not the live published version.
      </div>
      <InteractiveDocument key={id} id={id} doc={doc} collection={collection} />
    </SiteShell>
  )
}
