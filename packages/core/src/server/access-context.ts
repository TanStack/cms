/**
 * Access contexts for engine reads: who is reading, with which permissions,
 * and in which read mode. Every store read derives its visibility (the
 * storage `publishedOnly` filter, collection and document read rules) and its
 * field redaction from a context, here and nowhere else.
 *
 * Builders never read the request; the host builds the context, usually from
 * `resolveSession(request)`. The legacy read signatures (`session` /
 * `publishedOnly` / `publicRead`) are mapped onto a context by
 * `legacyReadContext`, so they behave exactly as before.
 *
 * Server-only.
 */
import { getCmsConfig } from '../config'
import { CmsError } from '../errors'
import { PERMISSIONS, canAccessCollection } from '../lib/access'
import { UNAUTHENTICATED_SESSION } from '../lib/auth'
import { collectionHasReadRules, redactDoc } from './access'
import { verifyPreviewToken } from './preview-tokens'
import type {
  AccessActor,
  AccessContext,
  ReadMode,
  TrustedActorKind,
} from '../lib/access-context'
import type { CmsSession } from '../lib/auth'
import type { Doc } from '../schema'
import type {
  StorageOps,
  StorageQuery,
  StorageQueryResult,
} from '../storage/types'
import type { PreviewTokenRecord } from './preview-tokens'

export type {
  AccessActor,
  AccessContext,
  ReadMode,
  TrustedActorKind,
} from '../lib/access-context'

const READ_MODES: ReadonlyArray<ReadMode> = ['live', 'preview', 'edit']
const TRUSTED_KINDS: ReadonlyArray<TrustedActorKind> = [
  'system',
  'scheduler',
  'import',
]

const built = new WeakSet<AccessContext>()

function frozen(ctx: AccessContext): AccessContext {
  const out = Object.freeze(ctx)
  built.add(out)
  return out
}

/**
 * Whether `value` is a context one of the builders made. Use it where a
 * context arrives untyped (a tool call's runtime context, say); a
 * hand-written object never passes.
 */
export function isAccessContext(value: unknown): value is AccessContext {
  return (
    typeof value === 'object' &&
    value !== null &&
    built.has(value as AccessContext)
  )
}

function assertMode(mode: ReadMode): ReadMode {
  if (!READ_MODES.includes(mode)) {
    throw new CmsError(`Unknown read mode: ${String(mode)}`, 'BAD_REQUEST')
  }
  return mode
}

/** Parse an untrusted read mode (a header, a query param), or `undefined`. */
export function parseReadMode(
  value: string | null | undefined,
): ReadMode | undefined {
  if (value === null || value === undefined || value === '') return undefined
  return assertMode(value as ReadMode)
}

/**
 * An anonymous visitor: published documents only, with the field rules an
 * unauthenticated session gets.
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

function sessionActor(
  session: CmsSession,
  agent: string | undefined,
): AccessActor {
  if (!session.isAuthenticated) return { kind: 'public' }
  const id = session.user?.id ?? null
  const role = session.role
  const name = agent ?? session.agent
  return name
    ? { kind: 'agent', agent: name, id, role }
    : { kind: 'user', id, role }
}

/**
 * Read as `session`, typically `await resolveSession(request)`. `mode`
 * defaults to `live`, so drafts are an explicit opt-in. `agent` names the
 * agent acting with this session (it defaults to `session.agent`), which
 * makes the actor an `agent`. `publicRead` also lets the session see
 * published documents of collections its read rule would hide, as the public
 * site does.
 */
export function accessContext(args: {
  session: CmsSession
  mode?: ReadMode
  agent?: string
  publicRead?: boolean
}): AccessContext {
  const { session } = args
  return frozen({
    actor: sessionActor(session, args.agent),
    permissions: [...session.permissions],
    mode: assertMode(args.mode ?? 'live'),
    session,
    publicRead: args.publicRead ?? false,
  })
}

/**
 * A trusted read that bypasses every access rule: seeds, migrations, the
 * scheduler, imports, scripts, event handlers. `reason` is required so each
 * use is greppable and reviewable. `mode` defaults to `edit`; `actor` names
 * the trusted actor (`system` by default, or `scheduler` / `import`).
 */
export function systemContext(
  reason: string,
  options?: { mode?: ReadMode; actor?: TrustedActorKind },
): AccessContext {
  if (typeof reason !== 'string' || !reason.trim()) {
    throw new CmsError(
      'systemContext(reason) needs a non-empty reason.',
      'VALIDATION_FAILED',
    )
  }
  const kind = options?.actor ?? 'system'
  if (!TRUSTED_KINDS.includes(kind)) {
    throw new CmsError(
      `Unknown trusted actor: ${String(kind)}`,
      'VALIDATION_FAILED',
    )
  }
  return frozen({
    actor: { kind, reason: reason.trim() },
    permissions: [...PERMISSIONS],
    mode: assertMode(options?.mode ?? 'edit'),
    publicRead: false,
  })
}

/**
 * An agent writing through the MCP tools or the agent operations. With a
 * signed-in session it is `accessContext({ session, agent, mode: 'edit' })`;
 * without one it holds no permissions and its reads bypass the rules, as a
 * sessionless legacy read does.
 *
 * @internal
 */
export function agentContext(args: {
  agent: string
  session?: CmsSession
}): AccessContext {
  if (args.session?.isAuthenticated) {
    return accessContext({
      session: args.session,
      agent: args.agent,
      mode: 'edit',
    })
  }
  return frozen({
    actor: { kind: 'agent', agent: args.agent, id: null, role: null },
    permissions: [],
    mode: 'edit',
    publicRead: false,
  })
}

/**
 * The holder of a verified preview token: the token's one document, drafts
 * and staged changes included, returned as stored.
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
 * `ctx` reading in another mode, with the same actor and rules. Switching
 * mode never widens access: drafts stay subject to the read rules.
 */
export function withMode(ctx: AccessContext, mode: ReadMode): AccessContext {
  if (ctx.mode === mode) return ctx
  return frozen({ ...ctx, mode: assertMode(mode) })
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
  return ctx.publicRead ? frozen({ ...ctx, publicRead: false }) : ctx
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

/** Remove the fields `ctx` may not read. */
export function redactFor<T extends Doc | null | undefined>(
  ctx: AccessContext,
  collectionName: string,
  doc: T,
): T {
  return ctx.session ? redactDoc(collectionName, doc, ctx.session) : doc
}

/**
 * Throw unless `ctx` may read `collectionName` (or, given `row`, that one
 * document): `UNAUTHORIZED` for an anonymous session, `FORBIDDEN` otherwise.
 * Reads that should answer "not found" instead use the `…As` verbs, which
 * return `null` for what `ctx` can't see.
 */
export function assertReadable(
  ctx: AccessContext,
  collectionName: string,
  row?: { id: string; doc: Doc | null | undefined; published?: boolean },
): void {
  const ok = row
    ? canReadDocument(ctx, collectionName, {
        id: row.id,
        published: row.published ?? false,
        doc: row.doc,
      })
    : canReadCollection(ctx, collectionName)
  if (ok) return
  if (ctx.session && !ctx.session.isAuthenticated) {
    throw new CmsError('Unauthorized: authentication required.', 'UNAUTHORIZED')
  }
  throw new CmsError(`Forbidden: cannot read ${collectionName}.`, 'FORBIDDEN')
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
