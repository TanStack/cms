/**
 * `@tanstack/cms-client/query` — plain TanStack Query bindings (no TanStack DB).
 *
 * Use these helpers when you want `@tanstack/react-query` (or `@tanstack/query-core`)
 * but do **not** need the live TanStack DB reactive layer.  The query keys emitted
 * here are **identical** to those used by `@tanstack/cms-client/db`, so
 * `subscribeCmsCollectionEvents` invalidations will hit either cache automatically.
 *
 * ```ts
 * import { createCmsClient } from '@tanstack/cms-client'
 * import {
 *   cmsCollectionQueryOptions,
 *   cmsDocumentQueryOptions,
 * } from '@tanstack/cms-client/query'
 * import { useQuery } from '@tanstack/react-query'
 *
 * const cms = createCmsClient({ baseUrl: '/api' })
 *
 * // List
 * const { data } = useQuery(cmsCollectionQueryOptions(cms, 'post'))
 *
 * // Single document
 * const { data: post } = useQuery(cmsDocumentQueryOptions(cms, 'post', 'my-slug'))
 * ```
 *
 * Peers: `@tanstack/query-core` is an **optional** peer (mirror of how
 * `@tanstack/db` / `@tanstack/query-db-collection` are declared for `./db`).
 */
import type {
  RegisteredCollectionName,
  RegisteredDoc,
} from '@tanstack/cms-core'
import type { CmsClient } from './client'
import { collectionKey } from './keys'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CmsCollectionQueryOptions {
  /** Maximum documents per page when paginating. Defaults to 500. */
  limit?: number
  /** Starting offset. */
  offset?: number
}

/** The shape returned by `cmsCollectionQueryOptions`. */
export interface CmsCollectionQueryResult<TDoc> {
  queryKey: [string, string, string]
  queryFn: () => Promise<Array<{ id: string } & TDoc>>
}

/** The shape returned by `cmsDocumentQueryOptions`. */
export interface CmsDocumentQueryResult<TDoc> {
  queryKey: [string, string, string, string]
  queryFn: () => Promise<TDoc | null>
}

// ---------------------------------------------------------------------------
// Collection — paginated list
// ---------------------------------------------------------------------------

const DEFAULT_PAGE_SIZE = 500

/**
 * TanStack Query options for a CMS collection (paginated list).
 *
 * ### Registry typing
 * When a CMS is registered via the `Register` module-augmentation the
 * `collection` parameter is narrowed to a known name and the result items are
 * typed as `RegisteredDoc<C> & { id: string }`.
 *
 * ### Overloads
 * 1. Registry-typed: `collection` extends `RegisteredCollectionName`.
 * 2. Unregistered / explicit `T`: pass any string + an explicit type argument.
 *
 * The returned object satisfies `UseQueryOptions` / `queryOptions()` from
 * `@tanstack/react-query` or `@tanstack/query-core`.
 */
// Overload 1: registered collection name
export function cmsCollectionQueryOptions<
  C extends RegisteredCollectionName,
  TDoc extends object = RegisteredDoc<C> & { id: string },
>(
  cms: CmsClient,
  collection: C,
  opts?: CmsCollectionQueryOptions,
): CmsCollectionQueryResult<TDoc>

// Overload 2: arbitrary string + explicit T
export function cmsCollectionQueryOptions<
  TDoc extends object = Record<string, unknown>,
>(
  cms: CmsClient,
  collection: string,
  opts?: CmsCollectionQueryOptions,
): CmsCollectionQueryResult<TDoc>

export function cmsCollectionQueryOptions<
  TDoc extends object = Record<string, unknown>,
>(
  cms: CmsClient,
  collection: string,
  opts: CmsCollectionQueryOptions = {},
): CmsCollectionQueryResult<TDoc> {
  const pageSize = opts.limit ?? DEFAULT_PAGE_SIZE
  return {
    queryKey: collectionKey(cms, collection),
    queryFn: async (): Promise<Array<{ id: string } & TDoc>> => {
      const rows: Array<{ id: string } & TDoc> = []
      const startOffset = opts.offset ?? 0
      for (let offset = startOffset; ; offset += pageSize) {
        const page = await cms.op('list', {
          collection,
          limit: pageSize,
          offset,
          populate: false,
        })
        for (const item of page.items) {
          rows.push({ ...(item.doc as TDoc), id: item.id })
        }
        if (page.items.length < pageSize || rows.length >= page.total) break
      }
      return rows
    },
  }
}

// ---------------------------------------------------------------------------
// Single document
// ---------------------------------------------------------------------------

/**
 * TanStack Query options for a single CMS document by id.
 *
 * The query key is `[...collectionKey(cms, collection), id]` — a strict superset
 * of the collection key, so `invalidateQueries({ queryKey: collectionKey(…) })`
 * from `subscribeCmsCollectionEvents` does **not** automatically invalidate
 * individual document queries (use `exact: false` if you want that behaviour).
 *
 * ### Registry typing
 * When a CMS is registered via the `Register` module-augmentation the result is
 * typed as `RegisteredDoc<C> | null`.
 *
 * ### Overloads
 * 1. Registry-typed: `collection` extends `RegisteredCollectionName`.
 * 2. Unregistered / explicit `T`: pass any string + an explicit type argument.
 */
// Overload 1: registered collection name
export function cmsDocumentQueryOptions<
  C extends RegisteredCollectionName,
  TDoc = RegisteredDoc<C>,
>(cms: CmsClient, collection: C, id: string): CmsDocumentQueryResult<TDoc>

// Overload 2: arbitrary string + explicit T
export function cmsDocumentQueryOptions<TDoc = Record<string, unknown>>(
  cms: CmsClient,
  collection: string,
  id: string,
): CmsDocumentQueryResult<TDoc>

export function cmsDocumentQueryOptions<TDoc = Record<string, unknown>>(
  cms: CmsClient,
  collection: string,
  id: string,
): CmsDocumentQueryResult<TDoc> {
  return {
    queryKey: [...collectionKey(cms, collection), id] as [
      string,
      string,
      string,
      string,
    ],
    queryFn: async (): Promise<TDoc | null> => {
      // Published documents for anonymous readers; drafts only for content
      // readers. `id` may also be the document's locator (its slug).
      const result =
        (await cms.op('get', { collection, id, populate: false })) ??
        (await cms.op('get', { collection, locator: id, populate: false }))
      return ((result?.doc as TDoc | undefined) ?? null) as TDoc | null
    },
  }
}
