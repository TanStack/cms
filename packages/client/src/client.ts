/**
 * `@tanstack/cms-client` — framework-agnostic typed client for the CMS API.
 *
 * Zero runtime dependencies: just `fetch`. This is the shared foundation
 * every UI framework builds on (`@tanstack/cms-ui-react` uses server
 * functions in-process, but other frameworks, mobile apps, and scripts use
 * this over HTTP).
 *
 * ```ts
 * import { createCmsClient } from '@tanstack/cms-client'
 *
 * const cms = createCmsClient({ baseUrl: 'https://cms.example.com', mode: 'live' })
 * const { items } = await cms.list({ collection: 'post', limit: 10 })
 * const post = await cms.get({ collection: 'post', locator: 'hello' })
 * const { doc, state } = await cms.save({ collection: 'post', id: 'hello', doc: { title: 'Hi' } })
 * ```
 *
 * `get` and `list` are the canonical reads, `save` and `act` the canonical
 * writes (the operations of the same names). `collection(name)` keeps the
 * older helpers: `published` (the `listPublishedDocuments` operation), the
 * admin editor's `list`/`get`, and `save`/`create`/`delete`.
 *
 * Document types come from the `Register` augmentation of
 * `@tanstack/cms-core` (`interface Register { cms: typeof cms }`).
 */
import type { CmsOpName, OpInput, OpOutput } from '@tanstack/cms-api'
import type {
  ActOptions,
  ActResult,
  CmsErrorCode,
  GetOptions,
  ListOptions,
  ListResult,
  ReadResult,
  RegisteredCollectionName,
  RelatedAt,
  Relations,
  RelationPath,
  RegisteredDoc,
  RegisteredOpInput,
  RegisteredOpName,
  RegisteredOpOutput,
  SaveOptions,
  WriteResult,
} from '@tanstack/cms-core'
import type { ReadMode } from '@tanstack/cms-core/server'

/** Path of the versioned HTTP API this client speaks. */
export const CMS_API_PATH = '/api/cms/v1'

/** The header the client asks for its read mode with. */
export const CMS_READ_MODE_HEADER = 'x-cms-read-mode'

export interface CmsClientOptions {
  /** Origin (plus any mount prefix) of the API handler, e.g. `https://cms.example.com`. */
  baseUrl: string
  cacheScope?: string
  /** fetch implementation (defaults to global fetch). */
  fetch?: typeof fetch
  /**
   * Return an `Authorization` header value for the request (e.g.
   * `Bearer tscms_…` for an API key), or undefined for anonymous calls. Called
   * per request so tokens can rotate.
   */
  getAuthHeader?: () => string | undefined | Promise<string | undefined>
  /**
   * The read mode every call asks for (sent as `x-cms-read-mode`): `live`
   * reads published documents only, `edit` the working copy (drafts the
   * caller may read). The server narrows it to what the caller may see.
   * Default: the server's (`edit`, so CMS readers see drafts).
   */
  mode?: ReadMode
}

export interface CmsApiResponse<T> {
  result: T
}

/** A failed API call: the server's error `code`, `message`, and `details`. */
export class CmsApiError extends Error {
  readonly status: number
  readonly code: CmsErrorCode
  readonly details?: unknown
  constructor(
    message: string,
    status: number,
    code: CmsErrorCode = 'INTERNAL',
    details?: unknown,
  ) {
    super(message)
    this.name = 'CmsApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

type Without<T, K extends PropertyKey> = Omit<T, K & keyof T>

/** Typed helpers for one collection (document types from `Register`). */
export interface CmsCollectionClient<TDoc> {
  /** Published documents (drafts too for CMS readers). */
  published: (
    options?: Without<OpInput<'listPublishedDocuments'>, 'collection'>,
  ) => Promise<{
    items: Array<{ id: string; doc: TDoc }>
    total: number
    nextCursor?: string
  }>
  /**
   * Admin listing with search, status, and locale filters. For reading
   * content, use the client's `list`.
   */
  list: (
    options?: Without<OpInput<'listDocumentSummaries'>, 'collection'>,
  ) => Promise<OpOutput<'listDocumentSummaries'>>
  /**
   * One document for editing, with any pending draft overlaid. For reading
   * content, use the client's `get`.
   */
  get: (id: string) => Promise<TDoc | null>
  /**
   * Save a document. For a published one, changes are a draft until
   * `publish: true`; without publish rights they go to the review queue.
   */
  save: (
    id: string,
    doc: Partial<TDoc>,
    options?: {
      expectedRevision?: number
      expectedPendingVersion?: number
      publish?: boolean
    },
  ) => Promise<OpOutput<'saveDoc'>>
  create: (id: string, doc?: Partial<TDoc>) => Promise<OpOutput<'createDoc'>>
  delete: (
    id: string,
    options?: { force?: boolean },
  ) => Promise<OpOutput<'deleteDoc'>>
  discardDraft: (id: string) => Promise<OpOutput<'discardDraft'>>
}

export interface CmsClient {
  readonly cacheScope?: string
  /** The read mode the client asks for, when set. */
  readonly mode?: ReadMode
  /**
   * One document by `id` or `locator` (its normalized slug, which may be
   * nested like `guides/intro`; `''` is the collection root), or `null` when it is
   * missing or the caller can't see it. Typed from `Register`. Related
   * documents come back under `relations` unless `populate` is `false`;
   * read them with `related(result, path)`.
   */
  get: <C extends RegisteredCollectionName>(
    options: GetOptions<C>,
  ) => Promise<ReadResult<RegisteredDoc<C>, C> | null>
  /**
   * One page of documents, with filters, sort, and cursor paging, each
   * populated like `get`.
   */
  list: <C extends RegisteredCollectionName>(
    options?: ListOptions<C>,
  ) => Promise<ListResult<RegisteredDoc<C>, C>>
  /**
   * Create or change a document: `doc` holds the fields to change. Returns
   * the working copy, the state (its `revision` and `changeSet.version` are
   * the next save's `expectedRevision` / `expectedPendingVersion`), and the
   * actions the caller can take next.
   */
  save: <C extends RegisteredCollectionName>(
    options: SaveOptions<C>,
  ) => Promise<WriteResult<RegisteredDoc<C>>>
  /** Run an action from a document's `availableActions` (approve, reject, discard, …). */
  act: <C extends RegisteredCollectionName>(
    options: ActOptions<C>,
  ) => Promise<ActResult<RegisteredDoc<C>>>
  /**
   * Call a CMS operation by name. POSTs a JSON body to
   * `/api/cms/v1/ops/:name`. Fully typed per operation.
   */
  op: <N extends CmsOpName>(name: N, input: OpInput<N>) => Promise<OpOutput<N>>
  /**
   * Call any operation by name, including agent tools and the app's own ops
   * (`defineCms({ ops })`). When `name` is a registered app op (via the
   * `Register` augmentation), its input and result are typed from the op
   * definition's `input` schema and `run` return. Any other name falls through
   * to the untyped `call<T>(name, input?)` overload, so agent tools, built-ins
   * (prefer `op`), and dynamic names still compile.
   */
  call: {
    <N extends RegisteredOpName>(
      name: N,
      input: RegisteredOpInput<N>,
    ): Promise<RegisteredOpOutput<N>>
    <T = unknown, N extends string = string>(
      // A registered op name resolves to `never` here so it can't slip through
      // to the untyped overload with the wrong input — it must use the typed
      // overload above. Any other name keeps the untyped escape hatch.
      name: N extends RegisteredOpName ? never : N,
      input?: unknown,
    ): Promise<T>
  }
  collection: <C extends RegisteredCollectionName>(
    name: C,
  ) => CmsCollectionClient<RegisteredDoc<C>>
  /** Raw fetch against the API base (for media URLs etc.). */
  fetch: (path: string, init?: RequestInit) => Promise<Response>
}

/**
 * The related document(s) at `path` of a populated `get`/`list` result,
 * typed from `Register` (see `related` in `@tanstack/cms-core`).
 */
export function related<C extends string, P extends RelationPath<C>>(
  result: { collection: C; relations?: Relations },
  path: P,
): RelatedAt<C, P> {
  return (result.relations?.[path] ?? null) as RelatedAt<C, P>
}

export function createCmsClient(options: CmsClientOptions): CmsClient {
  const baseUrl = options.baseUrl.replace(/\/$/, '')
  const doFetch = options.fetch ?? fetch

  async function authedFetch(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    const auth = await options.getAuthHeader?.()
    if (auth) headers.set('Authorization', auth)
    if (options.mode && !headers.has(CMS_READ_MODE_HEADER)) {
      headers.set(CMS_READ_MODE_HEADER, options.mode)
    }
    return doFetch(`${baseUrl}${path}`, { ...init, headers })
  }

  function op<N extends CmsOpName>(
    name: N,
    input: OpInput<N>,
  ): Promise<OpOutput<N>> {
    return call<OpOutput<N>>(name, input)
  }

  async function call<T>(name: string, input?: unknown): Promise<T> {
    const res = await authedFetch(`${CMS_API_PATH}/ops/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input ?? {}),
    })
    const body = (await res.json().catch(() => ({}))) as {
      result?: unknown
      error?: { code?: CmsErrorCode; message?: string; details?: unknown }
    }
    if (!res.ok) {
      throw new CmsApiError(
        body.error?.message ?? `Request failed (${res.status})`,
        res.status,
        body.error?.code,
        body.error?.details,
      )
    }
    return body.result as T
  }

  function collection<C extends RegisteredCollectionName>(
    name: C,
  ): CmsCollectionClient<RegisteredDoc<C>> {
    type TDoc = RegisteredDoc<C>
    return {
      published: async (opts) =>
        (await op('listPublishedDocuments', {
          ...opts,
          collection: name,
        })) as {
          items: Array<{ id: string; doc: TDoc }>
          total: number
          nextCursor?: string
        },
      list: (opts) =>
        op('listDocumentSummaries', { ...opts, collection: name }),
      get: async (id) =>
        ((await op('getDocument', { collection: name, id })).doc ??
          null) as TDoc | null,
      save: (id, doc, opts) =>
        op('saveDoc', {
          collection: name,
          id,
          doc: doc as Record<string, unknown>,
          ...opts,
        }),
      create: (id, doc) =>
        op('createDoc', {
          collection: name,
          id,
          doc: doc as Record<string, unknown> | undefined,
        }),
      delete: (id, opts) => op('deleteDoc', { collection: name, id, ...opts }),
      discardDraft: (id) => op('discardDraft', { collection: name, id }),
    }
  }

  return {
    fetch: authedFetch,
    op,
    call,
    get: (opts) => call('get', opts),
    list: (opts) => call('list', opts ?? {}),
    save: (opts) => call('save', opts),
    act: (opts) => call('act', opts),
    collection,
    cacheScope: options.cacheScope,
    ...(options.mode && { mode: options.mode }),
  }
}
