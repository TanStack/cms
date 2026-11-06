/**
 * The bound read handle: the read verbs with an access context bound once,
 * scoped to one CMS instance. This is the idiom for reading content on the
 * server; the store's `…As(ctx, …)` verbs are the argument form underneath.
 *
 * ```ts
 * const db = cmsAs(cms, accessContext({ session: await resolveSession(request) }))
 * await db.queryDocuments({ collection: 'post' })
 * ```
 *
 * It is a function rather than a `cms.as(ctx)` method because `Cms` lives in
 * the client-safe config module, which must not reach the server read verbs.
 *
 * Server-only.
 */
import { runInConfigScope } from './auth'
import { groupDocumentsAs, queryDocumentsAs } from './store/query'
import {
  findDocumentBySlugAs,
  findReferencesAs,
  listDocumentsAs,
  listTranslationsAs,
  populateRelationsAs,
  queryDocumentSummariesAs,
  readDocumentAs,
  readDocumentBySlugAs,
  readDocumentWithPendingAs,
  readSingletonAs,
} from './store/read'
import { listRevisionsAs } from './store/revisions'
import type { Cms, ResolvedCmsConfig } from '../config'
import type { AccessContext } from './access-context'

type Bound<F> = F extends (ctx: AccessContext, ...args: infer A) => infer R
  ? (...args: A) => R
  : never

/** The read verbs bound to one context (see `cmsAs`). */
export interface CmsReads {
  readonly context: AccessContext
  queryDocuments: Bound<typeof queryDocumentsAs>
  groupDocuments: Bound<typeof groupDocumentsAs>
  queryDocumentSummaries: Bound<typeof queryDocumentSummariesAs>
  listDocuments: Bound<typeof listDocumentsAs>
  readDocument: Bound<typeof readDocumentAs>
  readDocumentWithPending: Bound<typeof readDocumentWithPendingAs>
  readSingleton: Bound<typeof readSingletonAs>
  readDocumentBySlug: Bound<typeof readDocumentBySlugAs>
  findDocumentBySlug: Bound<typeof findDocumentBySlugAs>
  populateRelations: Bound<typeof populateRelationsAs>
  findReferences: Bound<typeof findReferencesAs>
  listTranslations: Bound<typeof listTranslationsAs>
  listRevisions: Bound<typeof listRevisionsAs>
}

function isCmsInstance(cms: Cms | ResolvedCmsConfig): cms is Cms {
  return (
    typeof (cms as Partial<Cms>).run === 'function' &&
    typeof (cms as Partial<Cms>).register === 'function' &&
    'config' in cms
  )
}

/**
 * Bind `ctx` to `cms`'s read verbs. `cms` is a `createCms` instance or the
 * config `defineCms` returned. Every call runs with that config in scope and
 * reads with `ctx`'s visibility and redaction: a `live` context sees
 * published documents only, fields `ctx` can't read are removed, and a
 * document it can't see reads as missing.
 */
export function cmsAs(
  cms: Cms | ResolvedCmsConfig,
  ctx: AccessContext,
): CmsReads {
  const config = isCmsInstance(cms) ? cms.config : cms
  const bind =
    <A extends Array<unknown>, R>(
      verb: (ctx: AccessContext, ...args: A) => R,
    ): ((...args: A) => R) =>
    (...args) =>
      runInConfigScope(config, () => verb(ctx, ...args))
  return Object.freeze({
    context: ctx,
    queryDocuments: bind(queryDocumentsAs),
    groupDocuments: bind(groupDocumentsAs),
    queryDocumentSummaries: bind(queryDocumentSummariesAs),
    listDocuments: bind(listDocumentsAs),
    readDocument: bind(readDocumentAs),
    readDocumentWithPending: bind(readDocumentWithPendingAs),
    readSingleton: bind(readSingletonAs),
    readDocumentBySlug: bind(readDocumentBySlugAs),
    findDocumentBySlug: bind(findDocumentBySlugAs),
    populateRelations: bind(populateRelationsAs),
    findReferences: bind(findReferencesAs),
    listTranslations: bind(listTranslationsAs),
    listRevisions: bind(listRevisionsAs),
  })
}
