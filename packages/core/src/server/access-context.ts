/**
 * Access contexts for engine reads: who is reading, with which permissions,
 * and in which read mode. Every store read derives its visibility (the
 * storage `publishedOnly` filter, collection and document read rules) and its
 * field redaction from a context, here and nowhere else.
 *
 * Builders never read the request; the host builds the context. The legacy
 * read signatures (`session` / `publishedOnly` / `publicRead`) are mapped onto
 * a context by `legacyReadContext`, so they behave exactly as before.
 *
 * @internal Not exported from any package entry yet: the public shape (and
 * the actor inside it) is fixed once authentication and actors are reviewed.
 *
 * Server-only.
 */
import { getCmsConfig } from '../config'
import { CmsError } from '../errors'
import { PERMISSIONS, canAccessCollection } from '../lib/access'
import { UNAUTHENTICATED_SESSION } from '../lib/auth'
import { collectionHasReadRules, redactDoc } from './access'
import { verifyPreviewToken } from './preview-tokens'
import type { Permission } from '../lib/access'
import type { CmsSession } from '../lib/auth'
import type { Doc } from '../schema'
import type {
  StorageOps,
  StorageQuery,
  StorageQueryResult,
} from '../storage/types'
import type { PreviewTokenRecord } from './preview-tokens'

/**
 * - `live`: only published documents (`published` is true).
 * - `preview`: drafts too, with staged changes overlaid where a read supports it.
 * - `edit`: the working copy, as the editor and agents see it.
 *
 * @internal
 */
export type ReadMode = 'live' | 'preview' | 'edit'

/**
 * Who is reading.
 *
 * @internal Provisional: derived from today's `CmsSession` (role plus the
 * optional `session.agent`) until the actor model is decided.
 */
export type AccessActor =
  | { kind: 'public' }
  | {
      kind: 'user'
      id: string | null
      role: string | null
      agent?: string
    }
  | { kind: 'system'; reason: string }
  | { kind: 'preview'; tokenId: string }

/** @internal */
export interface AccessContext {
  readonly actor: AccessActor
  readonly permissions: ReadonlyArray<Permission>
  readonly mode: ReadMode
  /**
   * The session collection and field rules are checked against. Absent for
   * system and preview contexts, which bypass the rules.
   */
  readonly session?: CmsSession
  /** Published documents are readable whatever the collection's read rule. */
  readonly publicRead: boolean
  /** A preview context sees this one document and nothing else. */
  readonly scope?: { readonly collection: string; readonly docId: string }
}

const READ_MODES: ReadonlyArray<ReadMode> = ['live', 'preview', 'edit']

function frozen(ctx: AccessContext): AccessContext {
  return Object.freeze(ctx)
}

function assertMode(mode: ReadMode): ReadMode {
  if (!READ_MODES.includes(mode)) {
    throw new CmsError(`Unknown read mode: ${String(mode)}`, 'BAD_REQUEST')
  }
  return mode
}

/**
 * An anonymous visitor: published documents only, with the field rules an
 * unauthenticated session gets.
 *
 * @internal
 */
export function publicContext(): AccessContext {
  return frozen({
    actor: { kind: 'public' },
    permissions: [],
    mode: 'live',
    session: UNAUTHENTICATED_SESSION,
    publicRead: true,
  })
}

/**
 * Read as `session`. `mode` defaults to `live`, so drafts are an explicit
 * opt-in. `publicRead` also lets the session see published documents of
 * collections its read rule would hide.
 *
 * @internal
 */
export function accessContext(args: {
  session: CmsSession
  mode?: ReadMode
  publicRead?: boolean
}): AccessContext {
  const { session } = args
  return frozen({
    actor: session.isAuthenticated
      ? {
          kind: 'user',
          id: session.user?.id ?? null,
          role: session.role,
          ...(session.agent ? { agent: session.agent } : {}),
        }
      : { kind: 'public' },
    permissions: [...session.permissions],
    mode: assertMode(args.mode ?? 'live'),
    session,
    publicRead: args.publicRead ?? false,
  })
}

/**
 * A trusted read that bypasses every access rule: seeds, migrations, the
 * scheduler, scripts. `reason` is required so each use is greppable and
 * reviewable. `mode` defaults to `edit`.
 *
 * @internal
 */
export function systemContext(
  reason: string,
  options?: { mode?: ReadMode },
): AccessContext {
  if (typeof reason !== 'string' || !reason.trim()) {
    throw new CmsError(
      'systemContext(reason) needs a non-empty reason.',
      'VALIDATION_FAILED',
    )
  }
  return frozen({
    actor: { kind: 'system', reason: reason.trim() },
    permissions: [...PERMISSIONS],
    mode: assertMode(options?.mode ?? 'edit'),
    publicRead: false,
  })
}

/**
 * The holder of a verified preview token: the token's one document, drafts
 * and staged changes included, returned as stored.
 *
 * @internal
 */
export function previewContext(record: PreviewTokenRecord): AccessContext {
  return frozen({
    actor: { kind: 'preview', tokenId: record.id },
    permissions: [],
    mode: 'preview',
    publicRead: false,
    scope: Object.freeze({
      collection: record.collection,
      docId: record.docId,
    }),
  })
}

/**
 * Verify `token` for `collection`/`docId` and build its preview context, or
 * `null` when the token is unknown, expired, revoked, or bound elsewhere.
 *
 * @internal
 */
export async function previewTokenContext(
  token: string | null | undefined,
  collection: string,
  docId: string,
): Promise<AccessContext | null> {
  const verified = await verifyPreviewToken(token, collection, docId)
  return verified.ok ? previewContext(verified.record) : null
}

/**
 * The context today's read signatures describe. With no session the store
 * skips access entirely, which is a system read.
 *
 * @internal
 */
export function legacyReadContext(args: {
  session?: CmsSession
  publishedOnly?: boolean
  publicRead?: boolean
}): AccessContext {
  const mode: ReadMode = args.publishedOnly ? 'live' : 'edit'
  if (!args.session) {
    return systemContext('legacy read without a session', { mode })
  }
  return accessContext({
    session: args.session,
    mode,
    publicRead: args.publicRead,
  })
}

/** `ctx` with its access bypassed but the same read mode. @internal */
export function bypassingContext(
  ctx: AccessContext,
  reason: string,
): AccessContext {
  return systemContext(reason, { mode: ctx.mode })
}

/** `ctx` without `publicRead`. @internal */
export function withoutPublicRead(ctx: AccessContext): AccessContext {
  return ctx.publicRead ? Object.freeze({ ...ctx, publicRead: false }) : ctx
}

// ---- Derivation ---------------------------------------------------------

/** Whether `ctx` skips collection rules, field rules and redaction. @internal */
export function bypassesRules(ctx: AccessContext): boolean {
  return ctx.session === undefined
}

/** Whether `ctx` only sees published documents. @internal */
export function isLiveRead(ctx: AccessContext): boolean {
  return ctx.mode === 'live'
}

/** The storage filter `ctx` implies. @internal */
export function storageVisibility(ctx: AccessContext): {
  publishedOnly?: true
} {
  return isLiveRead(ctx) ? { publishedOnly: true } : {}
}

function collectionOf(name: string) {
  return getCmsConfig().collections[name] ?? { name }
}

/**
 * Whether `ctx` may read some documents of `collectionName` (before any
 * per-document rule).
 *
 * @internal
 */
export function canReadCollection(
  ctx: AccessContext,
  collectionName: string,
): boolean {
  if (ctx.scope) return ctx.scope.collection === collectionName
  if (!ctx.session) return true
  return (
    ctx.publicRead ||
    canAccessCollection(ctx.session, collectionOf(collectionName), 'read')
  )
}

/**
 * Whether `ctx` may read one stored document. `doc` is what the collection's
 * read rule sees; `published` is the stored publish state.
 *
 * @internal
 */
export function canReadDocument(
  ctx: AccessContext,
  collectionName: string,
  row: { id: string; published: boolean; doc: Doc | null | undefined },
): boolean {
  if (ctx.scope) {
    return ctx.scope.collection === collectionName && ctx.scope.docId === row.id
  }
  if (!ctx.session) return true
  if (ctx.publicRead && row.published) return true
  return canAccessCollection(
    ctx.session,
    collectionOf(collectionName),
    'read',
    row.doc ?? null,
  )
}

/** Remove the fields `ctx` may not read. @internal */
export function redactFor<T extends Doc | null | undefined>(
  ctx: AccessContext,
  collectionName: string,
  doc: T,
): T {
  return ctx.session ? redactDoc(collectionName, doc, ctx.session) : doc
}

/**
 * Query storage for the documents `ctx` may read. Rules storage can't
 * evaluate (predicate read rules, `publicRead` over a hidden collection,
 * substring search over redacted fields, a preview scope) are checked row by
 * row; the returned rows are not redacted.
 *
 * @internal
 */
export async function queryReadableDocuments(
  storage: StorageOps,
  query: StorageQuery,
  ctx: AccessContext,
): Promise<StorageQueryResult> {
  const visible = { ...query, ...storageVisibility(ctx) }
  if (bypassesRules(ctx) && !ctx.scope) return storage.queryDocuments(visible)
  const config = getCmsConfig()
  const names = query.collections.filter((name) => canReadCollection(ctx, name))
  if (!names.length) return { items: [], total: 0 }
  const session = ctx.session
  const filtered =
    Boolean(ctx.scope) ||
    names.some(
      (name) =>
        typeof config.collections[name]?.access?.read === 'function' ||
        (ctx.publicRead &&
          session !== undefined &&
          !canAccessCollection(session, config.collections[name], 'read')) ||
        (Boolean(query.search) && collectionHasReadRules(name)),
    )
  if (!filtered)
    return storage.queryDocuments({ ...visible, collections: names })
  const items: StorageQueryResult['items'] = []
  let total = 0
  const offset = query.offset ?? 0
  const needle = query.search?.trim().toLowerCase()
  for (let scanned = 0; ; scanned += 500) {
    const page = await storage.queryDocuments({
      ...visible,
      collections: names,
      offset: scanned,
      limit: 500,
    })
    for (const row of page.items) {
      if (!canReadDocument(ctx, row.collection, row)) continue
      const doc = redactFor(ctx, row.collection, row.doc)
      const title =
        doc[config.collections[row.collection]?.titleField ?? 'title']
      if (
        needle &&
        !`${typeof title === 'string' ? title : ''}\n${JSON.stringify(doc)}`
          .toLowerCase()
          .includes(needle)
      )
        continue
      if (
        total >= offset &&
        (query.limit === undefined || items.length < query.limit)
      )
        items.push(row)
      total++
    }
    if (page.items.length < 500) break
  }
  return { items, total }
}
