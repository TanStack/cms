/**
 * `@tanstack/cms-client/db` — TanStack DB bindings for the CMS API.
 *
 * Turns any CMS collection into a live TanStack DB collection:
 *
 * ```ts
 * import { createCmsClient } from '@tanstack/cms-client'
 * import { createCmsCollectionOptions } from '@tanstack/cms-client/db'
 * import { createCollection } from '@tanstack/db'
 *
 * const cms = createCmsClient({ baseUrl: '/api' })
 * const products = createCollection(
 *   createCmsCollectionOptions(cms, queryClient, 'product'),
 * )
 *
 * // Then query it live:
 * const { data } = useLiveQuery({
 *   query: (q) => q.from({ products }).where(({ products }) => eq(products.stock, 0)),
 * })
 * ```
 *
 * Reads go through the CMS HTTP API (`listPublishedDocuments`, which includes
 * drafts for content readers); writes go through the CMS operations
 * (`createDoc` / `saveDoc` / `deleteDoc`), so validation, revisions, and the
 * review queue keep working. Updates publish directly rather than leaving a
 * draft, so the live query reflects them. This is the
 * "serve" half of the CMS data layer: the CMS becomes one source among many
 * behind TanStack DB's collection abstraction.
 */
import { queryCollectionOptions } from '@tanstack/query-db-collection'
import type { QueryClient } from '@tanstack/query-core'
import type { CmsClient } from './client'

export interface CmsCollectionDbOptions {
  /** Row key extractor. Defaults to the document id. */
  getKey?: (row: Record<string, unknown>) => string
  /** Poll the API on an interval (ms). Useful when the CMS admin edits the
   * same collection — the live query picks up external changes. */
  refetchInterval?: number
}

const PAGE_SIZE = 500

function stripId(row: Record<string, unknown>): {
  id: string
  doc: Record<string, unknown>
} {
  const { id, ...doc } = row
  return { id: String(id ?? crypto.randomUUID()), doc }
}

/**
 * TanStack DB collection options backed by a CMS collection over HTTP.
 * Pass the result to `createCollection()` from `@tanstack/db`.
 *
 * `T` describes the document fields (without `id`); rows are
 * `T & { id: string }`.
 */
export function createCmsCollectionOptions<
  T extends object = Record<string, unknown>,
>(
  cms: CmsClient,
  queryClient: QueryClient,
  collection: string,
  opts: CmsCollectionDbOptions = {},
) {
  const getKey =
    opts.getKey ?? ((row: Record<string, unknown>) => String(row.id))
  return queryCollectionOptions({
    queryKey: ['cms', collection],
    queryFn: async (): Promise<Array<T & { id: string }>> => {
      const rows: Array<T & { id: string }> = []
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const page = await cms.op('listPublishedDocuments', {
          collection,
          limit: PAGE_SIZE,
          offset,
        })
        for (const item of page.items) {
          rows.push({ ...(item.doc as T), id: item.id })
        }
        if (page.items.length < PAGE_SIZE || rows.length >= page.total) break
      }
      return rows
    },
    queryClient,
    getKey,
    ...(opts.refetchInterval ? { refetchInterval: opts.refetchInterval } : {}),
    onInsert: async ({ transaction }) => {
      for (const m of transaction.mutations) {
        const { id, doc } = stripId(m.modified as Record<string, unknown>)
        await cms.op('createDoc', { collection, id, doc })
      }
    },
    onUpdate: async ({ transaction }) => {
      for (const m of transaction.mutations) {
        const { doc } = stripId(m.modified as Record<string, unknown>)
        await cms.op('saveDoc', {
          collection,
          id: String(m.key),
          doc,
          publish: true,
        })
      }
    },
    onDelete: async ({ transaction }) => {
      for (const m of transaction.mutations) {
        await cms.op('deleteDoc', { collection, id: String(m.key) })
      }
    },
  })
}
