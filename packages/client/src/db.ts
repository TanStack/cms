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
 * Reads go through the CMS HTTP API (`list`, which includes drafts for content
 * readers); writes go through the CMS operations (`save` / `deleteDoc`), so
 * validation, revisions, and the review queue keep working. Read-only collections
 * omit mutation handlers automatically.
 */
import { queryCollectionOptions } from '@tanstack/query-db-collection'
import type { QueryClient } from '@tanstack/query-core'
import type {
  RegisteredCollectionName,
  RegisteredDoc,
} from '@tanstack/cms-core'
import type { CmsClient } from './client'
import { collectionKey, collectionKeyString } from './keys'

export { collectionKey } from './keys'

export interface CmsCollectionDbOptions {
  /** Row key extractor. Defaults to the document id. */
  getKey?: (row: Record<string, unknown>) => string
  /** Poll the API on an interval (ms). Useful when the CMS admin edits the
   * same collection — the live query picks up external changes. */
  refetchInterval?: number
  /**
   * If true, omit `onInsert` / `onUpdate` / `onDelete` mutation handlers so
   * the TanStack DB collection is read-only. Defaults to the registered
   * collection's `readOnly` status when available.
   */
  readOnly?: boolean
  /**
   * Subscribe to the server's `/api/cms/v1/events` SSE stream and invalidate
   * the collection query in real time when documents change.
   *
   * The subscription is now owned by the collection's sync lifecycle:
   * it starts when the collection first syncs and tears down on cleanup,
   * so there is no leaked connection and no manual `unsubscribe` to call.
   * `subscribeCmsCollectionEvents` is still exported for manual use.
   */
  live?: boolean
  onStaged?: (change: { id: string; pendingId?: string }) => void
}

export interface CmsLiveEvent {
  event:
    | 'document.created'
    | 'document.updated'
    | 'document.published'
    | 'document.unpublished'
    | 'document.deleted'
  collection: string
  id: string
  at: string
}

/**
 * Subscribe to the CMS Server-Sent Events stream (`/api/cms/v1/events`) for a
 * collection and automatically invalidate `['cms', scope, collection]` on
 * `queryClient` whenever a document changes. Uses `cms.fetch` so custom
 * `fetch` and `getAuthHeader` work seamlessly in browsers, SSR, and tests.
 */
export function subscribeCmsCollectionEvents(
  cms: CmsClient,
  queryClient: QueryClient,
  collection: string,
  options: {
    onEvent?: (event: CmsLiveEvent) => void
    retryDelay?: number
  } = {},
): () => void {
  const controller = new AbortController()
  const decoder = new TextDecoder()
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | undefined

  void (async () => {
    let attempts = 0
    while (!controller.signal.aborted) {
      try {
        const res = await cms.fetch(
          `/api/cms/v1/events?collection=${encodeURIComponent(collection)}`,
          {
            headers: { Accept: 'text/event-stream' },
            signal: controller.signal,
          },
        )
        if (res.status === 401 || res.status === 403) return
        if (!res.ok || !res.body) throw new Error('Event stream unavailable')
        if (attempts > 0)
          await queryClient.invalidateQueries({
            queryKey: collectionKey(cms, collection),
          })
        const reader = res.body.getReader()
        activeReader = reader
        let buffer = ''
        for (;;) {
          const { done, value } = await reader.read()
          if (done || controller.signal.aborted) break
          buffer += decoder.decode(value, { stream: true })
          const frames = buffer.split('\n\n')
          buffer = frames.pop() ?? ''
          for (const frame of frames) {
            let eventType = 'message'
            let dataLine = ''
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) {
                eventType = line.slice(6).trim()
              } else if (line.startsWith('data:')) {
                dataLine = line.slice(5).trim()
              }
            }
            if (eventType === 'connected' || !dataLine) continue
            try {
              const parsed = JSON.parse(dataLine) as CmsLiveEvent
              if (parsed.collection === collection) {
                attempts = 0
                options.onEvent?.(parsed)
                await queryClient.invalidateQueries({
                  queryKey: collectionKey(cms, collection),
                })
              }
            } catch {
              // ignore malformed frame
            }
          }
        }
      } catch {
        // stream aborted or closed
      } finally {
        await activeReader?.cancel().catch(() => {})
        activeReader = undefined
      }
      if (!controller.signal.aborted) {
        const delay = Math.min(
          30_000,
          (options.retryDelay ?? 1000) * 2 ** Math.min(attempts++, 5),
        )
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer)
            controller.signal.removeEventListener('abort', done)
            resolve()
          }
          const timer = setTimeout(done, delay)
          if (typeof timer === 'object') timer.unref()
          controller.signal.addEventListener('abort', done, { once: true })
        })
      }
    }
  })()

  return () => {
    controller.abort()
    void activeReader?.cancel().catch(() => {})
  }
}

const PAGE_SIZE = 500

function stripId(row: Record<string, unknown>): {
  id: string
  doc: Record<string, unknown>
} {
  const { id, ...doc } = row
  return { id: String(id ?? crypto.randomUUID()), doc }
}

/** The change set a save left open for review, if any (a draft isn't staged). */
function stagedFor(result: {
  state: { changeSet: { id: string; source: string } | null }
}): string | undefined {
  const changeSet = result.state.changeSet
  return changeSet && changeSet.source !== 'draft' ? changeSet.id : undefined
}

function detectReadOnly(collection: string): boolean {
  const g = globalThis as {
    __tanstack_cms_config__?: {
      storage?: { readOnly?: boolean }
      collections?: Record<
        string,
        { readOnly?: boolean; storage?: { readOnly?: boolean } }
      >
    }
  }
  const cfg = g.__tanstack_cms_config__
  if (!cfg) return false
  const col = cfg.collections?.[collection]
  if (col?.readOnly) return true
  if (col?.storage) return Boolean(col.storage.readOnly)
  return Boolean(cfg.storage?.readOnly)
}

/** Ref-counted SSE subscriptions, keyed by (queryClient, collectionKeyString). */
type LiveEntry = { stop: () => void; count: number }
const liveSubscriptions = new WeakMap<QueryClient, Map<string, LiveEntry>>()

function acquireLive(
  cms: CmsClient,
  queryClient: QueryClient,
  collection: string,
): () => void {
  let byCol = liveSubscriptions.get(queryClient)
  if (!byCol) {
    byCol = new Map()
    liveSubscriptions.set(queryClient, byCol)
  }
  const key = collectionKeyString(cms, collection)
  let entry = byCol.get(key)
  if (!entry) {
    entry = {
      stop: subscribeCmsCollectionEvents(cms, queryClient, collection),
      count: 0,
    }
    byCol.set(key, entry)
  }
  entry.count += 1
  const retained = entry
  let released = false
  return () => {
    if (released) return
    released = true
    retained.count -= 1
    if (retained.count === 0) {
      retained.stop()
      byCol.delete(key)
    }
  }
}

/**
 * TanStack DB collection options backed by a CMS collection over HTTP.
 * Pass the result to `createCollection()` from `@tanstack/db`.
 *
 * ### Registry typing
 * When the app registers its CMS via the `Register` module-augmentation in
 * `@tanstack/cms-core`, `collection` is narrowed to a known collection name
 * and `T` defaults to the matching document type (`RegisteredDoc<C> & { id: string }`).
 *
 * ### Live sync lifecycle
 * When `opts.live` is `true` the SSE subscription is **owned by the
 * collection's sync lifecycle**: it starts on the first sync run and tears down
 * when the collection is cleaned up. There is no `unsubscribe` property stapled
 * onto the returned options object.
 *
 * ### Overloads
 * 1. Registry-typed: `collection` is a `RegisteredCollectionName`; `T` defaults
 *    to `RegisteredDoc<C> & { id: string }`.
 * 2. Unregistered / explicit: pass any string for `collection` and an explicit
 *    `T` for the row type.
 */
// Overload 1: registered collection name → default T from registry
export function createCmsCollectionOptions<
  C extends RegisteredCollectionName,
  T extends object = RegisteredDoc<C> & { id: string },
>(
  cms: CmsClient,
  queryClient: QueryClient,
  collection: C,
  opts?: CmsCollectionDbOptions,
): ReturnType<typeof _createCmsCollectionOptions<T>>

// Overload 2: arbitrary string + explicit T (non-breaking for unregistered apps)
export function createCmsCollectionOptions<
  T extends object = Record<string, unknown>,
>(
  cms: CmsClient,
  queryClient: QueryClient,
  collection: string,
  opts?: CmsCollectionDbOptions,
): ReturnType<typeof _createCmsCollectionOptions<T>>

export function createCmsCollectionOptions<
  T extends object = Record<string, unknown>,
>(
  cms: CmsClient,
  queryClient: QueryClient,
  collection: string,
  opts: CmsCollectionDbOptions = {},
): ReturnType<typeof _createCmsCollectionOptions<T>> {
  return _createCmsCollectionOptions<T>(cms, queryClient, collection, opts)
}

function _createCmsCollectionOptions<
  T extends object = Record<string, unknown>,
>(
  cms: CmsClient,
  queryClient: QueryClient,
  collection: string,
  opts: CmsCollectionDbOptions = {},
) {
  const getKey =
    opts.getKey ?? ((row: Record<string, unknown>) => String(row.id))
  const readOnly = opts.readOnly ?? detectReadOnly(collection)
  const queryKey = collectionKey(cms, collection)
  const wantLive = opts.live && typeof window !== 'undefined'

  const options = queryCollectionOptions({
    queryKey,
    queryFn: async (): Promise<Array<T & { id: string }>> => {
      const rows: Array<T & { id: string }> = []
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const page = await cms.op('list', {
          collection,
          limit: PAGE_SIZE,
          offset,
          populate: false,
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
        const result = await cms.op('save', {
          collection,
          id,
          create: true,
          doc,
        })
        const pendingId = stagedFor(result)
        if (pendingId) opts.onStaged?.({ id, pendingId })
      }
      // A failed read-back must not turn an already persisted write into a
      // failed transaction. Query sync reports the error and can be retried.
      await queryClient.refetchQueries({ queryKey, exact: true })
    },
    onUpdate: async ({ transaction }) => {
      for (const m of transaction.mutations) {
        const { doc } = stripId(m.modified as Record<string, unknown>)
        const original = m.original as Record<string, unknown>
        const result = await cms.op('save', {
          collection,
          id: String(m.key),
          doc,
          publish: true,
          expectedRevision:
            typeof original._revision === 'number'
              ? original._revision
              : undefined,
        })
        const pendingId = stagedFor(result)
        if (pendingId) opts.onStaged?.({ id: String(m.key), pendingId })
      }
      // A failed read-back must not turn an already persisted write into a
      // failed transaction. Query sync reports the error and can be retried.
      await queryClient.refetchQueries({ queryKey, exact: true })
    },
    onDelete: async ({ transaction }) => {
      for (const m of transaction.mutations) {
        await cms.op('deleteDoc', { collection, id: String(m.key) })
      }
      // A failed read-back must not turn an already persisted write into a
      // failed transaction. Query sync reports the error and can be retried.
      await queryClient.refetchQueries({ queryKey, exact: true })
    },
  })

  if (readOnly) {
    delete options.onInsert
    delete options.onUpdate
    delete options.onDelete
  }

  // Attach the live SSE subscription to the collection's sync lifecycle so
  // it starts on first sync/subscriber and tears down on collection cleanup.
  // This replaces the previous "eager start + stapled unsubscribe" approach
  // which leaked a reconnecting loop whenever createCollection() was not
  // paired with a manual unsubscribe() call.
  if (wantLive) {
    const originalSync = options.sync
    options.sync = {
      ...originalSync,
      sync: (params) => {
        // Start the ref-counted SSE subscription when sync begins.
        const releaseLive = acquireLive(cms, queryClient, collection)
        const originalResult = originalSync.sync(params)

        // Merge cleanup: stop SSE when the collection is cleaned up.
        if (typeof originalResult === 'function') {
          return () => {
            releaseLive()
            void (originalResult as () => void | Promise<void>)()
          }
        } else if (
          originalResult &&
          typeof originalResult === 'object' &&
          'cleanup' in originalResult
        ) {
          const { cleanup: origCleanup, ...rest } = originalResult as {
            cleanup?: () => void | Promise<void>
          } & Record<string, unknown>
          return {
            ...rest,
            cleanup: () => {
              releaseLive()
              return origCleanup?.()
            },
          }
        } else {
          // originalResult is void or undefined — still need cleanup
          return {
            cleanup: () => {
              releaseLive()
            },
          }
        }
      },
    }
  }

  return options
}
