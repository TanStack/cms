/**
 * The bound handle: the read and write verbs with an access context bound
 * once, scoped to one CMS instance. This is the idiom for reading and
 * writing content on the server; the store's `…As(ctx, …)` verbs are the
 * argument form underneath.
 *
 * ```ts
 * const db = cmsAs(cms, accessContext({ session: await resolveSession(request) }))
 * const post = await db.get({ collection: 'post', locator: 'hello' })
 * const { items } = await db.list({ collection: 'post', limit: 10 })
 * const { doc, state, availableActions } = await db.save({
 *   collection: 'post',
 *   id: 'hello',
 *   doc: { title: 'Hello again' },
 * })
 * ```
 *
 * `get`, `list`, `save` and `act` are the canonical verbs, and `search` is
 * the full-text read. `queryDocuments` and `readDocument` are deprecated and
 * removed in the next alpha; the other reads are the admin editor's.
 *
 * It is a function rather than a `cms.as(ctx)` method because `Cms` lives in
 * the client-safe config module, which must not reach the server read verbs.
 *
 * Server-only.
 */
import { runInConfigScope } from './auth'
import { groupDocumentsAs, queryDocumentsAs, searchAs } from './store/query'
import {
  findReferencesAs,
  listDocumentsAs,
  listTranslationsAs,
  populateRelationsAs,
  queryDocumentSummariesAs,
  readDocumentAs,
  readDocumentWithPendingAs,
  readSingletonAs,
} from './store/read'
import { listRevisionsAs } from './store/revisions'
import { getAs, listAs } from './store/verbs'
import { actAs, saveAs } from './store/write-verbs'
import type { Cms, RegisteredDoc, ResolvedCmsConfig } from '../config'
import type {
  ActOptions,
  ActResult,
  GetOptions,
  ListOptions,
  ListResult,
  ReadResult,
  SaveOptions,
  WriteResult,
} from '../ops'
import type { AccessContext } from './access-context'

type Bound<F> = F extends (ctx: AccessContext, ...args: infer A) => infer R
  ? (...args: A) => R
  : never

/** The read verbs bound to one context (see `cmsAs`). */
export interface CmsReads {
  readonly context: AccessContext
  /** One document by `id` or `locator`, or `null` (see `getAs`). */
  get: <C extends string>(
    options: GetOptions<C>,
  ) => Promise<ReadResult<RegisteredDoc<C>, C> | null>
  /** One page of documents (see `listAs`). */
  list: <C extends string = string>(
    options?: ListOptions<C>,
  ) => Promise<ListResult<RegisteredDoc<C>, C>>
  /** Full-text and multi-collection reads (see `searchAs`). */
  search: Bound<typeof searchAs>
  /** @deprecated Removed in the next alpha. Use `list` (or `search`). */
  queryDocuments: Bound<typeof queryDocumentsAs>
  groupDocuments: Bound<typeof groupDocumentsAs>
  queryDocumentSummaries: Bound<typeof queryDocumentSummariesAs>
  listDocuments: Bound<typeof listDocumentsAs>
  /** @deprecated Removed in the next alpha. Use `get({ collection, id, staged: false, populate: false })`. */
  readDocument: Bound<typeof readDocumentAs>
  readDocumentWithPending: Bound<typeof readDocumentWithPendingAs>
  readSingleton: Bound<typeof readSingletonAs>
  populateRelations: Bound<typeof populateRelationsAs>
  findReferences: Bound<typeof findReferencesAs>
  listTranslations: Bound<typeof listTranslationsAs>
  listRevisions: Bound<typeof listRevisionsAs>
}

/** The write verbs bound to one context (see `cmsAs`). */
export interface CmsWrites {
  /** Create or change a document as a strategy action (see `saveAs`). */
  save: <C extends string>(
    options: SaveOptions<C>,
  ) => Promise<WriteResult<RegisteredDoc<C>>>
  /** Run an action the document's strategy offers (see `actAs`). */
  act: <C extends string>(
    options: ActOptions<C>,
  ) => Promise<ActResult<RegisteredDoc<C>>>
}

/** What `cmsAs` returns: the read and write verbs bound to one context. */
export type CmsAs = CmsReads & CmsWrites

function isCmsInstance(cms: Cms | ResolvedCmsConfig): cms is Cms {
  return (
    typeof (cms as Partial<Cms>).run === 'function' &&
    typeof (cms as Partial<Cms>).register === 'function' &&
    'config' in cms
  )
}

/**
 * Bind `ctx` to `cms`'s read and write verbs. `cms` is a `createCms` instance or the
 * config `defineCms` returned. Every call runs with that config in scope and
 * reads with `ctx`'s visibility and redaction: a `live` context sees
 * published documents only, fields `ctx` can't read are removed, and a
 * document it can't see reads as missing.
 */
export function cmsAs(cms: Cms | ResolvedCmsConfig, ctx: AccessContext): CmsAs {
  const config = isCmsInstance(cms) ? cms.config : cms
  const bind =
    <A extends Array<unknown>, R>(
      verb: (ctx: AccessContext, ...args: A) => R,
    ): ((...args: A) => R) =>
    (...args) =>
      runInConfigScope(config, () => verb(ctx, ...args))
  return Object.freeze({
    context: ctx,
    get: bind(getAs) as CmsReads['get'],
    list: bind(listAs) as CmsReads['list'],
    save: bind(saveAs) as CmsWrites['save'],
    act: bind(actAs) as CmsWrites['act'],
    search: bind(searchAs),
    queryDocuments: bind(queryDocumentsAs),
    groupDocuments: bind(groupDocumentsAs),
    queryDocumentSummaries: bind(queryDocumentSummariesAs),
    listDocuments: bind(listDocumentsAs),
    readDocument: bind(readDocumentAs),
    readDocumentWithPending: bind(readDocumentWithPendingAs),
    readSingleton: bind(readSingletonAs),
    populateRelations: bind(populateRelationsAs),
    findReferences: bind(findReferencesAs),
    listTranslations: bind(listTranslationsAs),
    listRevisions: bind(listRevisionsAs),
  })
}
