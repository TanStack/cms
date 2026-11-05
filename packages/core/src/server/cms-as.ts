/**
 * The bound read handle: today's read verbs with an access context bound
 * once, scoped to one CMS instance.
 *
 * ```ts
 * const db = cmsAs(cms, accessContext({ session }))
 * await db.queryDocuments({ collection: 'post' })
 * ```
 *
 * @internal The `cms.as(ctx)` method form waits for the public shape of the
 * access context; until then this is the argument form underneath it.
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
import type { Cms } from '../config'
import type { AccessContext } from './access-context'

type Bound<F> = F extends (ctx: AccessContext, ...args: infer A) => infer R
  ? (...args: A) => R
  : never

/** @internal */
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
}

/**
 * Bind `ctx` to `cms`'s read verbs. Every call runs with `cms`'s config in
 * scope and reads with `ctx`'s visibility and redaction.
 *
 * @internal
 */
export function cmsAs(cms: Cms, ctx: AccessContext): CmsReads {
  const bind =
    <A extends Array<unknown>, R>(
      verb: (ctx: AccessContext, ...args: A) => R,
    ): ((...args: A) => R) =>
    (...args) =>
      runInConfigScope(cms.config, () => verb(ctx, ...args))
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
  })
}
