/**
 * `@tanstack/cms-api` — the CMS operations, transport-agnostic.
 *
 * Every operation is a plain async function `(input, ctx) => output` plus a
 * zod input schema and a logical method. Transports adapt them:
 * - `@tanstack/cms-api/start` wraps each in a TanStack Start server function
 *   (type-safe, same-process — what `@tanstack/cms-ui-react` uses).
 * - `@tanstack/cms-api/http` exposes them as `POST|GET /api/cms/v1/ops/:name`
 *   (what `@tanstack/cms-client` uses).
 *
 * Operations:
 *   - inline single-document editor (getDocument, saveDoc, proposeEdit…)
 *   - the review queue (reviewSnapshot, approveChange, rejectChange)
 *   - the conversational content agent (agentChat)
 *
 * Server-only: imports the store via `@tanstack/cms-core/server`.
 */
import { z } from 'zod'
import {
  DEFAULT_UNCONFIGURED_SESSION,
  aiBlocksSchema,
  blockTypeMap,
  blockTypes,
  canAccessCollection,
  cmsLogger,
  configuredOps,
  emptyDoc,
  opSchemas,
  readVerbs,
  getCmsConfig,
  getInput,
  hasPermission,
  listInput,
  normalizeBlocks,
  resolveDocumentLocale,
  scalarSchemaFor,
  schemaFor,
  sortInput,
  validateWithStandardSchema,
  whereInput,
} from '@tanstack/cms-core'
import {
  actOnDocument,
  agentOps,
  approve,
  availableDocumentActions,
  documentStateLabel,
  readChangeSet,
  assertTrustedOrigin,
  runOp,
  cmsTools,
  loadTanstackAi,
  commitDocument,
  resolveRedirect,
  discardDraft,
  saveDraft,
  deleteDocument,
  restoreDocument,
  listAudit,
  listPending,
  listTranslationsAs,
  readDocumentAs,
  readDocumentWithPendingAs,
  findDocumentBySlugAs,
  findReferencesAs,
  listRevisionsAs,
  queryDocumentSummariesAs,
  getAs,
  listAs,
  accessContext,
  systemContext,
  assertReadable,
  canReadCollection,
  canReadDocument,
  parseReadMode,
  previewContext,
  redactFor,
  withMode,
  protectWrite,
  assertCollectionAccess,
  createApiKey,
  listApiKeys,
  revokeApiKey,
  createPreviewToken,
  revokePreviewToken,
  verifyPreviewToken,
  listUserRoleMappings,
  setUserRole,
  removeUserRole,
  listDbUsers,
  createDbUser,
  setDbUserDisabled,
  getPending,
  submitWrite,
  listComments,
  resolveComment,
  deleteComment,
  CmsError,
  rateLimit,
  reject,
  requirePermission,
  recordAdminAudit,
  resolveSession,
  restoreRevision,
} from '@tanstack/cms-core/server'
import { aiCapabilities, requireTextAdapter } from './ai'
import { mediaOps } from './media-ops'
import { interfaceOps } from './interface-ops'
import {
  documentOutput,
  documentSummariesOutput,
  getOutput,
  listOutput,
  okOutput,
  publicDocumentOutput,
  publishedDocumentsOutput,
  redirectOutput,
  writeOutput,
} from './outputs'
import type {
  ActionDescriptor,
  Block,
  CmsOpContext,
  CmsToolResult,
  CmsOpDefinition,
  CmsSession,
  Doc,
  GetOptions,
  OpAccess,
  ReadVerbName,
} from '@tanstack/cms-core'
import type {
  AccessContext,
  Pending,
  ReadMode,
} from '@tanstack/cms-core/server'

export type { CmsOpContext, OpAccess }

/** What a transport passes in. */
export interface CmsContext {
  /** The incoming request, when there is one. */
  request?: Request
  /** Recorded on staged writes. Default `human`. */
  actor?: string
  /**
   * The caller's access context, when the host built one (the Start adapter
   * does). Without it, one is built from `request` with
   * `requestAccessContext`. It must carry a session.
   */
  access?: AccessContext
}

/**
 * Reads an op makes before deciding access: the op checks the caller's
 * context against the result itself.
 */
const OP_READ = systemContext('admin op: checked by the op')

/** The header an HTTP caller narrows its read mode with. */
export const READ_MODE_HEADER = 'x-cms-read-mode'

/**
 * The access context for one request: its session (`resolveSession`) in
 * `options.mode`, else the mode the caller asked for in `x-cms-read-mode`,
 * else `options.defaultMode` (`edit`). An `edit` request context is the
 * widest the caller may read; ops narrow it (the public reads serve drafts
 * only to callers who may read them). Hosts that aren't TanStack Start build
 * their contexts with this.
 */
export async function requestAccessContext(
  request?: Request,
  options?: { mode?: ReadMode; defaultMode?: ReadMode },
): Promise<AccessContext> {
  const session = await resolveSession(request)
  const mode =
    options?.mode ??
    parseReadMode(request?.headers.get(READ_MODE_HEADER)) ??
    options?.defaultMode ??
    'edit'
  return accessContext({ session, mode })
}

/** The working copy, as an editor reads it. */
function editing(ctx: CmsOpContext): AccessContext {
  return withMode(ctx.access, 'edit')
}

/** The agent actor for a surface (`content-agent`, `mcp`, …) and a session. */
export function agentActorName(surface: string, session?: CmsSession): string {
  return session?.agent ? `${surface}:${session.agent}` : surface
}

/** A built-in operation: a `CmsOpDefinition` keyed by its name in `ops`. */
export type CmsOperation<TInput = unknown, TOutput = unknown> = Omit<
  CmsOpDefinition<TInput, TOutput>,
  'name' | 'method'
> & {
  /** Logical method: GET ops accept query params, POST ops a JSON body. */
  method: 'GET' | 'POST'
}

const noInput = z.object({}).default({})
const docRef = z.object({ collection: z.string(), id: z.string() })
const restoreDocRevisionInput = docRef.extend({ revisionId: z.string() })
const saveDocInput = docRef.extend({
  doc: z.record(z.string(), z.unknown()),
  /** Optimistic concurrency: the `_revision` the editor loaded. */
  expectedRevision: z.number().int().min(0).optional(),
  expectedPendingVersion: z.number().int().min(0).optional(),
  /**
   * For a published document: `true` publishes the changes, otherwise they
   * are saved as a draft and the live version stays as it is.
   */
  publish: z.boolean().optional(),
})
const listDocumentSummariesInput = z.object({
  collection: z.string(),
  search: z.string().optional(),
  status: z
    .enum(['all', 'published', 'draft', 'scheduled', 'trash'])
    .optional(),
  locale: z.string().optional(),
  ids: z.array(z.string().min(1)).max(500).optional(),
  sort: z
    .object({ field: z.string(), dir: z.enum(['asc', 'desc']).optional() })
    .optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  columns: z.array(z.string()).max(20).optional(),
  /** `"me"` resolves to the current user; any other value filters by that user id. */
  assignedTo: z.string().optional(),
})
const bulkDocumentsInput = z.object({
  collection: z.string(),
  ids: z.array(z.string().min(1)).min(1).max(100),
  action: z.enum(['publish', 'unpublish', 'delete', 'restore', 'purge']),
})
const getPublicDocumentInput = z.object({
  slugOrId: z.string(),
  preferred: z.array(z.string()).optional(),
  /**
   * Requested content locale. Field-level localized fields are resolved to
   * this locale (through the fallback chain) before the document is returned.
   */
  locale: z.string().optional(),
})
const listPublishedInput = z.object({
  collection: z.string(),
  where: whereInput.optional(),
  sort: sortInput.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
  cursor: z.string().optional(),
  /** Requested content locale for field-level localized fields (see `getPublicDocument`). */
  locale: z.string().optional(),
})
const createDocInput = docRef.extend({
  doc: z.record(z.string(), z.unknown()).optional(),
})
const proposeEditInput = docRef.extend({
  instruction: z.string().min(1),
  current: z.record(z.string(), z.unknown()),
})
const approveChangeInput = z.object({
  id: z.string(),
  publish: z.boolean().optional(),
  /** Approve even though the live document changed since the proposal. */
  force: z.boolean().optional(),
  forceDelete: z.boolean().optional(),
  expectedVersion: z.number().int().min(0).optional(),
})
const rejectChangeInput = z.object({
  id: z.string(),
  expectedVersion: z.number().int().min(0).optional(),
})
const actOnChangeInput = z.object({
  id: z.string(),
  /** An action the change set's strategy offers the caller (`approve:legal`, `discard`, `schedule`, …). */
  action: z.string().min(1),
  /** `schedule`: when the change set goes live; `null` clears it. */
  publishAt: z.string().nullable().optional(),
  reason: z.string().max(2000).optional(),
  expectedVersion: z.number().int().min(0).optional(),
})

/** Actions that carry a document: they go through `saveDoc`, not `actOnChange`. */
const CHANGE_CARRYING_ACTIONS = new Set(['edit', 'submit', 'draft', 'import'])

/** What the review queue shows about a change set: from its strategy, for the caller. */
export interface ChangeSetReview {
  /** The strategy's label for the change set's state. */
  label: string
  /** The actions the strategy offers the caller now. */
  actions: Array<ActionDescriptor>
  /** Set when the strategy can't read the change set: only a discard is possible. */
  stranded?: string
}

async function changeSetReview(
  access: AccessContext,
  pending: Pending,
): Promise<ChangeSetReview> {
  const [changeSet, label, actions] = await Promise.all([
    readChangeSet(pending.collection, pending.docId),
    documentStateLabel(pending.collection, pending.docId),
    availableDocumentActions(access, pending.collection, pending.docId),
  ])
  return {
    label,
    actions: actions.map((a) => ({ ...a })),
    ...(changeSet?.stranded ? { stranded: changeSet.stranded } : {}),
  }
}
const deleteDocInput = docRef.extend({ force: z.boolean().optional() })
const purgeDocInput = docRef.extend({ force: z.boolean().optional() })
const listCommentsInput = docRef
const resolveCommentInput = z.object({
  id: z.string(),
  resolved: z.boolean().optional(),
})
const deleteCommentInput = z.object({ id: z.string() })
const agentChatInput = z.object({
  agent: z.string().min(1).max(64).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(8000),
      }),
    )
    .min(1)
    .max(40),
  includeToolResults: z.boolean().optional(),
})
const editPageBlocksInput = z.object({
  id: z.string(),
  collection: z.string().optional(),
  blocksField: z.string().optional(),
  instruction: z.string().min(1),
})
const editBlockWithAiInput = z.object({
  block: z.record(z.string(), z.unknown()),
  instruction: z.string().min(1),
  pageTitle: z.string().optional(),
})
const editFieldWithAiInput = z.object({
  fieldName: z.string(),
  fieldLabel: z.string(),
  fieldType: z.enum(['text', 'textarea', 'markdown']),
  currentValue: z.string(),
  instruction: z.string().min(1),
  contextTitle: z.string().optional(),
})
const savePageBlocksInput = z.object({
  id: z.string(),
  collection: z.string().optional(),
  blocksField: z.string().optional(),
  blocks: z.array(z.record(z.string(), z.unknown())),
})

// --- Auth session & AI capabilities ----------------------------------------

export async function resolveAuthSession(request?: Request) {
  const session = await resolveSession(request)
  return {
    ...session,
    ai: await aiCapabilities(),
  }
}

// --- Operation definitions --------------------------------------------------

const createApiKeyInput = z.object({
  name: z.string().min(1).max(100),
  role: z.string().min(1),
  collections: z.array(z.string()).optional(),
})
const revokeApiKeyInput = z.object({ id: z.string() })
const listActivityLogInput = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
})

const createPreviewTokenInput = docRef.extend({
  /** Lifetime in hours (clamped server-side to 30 days). */
  ttlHours: z
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .optional(),
})
const revokePreviewTokenInput = z.object({ id: z.string() })
const getPreviewDocumentInput = docRef.extend({ token: z.string().min(1) })

/**
 * Resolve field-level localized fields in a document to `locale` (through the
 * fallback chain) for public rendering. A no-op without a requested locale or
 * when the collection has no localized fields.
 */
function localizeDoc(
  collection: string,
  doc: Doc | null,
  locale: string | undefined,
): Doc | null {
  if (!doc || !locale) return doc
  const fields = getCmsConfig().collections[collection]?.fields
  if (!fields) return doc
  return resolveDocumentLocale(fields, doc, locale) as Doc
}
const setUserRoleInput = z
  .object({
    userId: z.string().min(1).max(256).optional(),
    email: z.string().email().max(320).optional(),
    role: z.string().min(1),
    collections: z.array(z.string()).optional(),
  })
  .refine((v) => Boolean(v.userId || v.email), {
    message: 'A user id or email is required.',
  })
const removeUserRoleInput = z.object({ id: z.string() })

const createUserInput = z.object({
  email: z.string().email().max(320),
  name: z.string().max(200).optional(),
  role: z.string().min(1),
  password: z.string().min(8).max(200).optional(),
})
const setUserDisabledInput = z.object({
  id: z.string(),
  disabled: z.boolean(),
})

function canPublish(
  session: CmsSession,
  collection: string,
  doc?: Doc | null,
): boolean {
  return canAccessCollection(
    session,
    getCmsConfig().collections[collection],
    'publish',
    doc,
  )
}

/**
 * Save on behalf of a human. With publish rights it commits; otherwise it is
 * staged for review (an author's edit).
 */
async function saveAsHuman(
  ctx: CmsOpContext,
  collection: string,
  id: string,
  doc: Record<string, unknown>,
  opts: {
    expectedRevision?: number
    expectedPendingVersion?: number
    summary?: string
    create?: boolean
    publish?: boolean
  },
) {
  const { session } = ctx
  const existing = opts.create
    ? null
    : await readDocumentAs(OP_READ, collection, id)
  assertCollectionAccess(
    session,
    collection,
    existing ? 'update' : 'create',
    existing ?? doc,
  )
  const open = existing
    ? await readDocumentWithPendingAs(OP_READ, collection, id)
    : null
  // A re-save merges onto this door's own open change set; another door's is
  // refused by the strategy executor until it's resolved.
  const ownSource = canPublish(session, collection, existing ?? (doc as Doc))
    ? 'draft'
    : 'review'
  const base = open?.pendingSource === ownSource ? open.doc : existing
  const safe = protectWrite(
    collection,
    { ...base, ...doc } as Doc,
    existing,
    session,
  )
  if (!canPublish(session, collection, existing ?? safe)) {
    const outcome = await submitWrite({
      collection,
      docId: id,
      type: existing || !opts.create ? 'update' : 'create',
      doc: safe,
      actor: 'human',
      source: 'review',
      expectedPendingVersion: opts.expectedPendingVersion,
      instruction: opts.summary,
      expectedRevision:
        opts.expectedRevision ??
        (typeof existing?._revision === 'number' ? existing._revision : 0),
    })
    if (outcome.committed || !outcome.pending) {
      return {
        ok: true,
        staged: false,
        doc: redactFor(
          ctx.access,
          collection,
          (outcome.committed ?? outcome.change.doc) as Doc,
        ),
      }
    }
    return {
      ok: true,
      staged: true,
      pendingId: outcome.pending.id,
      doc: redactFor(ctx.access, collection, outcome.pending.after as Doc),
    }
  }
  const isDraft =
    existing?.published === true && safe.published !== false && !opts.publish
  if (isDraft) {
    const pending = await saveDraft(collection, id, safe, {
      expectedPendingVersion: opts.expectedPendingVersion,
      actor: 'human',
      expectedRevision:
        opts.expectedRevision ??
        (typeof existing?._revision === 'number' ? existing._revision : 0),
      summary: opts.summary,
    })
    return {
      ok: true,
      staged: false,
      draft: true,
      pendingId: pending.id,
      doc: redactFor(ctx.access, collection, pending.after as Doc),
    }
  }
  const committed = await commitDocument(collection, id, safe, {
    session,
    expectedPendingVersion: opts.expectedPendingVersion,
    actor: 'human',
    expectedRevision:
      opts.expectedRevision ??
      (typeof existing?._revision === 'number' ? existing._revision : 0),
    summary: opts.summary,
  })
  return {
    ok: true,
    staged: false,
    doc: redactFor(ctx.access, collection, committed),
  }
}

const _ops = {
  ...interfaceOps,
  getAuthSession: {
    method: 'GET',
    access: 'public',
    description: 'Current auth session plus AI capabilities.',
    input: noInput,
    run: async (_input: z.infer<typeof noInput>, ctx: CmsOpContext) =>
      resolveAuthSession(ctx.request),
  },

  listDocumentSummaries: {
    method: 'GET',
    access: 'content.read',
    description:
      'Paginated document summaries for one collection, with search and status filters (admin list view).',
    input: listDocumentSummariesInput,
    output: documentSummariesOutput,
    run: async (
      input: z.infer<typeof listDocumentSummariesInput>,
      ctx: CmsOpContext,
    ) => {
      const access = editing(ctx)
      assertReadable(access, input.collection)
      // `"me"` is resolved on the server so the client never guesses the id.
      const assignedTo =
        input.assignedTo === 'me'
          ? (ctx.session.user?.id ?? ctx.session.user?.name)
          : input.assignedTo
      return queryDocumentSummariesAs(access, {
        ...input,
        ...(assignedTo ? { assignedTo } : {}),
      })
    },
  },

  getDocument: {
    method: 'GET',
    access: 'content.read',
    description:
      'One document for editing, overlaying any staged (pending) version (admin).',
    input: docRef,
    output: documentOutput,
    run: async (input: z.infer<typeof docRef>, ctx: CmsOpContext) => {
      const access = editing(ctx)
      assertReadable(access, input.collection)
      const result = await readDocumentWithPendingAs(
        OP_READ,
        input.collection,
        input.id,
      )
      const live = await readDocumentAs(OP_READ, input.collection, input.id)
      if (live ?? result.doc)
        assertReadable(access, input.collection, {
          id: input.id,
          doc: live ?? result.doc,
        })
      return {
        ...result,
        doc: redactFor(access, input.collection, result.doc),
      }
    },
  },

  resolveRedirect: {
    method: 'GET',
    access: 'public',
    description: 'Look a path up in the redirects collection.',
    input: z.object({ path: z.string().max(2048) }),
    output: redirectOutput,
    run: async (input: { path: string }) => resolveRedirect(input.path),
  },

  get: {
    method: 'GET',
    access: 'public',
    description: `${readVerb('get').description} Anyone may call it; drafts are visible only to callers who may read them.`,
    input: getInput,
    output: getOutput,
    run: async (input: z.infer<typeof getInput>, ctx: CmsOpContext) =>
      getAs(readerContext(ctx, input.collection), input as GetOptions),
  },

  list: {
    method: 'GET',
    access: 'public',
    description: `${readVerb('list').description} Anyone may call it; drafts are visible only to callers who may read them.`,
    input: listInput,
    output: listOutput,
    run: async (input: z.infer<typeof listInput>, ctx: CmsOpContext) =>
      listAs(readerContext(ctx, input.collection), input),
  },

  getPublicDocument: {
    method: 'GET',
    access: 'public',
    description:
      'Resolve a public document by id or slug across collections (drafts visible to content readers only).',
    input: getPublicDocumentInput,
    output: publicDocumentOutput,
    run: async (
      input: z.infer<typeof getPublicDocumentInput>,
      ctx: CmsOpContext,
    ) => {
      const found = await findDocumentBySlugAs(
        siteRead(
          ctx,
          ctx.access.mode === 'live' ||
            !hasPermission(ctx.session, 'content.read'),
        ),
        input.slugOrId,
        { preferred: input.preferred },
      )
      return found
        ? {
            ...found,
            doc: localizeDoc(found.collection, found.doc, input.locale) as Doc,
          }
        : null
    },
  },

  listPublishedDocuments: {
    method: 'GET',
    access: 'public',
    description:
      'Paginated documents of one collection for public rendering (drafts included for content readers only).',
    input: listPublishedInput,
    output: publishedDocumentsOutput,
    run: async (
      input: z.infer<typeof listPublishedInput>,
      ctx: CmsOpContext,
    ) => {
      const result = await listAs(readerContext(ctx, input.collection), {
        collection: input.collection,
        where: input.where,
        sort: input.sort,
        limit: input.limit,
        offset: input.offset,
        cursor: input.cursor,
      })
      return {
        items: result.items.map((i) => ({
          id: i.id,
          doc: localizeDoc(input.collection, i.doc, input.locale) as Doc,
        })),
        total: result.total,
        ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
      }
    },
  },

  getDocEditorMeta: {
    method: 'GET',
    access: 'content.read',
    description:
      'Revisions, translations, and inbound references for the document editor (admin).',
    input: docRef,
    run: async (input: z.infer<typeof docRef>, ctx: CmsOpContext) => {
      const access = editing(ctx)
      assertReadable(access, input.collection)
      const current = await readDocumentWithPendingAs(
        OP_READ,
        input.collection,
        input.id,
      )
      const live = await readDocumentAs(OP_READ, input.collection, input.id)
      if (live ?? current.doc)
        assertReadable(access, input.collection, {
          id: input.id,
          doc: live ?? current.doc,
        })
      const [revisions, translations, references] = await Promise.all([
        listRevisionsAs(access, input.collection, input.id),
        listTranslationsAs(OP_READ, input.collection, input.id),
        findReferencesAs(access, input.collection, input.id),
      ])
      return {
        revisions,
        translations: (
          await Promise.all(
            translations.map(async (translation) => {
              const doc = await readDocumentAs(
                OP_READ,
                input.collection,
                translation.id,
              )
              if (
                !doc ||
                !canReadDocument(access, input.collection, {
                  id: translation.id,
                  published: false,
                  doc,
                })
              )
                return null
              const safe = redactFor(access, input.collection, doc)
              return {
                ...translation,
                title: String(
                  safe[
                    getCmsConfig().collections[input.collection]?.titleField ??
                      'title'
                  ] ?? translation.id,
                ),
              }
            }),
          )
        ).filter((translation) => translation !== null),
        references: (
          await Promise.all(
            references
              .filter((r) => canReadCollection(access, r.collection))
              .map(async (reference) => {
                const doc = await readDocumentAs(
                  OP_READ,
                  reference.collection,
                  reference.id,
                )
                if (
                  !doc ||
                  !canReadDocument(access, reference.collection, {
                    id: reference.id,
                    published: false,
                    doc,
                  })
                )
                  return null
                const safe = redactFor(access, reference.collection, doc)
                return {
                  ...reference,
                  title: String(
                    safe[
                      getCmsConfig().collections[reference.collection]
                        ?.titleField ?? 'title'
                    ] ?? reference.id,
                  ),
                }
              }),
          )
        ).filter((reference) => reference !== null),
      }
    },
  },

  restoreDocRevision: {
    method: 'POST',
    access: 'content.publish',
    description: 'Restore a document revision.',
    input: restoreDocRevisionInput,
    run: async (
      input: z.infer<typeof restoreDocRevisionInput>,
      ctx: CmsOpContext,
    ) => {
      const current = await readDocumentWithPendingAs(
        OP_READ,
        input.collection,
        input.id,
      )
      const live = await readDocumentAs(OP_READ, input.collection, input.id)
      const numericRevision = /^v?\d+$/.test(input.revisionId)
        ? Number(input.revisionId.replace(/^v/, ''))
        : null
      const historical =
        !live && !current.doc
          ? (await listRevisionsAs(OP_READ, input.collection, input.id)).find(
              (revision) =>
                revision.id === input.revisionId ||
                revision.revision === numericRevision,
            )?.doc
          : undefined
      assertCollectionAccess(
        ctx.session,
        input.collection,
        'publish',
        live ?? current.doc ?? historical,
      )
      assertCollectionAccess(
        ctx.session,
        input.collection,
        live ? 'update' : 'create',
        live ?? current.doc ?? historical,
      )
      const doc = await restoreRevision(
        input.collection,
        input.id,
        input.revisionId,
        {
          actor: 'human',
          stage: false,
          session: ctx.session,
        },
      )
      return {
        ok: true,
        doc: redactFor(ctx.access, input.collection, doc as Doc),
      }
    },
  },

  saveDoc: {
    method: 'POST',
    access: 'content.write',
    description:
      'Save a document (human inline edit). Commits with publish rights; otherwise stages it for review.',
    input: saveDocInput,
    output: writeOutput,
    run: async (input: z.infer<typeof saveDocInput>, ctx: CmsOpContext) =>
      saveAsHuman(ctx, input.collection, input.id, input.doc, {
        expectedPendingVersion: input.expectedPendingVersion,
        expectedRevision: input.expectedRevision,
        publish: input.publish,
      }),
  },

  discardDraft: {
    method: 'POST',
    access: 'content.write',
    description:
      'Throw away the unpublished draft of a published document, keeping the live version.',
    input: docRef,
    output: okOutput,
    run: async (input: z.infer<typeof docRef>, ctx: CmsOpContext) => {
      const live = await readDocumentAs(OP_READ, input.collection, input.id)
      assertCollectionAccess(ctx.session, input.collection, 'update', live)
      if (!canPublish(ctx.session, input.collection, live)) {
        throw new CmsError('Only publishers can discard drafts.', 'FORBIDDEN')
      }
      return {
        ok: await discardDraft(input.collection, input.id, {
          actor: ctx.session.user?.name ?? 'human',
        }),
      }
    },
  },

  createDoc: {
    method: 'POST',
    access: 'content.write',
    description: 'Create a document.',
    input: createDocInput,
    output: writeOutput,
    run: async (input: z.infer<typeof createDocInput>, ctx: CmsOpContext) => {
      const collection = getCmsConfig().collections[input.collection]
      if (!collection) {
        throw new CmsError(
          `Unknown collection: ${input.collection}`,
          'NOT_FOUND',
        )
      }
      const existing = (
        await readDocumentWithPendingAs(OP_READ, input.collection, input.id)
      ).doc
      if (existing) {
        throw new CmsError(
          `Document "${input.id}" already exists in ${input.collection}.`,
          'CONFLICT',
        )
      }
      return saveAsHuman(
        ctx,
        input.collection,
        input.id,
        { ...emptyDoc(collection), ...(input.doc ?? {}) },
        { summary: 'Created document', create: true },
      )
    },
  },

  deleteDoc: {
    method: 'POST',
    access: 'content.delete',
    description:
      'Move a document to the trash (reversible soft delete). Fails while other documents reference it unless `force`. Restore with restoreDoc, or remove permanently with purgeDoc.',
    input: deleteDocInput,
    output: okOutput,
    run: async (input: z.infer<typeof deleteDocInput>, ctx: CmsOpContext) => {
      const current = await readDocumentWithPendingAs(
        OP_READ,
        input.collection,
        input.id,
      )
      const live = await readDocumentAs(OP_READ, input.collection, input.id)
      assertCollectionAccess(
        ctx.session,
        input.collection,
        'delete',
        live ?? current.doc,
      )
      await deleteDocument(input.collection, input.id, {
        session: ctx.session,
        actor: 'human',
        stage: false,
        force: input.force,
      })
      return { ok: true }
    },
  },

  restoreDoc: {
    method: 'POST',
    access: 'content.delete',
    description:
      'Restore a soft-deleted (trashed) document, bringing it back out of the trash.',
    input: docRef,
    output: okOutput,
    run: async (input: z.infer<typeof docRef>, ctx: CmsOpContext) => {
      const live = await readDocumentAs(OP_READ, input.collection, input.id)
      assertCollectionAccess(ctx.session, input.collection, 'delete', live)
      await restoreDocument(input.collection, input.id, {
        session: ctx.session,
        actor: 'human',
        stage: false,
      })
      return { ok: true }
    },
  },

  purgeDoc: {
    method: 'POST',
    access: 'content.delete',
    description:
      'Permanently delete a document (hard delete), removing it and its trash entry for good. Fails while other documents reference it unless `force`.',
    input: purgeDocInput,
    output: okOutput,
    run: async (input: z.infer<typeof purgeDocInput>, ctx: CmsOpContext) => {
      const current = await readDocumentWithPendingAs(
        OP_READ,
        input.collection,
        input.id,
      )
      const live = await readDocumentAs(OP_READ, input.collection, input.id)
      assertCollectionAccess(
        ctx.session,
        input.collection,
        'delete',
        live ?? current.doc,
      )
      await deleteDocument(input.collection, input.id, {
        session: ctx.session,
        actor: 'human',
        stage: false,
        force: input.force,
        purge: true,
      })
      return { ok: true }
    },
  },

  bulkDocuments: {
    method: 'POST',
    access: 'content.write',
    description:
      'Publish, unpublish, or delete up to 100 documents of one collection. Returns a result per id; one failure does not stop the rest.',
    input: bulkDocumentsInput,
    run: async (
      input: z.infer<typeof bulkDocumentsInput>,
      ctx: CmsOpContext,
    ) => {
      const { collection, action } = input
      if (action === 'delete' || action === 'restore' || action === 'purge') {
        await requirePermission('content.delete', ctx.session)
        assertCollectionAccess(ctx.session, collection, 'delete')
      } else await requirePermission('content.publish', ctx.session)
      const results: Array<{
        id: string
        ok: boolean
        error?: { code: string; message: string }
      }> = []
      for (const id of [...new Set(input.ids)]) {
        try {
          if (action === 'delete' || action === 'purge') {
            const live = await readDocumentAs(OP_READ, collection, id)
            assertCollectionAccess(ctx.session, collection, 'delete', live)
            await deleteDocument(collection, id, {
              session: ctx.session,
              actor: 'human',
              stage: false,
              purge: action === 'purge',
            })
          } else if (action === 'restore') {
            const live = await readDocumentAs(OP_READ, collection, id)
            assertCollectionAccess(ctx.session, collection, 'delete', live)
            await restoreDocument(collection, id, {
              session: ctx.session,
              actor: 'human',
              stage: false,
            })
          } else {
            // Publishing takes the latest draft; unpublishing keeps the live content.
            const current =
              action === 'publish'
                ? (await readDocumentWithPendingAs(OP_READ, collection, id)).doc
                : await readDocumentAs(OP_READ, collection, id)
            if (!current) {
              throw new CmsError(`Document not found: ${id}`, 'NOT_FOUND')
            }
            const live = await readDocumentAs(OP_READ, collection, id)
            assertCollectionAccess(
              ctx.session,
              collection,
              'publish',
              live ?? current,
            )
            await saveAsHuman(
              ctx,
              collection,
              id,
              { ...current, published: action === 'publish' },
              { publish: true, summary: `Bulk ${action}` },
            )
          }
          results.push({ id, ok: true })
        } catch (e) {
          if (!(e instanceof CmsError)) {
            cmsLogger().error(`[tanstack-cms] bulk ${action} ${id} failed:`, e)
          }
          results.push({
            id,
            ok: false,
            error:
              e instanceof CmsError
                ? { code: e.code, message: e.message }
                : { code: 'INTERNAL', message: 'Unexpected error.' },
          })
        }
      }
      return {
        ok: results.every((r) => r.ok),
        results,
      }
    },
  },

  proposeEdit: {
    method: 'POST',
    access: 'agent.use',
    description: 'Propose an AI field edit (returns, does not save).',
    input: proposeEditInput,
    run: async (input: z.infer<typeof proposeEditInput>, ctx: CmsOpContext) => {
      const live = await readDocumentAs(OP_READ, input.collection, input.id)
      assertCollectionAccess(
        ctx.session,
        input.collection,
        live ? 'update' : 'create',
        live ?? input.current,
      )
      const collection = getCmsConfig().collections[input.collection]
      if (!collection) {
        throw new CmsError(
          `Unknown collection: ${input.collection}`,
          'NOT_FOUND',
        )
      }
      const adapter = await requireTextAdapter('The editing agent')
      const current = (schemaFor(collection).safeParse(input.current).data ??
        emptyDoc(collection)) as Doc

      // Only the scalar fields go through structured output; a page's blocks are
      // edited by the on-page agent. (Also: a blocks schema emits oneOf, which
      // Anthropic structured output rejects.) Merge so blocks are preserved.
      const { chat } = await loadTanstackAi()
      const proposed = await chat({
        adapter,
        outputSchema: scalarSchemaFor(collection),
        systemPrompts: [
          `You edit the fields of a "${collection.label}" document in a CMS. ` +
            `Return the COMPLETE set of fields, not just the changed ones. Keep ` +
            `fields the instruction does not mention unchanged. Preserve existing ` +
            `voice unless asked to change it. Slugs are URL-safe, lowercase, hyphenated.`,
        ],
        messages: [
          {
            role: 'user',
            content:
              `Current document:\n${JSON.stringify(current, null, 2)}\n\n` +
              `Instruction:\n${input.instruction}`,
          },
        ],
      })
      return redactFor(ctx.access, input.collection, {
        ...current,
        ...proposed,
      } as Doc)
    },
  },

  reviewSnapshot: {
    method: 'GET',
    access: 'content.read',
    description: 'Review queue: pending writes and audit trail.',
    input: noInput,
    run: async (_input: z.infer<typeof noInput>, ctx: CmsOpContext) => {
      const access = editing(ctx)
      const [pending, audit] = await Promise.all([listPending(), listAudit()])
      const readable = pending.filter(
        (p) =>
          canReadCollection(access, p.collection) &&
          canReadDocument(access, p.collection, {
            id: p.docId,
            published: false,
            doc: p.before ?? p.after,
          }),
      )
      const reviewed = await Promise.all(
        readable.map(async (p) => ({
          p,
          review: await changeSetReview(access, p),
        })),
      )
      return {
        // Drafts stay private to their publisher unless stranded: then a
        // reviewer has to discard them.
        pending: reviewed
          .filter(({ p, review }) => p.source !== 'draft' || review.stranded)
          .map(({ p, review }) => ({
            ...p,
            before: redactFor(access, p.collection, p.before),
            after: redactFor(access, p.collection, p.after),
            review,
          })),
        audit: (
          await Promise.all(
            audit
              // The review queue shows only document-scoped (review-decision)
              // entries. Non-document admin actions live in the settings
              // activity log instead.
              .filter(
                (a): a is typeof a & { collection: string; docId: string } =>
                  a.collection !== undefined &&
                  a.docId !== undefined &&
                  canReadCollection(access, a.collection),
              )
              .map(async (entry) => {
                const doc =
                  (await readDocumentAs(
                    OP_READ,
                    entry.collection,
                    entry.docId,
                  )) ??
                  (
                    await listRevisionsAs(
                      OP_READ,
                      entry.collection,
                      entry.docId,
                    )
                  )[0]?.doc ??
                  null
                return canReadDocument(access, entry.collection, {
                  id: entry.docId,
                  published: false,
                  doc,
                })
                  ? entry
                  : null
              }),
          )
        ).filter((entry) => entry !== null),
      }
    },
  },

  approveChange: {
    method: 'POST',
    access: 'review.decide',
    description: 'Approve a staged write.',
    input: approveChangeInput,
    run: async (
      input: z.infer<typeof approveChangeInput>,
      ctx: CmsOpContext,
    ) => {
      const pending = await getPending(input.id)
      if (!pending)
        throw new CmsError(`Unknown pending change: ${input.id}`, 'NOT_FOUND')
      const live = await readDocumentAs(
        OP_READ,
        pending.collection,
        pending.docId,
      )
      if (!hasPermission(ctx.session, 'content.publish')) {
        // The strategy decides what a non-publishing reviewer's approval
        // does; core re-checks access if it writes live content.
        assertReadable(editing(ctx), pending.collection, {
          id: pending.docId,
          doc: live ?? pending.before ?? pending.after,
        })
      } else {
        assertCollectionAccess(
          ctx.session,
          pending.collection,
          pending.type === 'delete' ? 'delete' : 'publish',
          live ?? pending.before ?? pending.after,
        )
        if (pending.type !== 'delete')
          assertCollectionAccess(
            ctx.session,
            pending.collection,
            live ? 'update' : 'create',
            live ?? pending.after,
          )
      }
      const decided = await approve(input.id, {
        session: ctx.session,
        publish: input.publish,
        force: input.force,
        forceDelete: input.forceDelete,
        expectedVersion: input.expectedVersion,
        approver: ctx.session.user?.name ?? ctx.session.user?.id,
      })
      return {
        ...decided,
        before: redactFor(ctx.access, decided.collection, decided.before),
        after: redactFor(ctx.access, decided.collection, decided.after),
      }
    },
  },

  rejectChange: {
    method: 'POST',
    access: 'review.decide',
    description: 'Reject a staged write.',
    input: rejectChangeInput,
    run: async (
      input: z.infer<typeof rejectChangeInput>,
      ctx: CmsOpContext,
    ) => {
      const pending = await getPending(input.id)
      if (!pending)
        throw new CmsError(`Unknown pending change: ${input.id}`, 'NOT_FOUND')
      const access = editing(ctx)
      assertReadable(access, pending.collection, {
        id: pending.docId,
        doc:
          (await readDocumentAs(OP_READ, pending.collection, pending.docId)) ??
          pending.before ??
          pending.after,
      })
      const decided = await reject(input.id, {
        expectedVersion: input.expectedVersion,
        rejecter: ctx.session.user?.name ?? ctx.session.user?.id,
      })
      return {
        ...decided,
        before: redactFor(access, decided.collection, decided.before),
        after: redactFor(access, decided.collection, decided.after),
      }
    },
  },

  actOnChange: {
    method: 'POST',
    access: 'content.read',
    description:
      "Run an action the change set's document state strategy offers the caller (a custom approval, a discard, a schedule).",
    input: actOnChangeInput,
    run: async (input: z.infer<typeof actOnChangeInput>, ctx: CmsOpContext) => {
      const pending = await getPending(input.id)
      if (!pending)
        throw new CmsError(`Unknown pending change: ${input.id}`, 'NOT_FOUND')
      if (
        input.expectedVersion !== undefined &&
        (pending.version ?? 0) !== input.expectedVersion
      )
        throw new CmsError(
          'This change set changed since you loaded it. Reload and try again.',
          'CONFLICT',
          { pendingId: pending.id },
        )
      const access = editing(ctx)
      assertReadable(access, pending.collection, {
        id: pending.docId,
        doc:
          (await readDocumentAs(OP_READ, pending.collection, pending.docId)) ??
          pending.before ??
          pending.after,
      })
      if (CHANGE_CARRYING_ACTIONS.has(input.action))
        throw new CmsError(
          `"${input.action}" carries a document: save it with saveDoc.`,
          'BAD_REQUEST',
        )
      const offered = await availableDocumentActions(
        access,
        pending.collection,
        pending.docId,
      )
      if (!offered.some((a) => a.type === input.action))
        throw new CmsError(
          `"${input.action}" is not available to you on this change set.`,
          'FORBIDDEN',
        )
      if (
        typeof input.publishAt === 'string' &&
        Number.isNaN(Date.parse(input.publishAt))
      )
        throw new CmsError(
          `Invalid publishAt datetime: "${input.publishAt}"`,
          'BAD_REQUEST',
        )
      const outcome = await actOnDocument(access, {
        collection: pending.collection,
        id: pending.docId,
        action: {
          type: input.action,
          input: {
            ...(input.publishAt !== undefined
              ? { publishAt: input.publishAt }
              : {}),
            ...(input.reason ? { reason: input.reason } : {}),
          },
        },
      })
      return {
        ok: true,
        effects: outcome.effects.map((e) => e.type),
        label: await documentStateLabel(pending.collection, pending.docId),
      }
    },
  },

  agentChat: {
    method: 'POST',
    access: 'agent.use',
    description:
      'Conversational content agent. Its writes are staged for review.',
    input: agentChatInput,
    run: async (input: z.infer<typeof agentChatInput>, ctx: CmsOpContext) => {
      return executeAgentChat(input, ctx)
    },
  },

  editPageBlocks: {
    method: 'POST',
    access: 'agent.use',
    description:
      'Propose new blocks for a page via AI (returns, does not save).',
    input: editPageBlocksInput,
    run: async (
      input: z.infer<typeof editPageBlocksInput>,
      ctx: CmsOpContext,
    ) => {
      const colName = input.collection ?? 'page'
      const live = await readDocumentAs(OP_READ, colName, input.id)
      assertCollectionAccess(ctx.session, colName, 'update', live)
      const adapter = await requireTextAdapter('The on-page agent')
      const blocksFieldName = resolveBlocksField(colName, input.blocksField)
      const { doc } = await readDocumentWithPendingAs(
        OP_READ,
        colName,
        input.id,
      )
      if (!doc)
        throw new CmsError(`No ${colName} with id "${input.id}".`, 'NOT_FOUND')
      const readable = redactFor(ctx.access, colName, doc)
      if (blocksFieldName in doc && !(blocksFieldName in readable))
        throw new CmsError('The blocks field is not readable.', 'FORBIDDEN')
      const rawBlocks = readable[blocksFieldName]
      const current = Array.isArray(rawBlocks) ? rawBlocks : []

      const { chat } = await loadTanstackAi()

      const result = await chat({
        adapter,
        outputSchema: z.object({ blocks: aiBlocksSchema() }),
        systemPrompts: [onPageSystem()],
        messages: [
          {
            role: 'user',
            content:
              `Current blocks:\n${JSON.stringify(current, null, 2)}\n\n` +
              `Instruction:\n${input.instruction}`,
          },
        ],
      })
      const safe = redactFor(ctx.access, colName, {
        ...doc,
        [blocksFieldName]: normalizeBlocks(result.blocks),
      })
      return { blocks: (safe[blocksFieldName] ?? []) as Array<Block> }
    },
  },

  editBlockWithAi: {
    method: 'POST',
    access: 'agent.use',
    description: 'Edit a single block with AI (returns, does not save).',
    input: editBlockWithAiInput,
    run: async (input: z.infer<typeof editBlockWithAiInput>) => {
      const adapter = await requireTextAdapter('The on-page agent')
      const typeName = String(input.block._type ?? '')
      const bt = blockTypeMap()[typeName]
      if (!bt)
        throw new CmsError(`Unknown block type: "${typeName}".`, 'BAD_REQUEST')

      const shape: Record<string, z.ZodTypeAny> = {}
      for (const f of bt.fields) {
        if (f.type === 'number') shape[f.name] = z.number().describe(f.label)
        else if (f.type === 'boolean')
          shape[f.name] = z.boolean().describe(f.label)
        else if (f.type === 'multiselect' || (f.type === 'relation' && f.many))
          shape[f.name] = z.array(z.string()).describe(f.label)
        else shape[f.name] = z.string().describe(f.label)
      }

      const { chat } = await loadTanstackAi()

      const result = await chat({
        adapter,
        outputSchema: z.object(shape),
        systemPrompts: [
          `You edit a single "${bt.label}" (${bt.type}) block on a CMS page` +
            (input.pageTitle ? ` titled "${input.pageTitle}"` : '') +
            `. Given the current block fields and the user's instruction, return the complete updated fields for this block. ` +
            `Keep fields not mentioned by the instruction unchanged. ` +
            `Write real, specific copy (use Markdown for markdown fields). ` +
            `Leave image URLs unchanged unless explicitly given a URL.`,
        ],
        messages: [
          {
            role: 'user',
            content:
              `Current "${bt.label}" block:\n${JSON.stringify(input.block, null, 2)}\n\n` +
              `Instruction:\n${input.instruction}`,
          },
        ],
      })

      const nextBlock: Block = { _type: bt.type }
      for (const f of bt.fields) {
        nextBlock[f.name] = (result[f.name] ??
          input.block[f.name] ??
          '') as Block[string]
      }
      return { block: nextBlock }
    },
  },

  editFieldWithAi: {
    method: 'POST',
    access: 'agent.use',
    description: 'Edit a single field with AI (returns, does not save).',
    input: editFieldWithAiInput,
    run: async (input: z.infer<typeof editFieldWithAiInput>) => {
      const adapter = await requireTextAdapter('The on-page agent')
      const isMarkdown =
        input.fieldType === 'markdown' ||
        input.fieldType === 'textarea' ||
        input.fieldName === 'markdown' ||
        input.fieldName === 'body'

      const { chat } = await loadTanstackAi()

      const result = await chat({
        adapter,
        outputSchema: z.object({
          value: z
            .string()
            .describe(
              `Updated value for ${input.fieldLabel} (${input.fieldName})`,
            ),
        }),
        systemPrompts: [
          `You edit a single field ("${input.fieldLabel}") on a CMS page` +
            (input.contextTitle ? ` titled "${input.contextTitle}"` : '') +
            `. ` +
            (isMarkdown
              ? `This field supports full GitHub-Flavored Markdown. Preserve existing structure and voice where appropriate, and return only the updated markdown content in the "value" field.`
              : `This is a plain-text field (such as a title, heading, caption, or label). Do not wrap it in quotes or markdown headings—return only the clean updated text string in the "value" field.`),
        ],
        messages: [
          {
            role: 'user',
            content:
              `Current ${input.fieldLabel} (${input.fieldName}):\n${input.currentValue || '(empty)'}\n\n` +
              `Instruction:\n${input.instruction}`,
          },
        ],
      })
      return { value: result.value }
    },
  },

  savePageBlocks: {
    method: 'POST',
    access: 'content.write',
    description:
      'Save human-approved edited blocks for a page, live (staged for review without publish rights).',
    input: savePageBlocksInput,
    run: async (
      input: z.infer<typeof savePageBlocksInput>,
      ctx: CmsOpContext,
    ) => {
      const colName = input.collection ?? 'page'
      const blocksFieldName = resolveBlocksField(colName, input.blocksField)
      const { doc } = await readDocumentWithPendingAs(
        OP_READ,
        colName,
        input.id,
      )
      if (!doc)
        throw new CmsError(`No ${colName} with id "${input.id}".`, 'NOT_FOUND')
      const saved = await saveAsHuman(
        ctx,
        colName,
        input.id,
        { ...doc, [blocksFieldName]: input.blocks },
        { publish: true },
      )
      return { ok: true, staged: saved.staged }
    },
  },

  listApiKeys: {
    method: 'GET',
    access: 'settings.manage',
    description: 'List CMS API keys (hashes are never returned).',
    input: noInput,
    run: async () => listApiKeys(),
  },

  createApiKey: {
    method: 'POST',
    access: 'settings.manage',
    description:
      'Create an API key for an agent or integration, optionally limited to collections. The key is shown once.',
    input: createApiKeyInput,
    run: async (input: z.infer<typeof createApiKeyInput>, ctx: CmsOpContext) =>
      createApiKey(input, { session: ctx.session }),
  },

  revokeApiKey: {
    method: 'POST',
    access: 'settings.manage',
    description: 'Revoke an API key.',
    input: revokeApiKeyInput,
    output: okOutput,
    run: async (
      input: z.infer<typeof revokeApiKeyInput>,
      ctx: CmsOpContext,
    ) => ({
      ok: await revokeApiKey(input.id, { session: ctx.session }),
    }),
  },

  createPreviewToken: {
    method: 'POST',
    access: 'content.write',
    description:
      'Mint a shareable, expiring, read-only preview link for one document’s draft/pending version. The token is shown once.',
    input: createPreviewTokenInput,
    run: async (
      input: z.infer<typeof createPreviewTokenInput>,
      ctx: CmsOpContext,
    ) => {
      // Minting a preview link requires the right to read the document (and, as
      // the editor affordance, to write it). Scope the check to this document.
      const live = await readDocumentAs(OP_READ, input.collection, input.id)
      const current =
        live ??
        (await readDocumentWithPendingAs(OP_READ, input.collection, input.id))
          .doc
      if (!current) {
        throw new CmsError(
          `No ${input.collection} with id "${input.id}".`,
          'NOT_FOUND',
        )
      }
      assertReadable(editing(ctx), input.collection, {
        id: input.id,
        doc: current,
      })
      assertCollectionAccess(ctx.session, input.collection, 'update', current)
      const { token, record } = await createPreviewToken({
        collection: input.collection,
        docId: input.id,
        ttlMs: input.ttlHours ? input.ttlHours * 60 * 60 * 1000 : undefined,
        createdBy: ctx.session.user?.name ?? ctx.session.user?.id ?? 'human',
      })
      return { token, record }
    },
  },

  revokePreviewToken: {
    method: 'POST',
    access: 'content.write',
    description: 'Revoke a shareable preview token by id.',
    input: revokePreviewTokenInput,
    output: okOutput,
    run: async (input: z.infer<typeof revokePreviewTokenInput>) => ({
      ok: await revokePreviewToken(input.id),
    }),
  },

  getPreviewDocument: {
    method: 'GET',
    access: 'public',
    description:
      'Resolve a document’s draft/pending version using a shareable preview token. No session required; the token must be valid, unexpired, and bound to exactly this document.',
    input: getPreviewDocumentInput,
    run: async (
      input: z.infer<typeof getPreviewDocumentInput>,
      ctx: CmsOpContext,
    ) => {
      // Rate-limit every attempt (valid or not) so tokens can't be brute-forced.
      await rateLimit('preview', ctx.request, ctx.session)
      const verified = await verifyPreviewToken(
        input.token,
        input.collection,
        input.id,
      )
      if (!verified.ok) {
        // Never distinguish unknown/expired/mismatch to a caller: all 404.
        throw new CmsError('Preview not found.', 'NOT_FOUND')
      }
      // Read-only, single document: the token's context sees the
      // draft/pending version as stored, and nothing else.
      const result = await readDocumentWithPendingAs(
        previewContext(verified.record),
        input.collection,
        input.id,
      )
      if (!result.doc) throw new CmsError('Preview not found.', 'NOT_FOUND')
      return {
        collection: input.collection,
        id: input.id,
        doc: result.doc,
        isPending: result.isPending,
        livePublished: result.livePublished,
        expiresAt: verified.record.expiresAt,
      }
    },
  },

  listUserRoleMappings: {
    method: 'GET',
    access: 'settings.manage',
    description:
      'List the stored user→role mappings (who has CMS access and at what role).',
    input: noInput,
    run: async () => listUserRoleMappings(),
  },

  setUserRole: {
    method: 'POST',
    access: 'settings.manage',
    description:
      'Map an external user (by id and/or email) to a CMS role, optionally scoped to collections. Creates or updates the mapping.',
    input: setUserRoleInput,
    run: async (input: z.infer<typeof setUserRoleInput>, ctx: CmsOpContext) => {
      const result = await setUserRole(input)
      await recordAdminAudit({
        action: 'auth.role.set',
        target: result.id,
        session: ctx.session,
      })
      return result
    },
  },

  removeUserRole: {
    method: 'POST',
    access: 'settings.manage',
    description: 'Remove a user→role mapping by id.',
    input: removeUserRoleInput,
    output: okOutput,
    run: async (
      input: z.infer<typeof removeUserRoleInput>,
      ctx: CmsOpContext,
    ) => {
      const ok = await removeUserRole(input.id)
      if (ok)
        await recordAdminAudit({
          action: 'auth.role.removed',
          target: input.id,
          session: ctx.session,
        })
      return { ok }
    },
  },

  listDbUsers: {
    method: 'GET',
    access: 'settings.manage',
    description:
      'List users owned by the optional DB auth provider (empty unless `createDbAuth` is configured). Password hashes are never returned.',
    input: noInput,
    run: async () => listDbUsers(),
  },

  createDbUser: {
    method: 'POST',
    access: 'settings.manage',
    description:
      'Create or invite a DB-auth user. With a password the account is active; without one an invite token is returned once.',
    input: createUserInput,
    run: async (input: z.infer<typeof createUserInput>, ctx: CmsOpContext) => {
      const result = await createDbUser(input)
      await recordAdminAudit({
        action: result.inviteToken ? 'auth.user.invited' : 'auth.user.created',
        target: result.user.id,
        session: ctx.session,
      })
      return result
    },
  },

  setDbUserDisabled: {
    method: 'POST',
    access: 'settings.manage',
    description: 'Enable or disable a DB-auth user.',
    input: setUserDisabledInput,
    output: okOutput,
    run: async (
      input: z.infer<typeof setUserDisabledInput>,
      ctx: CmsOpContext,
    ) => {
      const ok = await setDbUserDisabled(input.id, input.disabled)
      if (ok)
        await recordAdminAudit({
          action: input.disabled ? 'auth.user.disabled' : 'auth.user.enabled',
          target: input.id,
          session: ctx.session,
        })
      return { ok }
    },
  },

  listComments: {
    method: 'GET',
    access: 'content.read',
    description: 'List the editorial comments on a document (admin).',
    input: listCommentsInput,
    run: async (
      input: z.infer<typeof listCommentsInput>,
      ctx: CmsOpContext,
    ) => {
      assertReadable(editing(ctx), input.collection)
      return listComments(input.collection, input.id, ctx.session)
    },
  },

  resolveComment: {
    method: 'POST',
    access: 'content.read',
    description:
      'Resolve or reopen an editorial comment. The author or a reviewer only.',
    input: resolveCommentInput,
    run: async (
      input: z.infer<typeof resolveCommentInput>,
      ctx: CmsOpContext,
    ) =>
      resolveComment(input.id, {
        session: ctx.session,
        ...(input.resolved !== undefined ? { resolved: input.resolved } : {}),
      }),
  },

  deleteComment: {
    method: 'POST',
    access: 'content.read',
    description: 'Delete an editorial comment. The author or a reviewer only.',
    input: deleteCommentInput,
    output: okOutput,
    run: async (
      input: z.infer<typeof deleteCommentInput>,
      ctx: CmsOpContext,
    ) => ({ ok: await deleteComment(input.id, { session: ctx.session }) }),
  },

  listActivityLog: {
    method: 'GET',
    access: 'settings.manage',
    description:
      'Read-only audit/activity log: review decisions and admin actions (API-key management, settings changes). Admin-gated; never includes secrets.',
    input: listActivityLogInput,
    run: async (input: z.infer<typeof listActivityLogInput>) => {
      const entries = await listAudit({
        limit: input.limit,
        offset: input.offset,
      })
      return { entries }
    },
  },

  ...mediaOps,
  // oxlint-disable-next-line no-explicit-any -- registry is intentionally heterogenous; per-op types are preserved via typeof ops
} satisfies Record<string, CmsOperation<any, any>>

/** The built-in admin, public, and media operations, with their static types. */
export const ops = _ops

export type CmsOpName = keyof typeof ops

/** A registered operation as every transport sees it. */
export interface ResolvedOp extends CmsOperation {
  name: string
  /** `builtin` admin/media op, built-in `agent` tool, or an `app` op from `defineCms({ ops })`. */
  source: 'builtin' | 'agent' | 'app'
  agent?: { kind: 'read' | 'write' }
}

/**
 * Every operation the CMS serves, keyed by name: the built-ins, the agent
 * tools (`list_documents`, `create_document`, …), and the app's own ops.
 * Throws when an app op reuses a taken name.
 */
export function allOps(): Record<string, ResolvedOp> {
  const out: Record<string, ResolvedOp> = {}
  for (const [name, op] of Object.entries(_ops)) {
    out[name] = { ...(op as CmsOperation), name, source: 'builtin' }
  }
  for (const op of agentOps()) {
    if (Object.hasOwn(out, op.name)) {
      throw new Error(`Duplicate CMS operation name: "${op.name}".`)
    }
    out[op.name] = {
      ...op,
      method: op.method ?? 'POST',
      source:
        op.agent && opSchemas.some((s) => s.name === op.name) ? 'agent' : 'app',
    }
  }
  for (const op of configuredOps()) {
    if (op.agent) continue
    if (Object.hasOwn(out, op.name)) {
      throw new Error(`Duplicate CMS operation name: "${op.name}".`)
    }
    out[op.name] = { ...op, method: op.method ?? 'POST', source: 'app' }
  }
  return out
}

/** One operation by name, or `undefined`. */
export function findOp(name: string): ResolvedOp | undefined {
  const all = allOps()
  return Object.hasOwn(all, name) ? all[name] : undefined
}

async function runResolved(
  op: ResolvedOp,
  input: unknown,
  ctx: CmsContext,
): Promise<unknown> {
  assertTrustedOrigin(ctx.request)
  const access = ctx.access ?? (await requestAccessContext(ctx.request))
  const session = access.session
  if (!session || access.scope) {
    throw new CmsError(
      'Operations run as a session: build the context with accessContext({ session }).',
      'BAD_REQUEST',
    )
  }
  if (op.access !== 'public') await requirePermission(op.access, session)
  if (op.access === 'agent.use') await rateLimit('ai', ctx.request, session)
  const actor = ctx.actor ?? 'human'
  return op.agent
    ? runOp(op.name, input, actor, access)
    : op.run(input, { request: ctx.request, session, actor, access })
}

/**
 * Run a built-in operation the way every transport must: take the caller's
 * access context (or build it from the request), enforce the op's declared
 * access, and run the op with that context. `input` must already match the
 * op's schema.
 */
export async function invokeOp<N extends CmsOpName>(
  name: N,
  input: z.output<(typeof ops)[N]['input']>,
  ctx: CmsContext = {},
): Promise<OpOutput<N>> {
  const op: ResolvedOp = {
    ...(ops[name] as CmsOperation),
    name,
    source: 'builtin',
  }
  return runResolved(op, input, ctx) as Promise<OpOutput<N>>
}

/**
 * Run any registered operation by name (built-in, agent tool, or app op),
 * validating `input` against its schema first.
 */
export async function invokeAnyOp(
  name: string,
  input: unknown,
  ctx: CmsContext = {},
): Promise<unknown> {
  const op = findOp(name)
  if (!op) throw new CmsError(`Unknown operation: ${name}`, 'NOT_FOUND')
  const parsed = await validateWithStandardSchema(op.input, input ?? {})
  return runResolved(op, parsed, ctx)
}

export type OpInput<N extends CmsOpName> = z.input<(typeof ops)[N]['input']>

export type OpOutput<N extends CmsOpName> = Awaited<
  ReturnType<(typeof ops)[N]['run']>
>

// --- Agent system prompts (built lazily; they read the app's config) --------

function fieldDescriptionSuffix(field: { description?: string }): string {
  return field.description ? ` (${field.description})` : ''
}

function collectionsBrief(ctx: CmsOpContext): string {
  return Object.values(getCmsConfig().collections)
    .filter((c) => canReadCollection(ctx.access, c.name))
    .map(
      (c) =>
        `- ${c.name} ("${c.label}"): fields ${c.fields
          .map(
            (f) =>
              `${f.name}:${f.type}${f.fields ? ` children=${JSON.stringify(f.fields)}` : ''}${fieldDescriptionSuffix(f as { description?: string })}`,
          )
          .join(', ')}`,
    )
    .join('\n')
}

function blocksBrief(): string {
  return blockTypes()
    .map(
      (b) =>
        `  - { "_type": "${b.type}", ${b.fields
          .map(
            (f) =>
              `"${f.name}": <${f.type}${fieldDescriptionSuffix(f as { description?: string })}>`,
          )
          .join(', ')} }`,
    )
    .join('\n')
}

const contentAgentSystem = (ctx: CmsOpContext) =>
  `You are the content agent for a CMS. You help create and edit content by ` +
  `calling tools. Collections and their fields:\n` +
  `${collectionsBrief(ctx)}\n\n` +
  `A page's "blocks" field is an ordered array of typed blocks. Available blocks:\n` +
  `${blocksBrief()}\n\n` +
  `Rules:\n` +
  `- Answer data questions by calling search_documents with filters, sort, limit and offset. Use its total for counts. Read actual records; do not invent query results. Arrays use the configured nested fields, not strings.\n` +
  `- To create content, call create_document with a url-safe id and every field.\n` +
  `- To edit, call get_document first, then update_document with its COMPLETE doc, updated.\n` +
  `- For a page, compose "blocks" as an array, e.g. a hero then a few richText blocks. ` +
  `Use markdown in richText. Start most pages with a hero.\n` +
  `- Every record write you make is STAGED for human approval in the review queue; it is ` +
  `not published until a person approves it. Tell the user what you staged and that ` +
  `it is awaiting approval.\n` +
  `- Image fields hold URL paths; leave them empty ("") unless given a URL. ` +
  `Never invent image URLs — a human adds images in the editor.\n` +
  `- Write real, specific copy — never lorem ipsum or placeholders.\n` +
  `- Be concise. After acting, summarize what you staged in one or two sentences.`

async function executeAgentChat(
  input: z.infer<typeof agentChatInput>,
  ctx: CmsOpContext,
): Promise<{ reply: string; toolResults?: Array<CmsToolResult> }> {
  const aiCfg = getCmsConfig().ai
  const agentName = input.agent
  const namedCfg = agentName ? aiCfg?.agents?.[agentName] : undefined
  if (agentName && !namedCfg) {
    throw new CmsError(`Unknown agent: "${agentName}"`, 'NOT_FOUND')
  }

  const actor = namedCfg?.actor ?? agentName ?? 'content-agent'
  const loopMax = namedCfg?.maxIterations ?? 10
  const toolset = namedCfg?.toolset ?? 'all'

  const adapter = await requireTextAdapter(
    agentName ? `The "${agentName}" agent` : 'The content agent',
  )
  const { chat, maxIterations } = await loadTanstackAi()
  const toolResults: Array<CmsToolResult> = []

  let systemPrompts: Array<string>
  if (namedCfg) {
    const custom =
      typeof namedCfg.instructions === 'function'
        ? await namedCfg.instructions(ctx)
        : namedCfg.instructions
    systemPrompts = [
      ...(namedCfg.extendDefaultInstructions ? [contentAgentSystem(ctx)] : []),
      ...(custom ? [custom] : []),
    ]
    if (systemPrompts.length === 0) {
      systemPrompts = [contentAgentSystem(ctx)]
    }
  } else {
    const instructions = aiCfg?.agentInstructions
    const extra =
      typeof instructions === 'function'
        ? await instructions(ctx)
        : instructions
    systemPrompts = [contentAgentSystem(ctx), ...(extra ? [extra] : [])]
  }

  const builtInTools =
    toolset === 'none'
      ? []
      : await cmsTools(actor, {
          access: agentContext(ctx.access, actor),
          authorizedOnly: true,
          readOnly: toolset === 'read',
          onResult: (result) => {
            toolResults.push(result)
          },
        })
  const extraToolsRaw = (
    namedCfg?.tools ? await namedCfg.tools(ctx) : []
  ) as Array<Record<string, unknown>>
  const extraTools = extraToolsRaw.map((tool) => {
    // oxlint-disable-line eslint-js/no-restricted-syntax -- each mapped tool is shape-validated below before use; the trailing cast only re-narrows to the builtInTools tuple type.
    if (
      !tool ||
      typeof tool !== 'object' ||
      typeof tool.execute !== 'function'
    ) {
      return tool
    }
    const origExecute = tool.execute as (
      ...args: Array<unknown>
    ) => Promise<unknown>
    const toolName = typeof tool.name === 'string' ? tool.name : 'extra_tool'
    return {
      ...tool,
      execute: async (...args: Array<unknown>) => {
        try {
          const res = await origExecute(...args)
          try {
            toolResults.push({
              name: toolName,
              kind: 'read',
              status: 'success',
              result: JSON.parse(JSON.stringify(res ?? null)),
            })
          } catch {
            /* observer never breaks tool execution */
          }
          return res
        } catch (err) {
          try {
            toolResults.push({
              name: toolName,
              kind: 'read',
              status: 'error',
              result: err instanceof Error ? err.message : String(err),
            })
          } catch {
            /* observer never breaks tool execution */
          }
          throw err
        }
      },
    }
  }) as unknown as typeof builtInTools

  let reply: string
  try {
    const result = await chat({
      adapter,
      tools: [...builtInTools, ...extraTools],
      systemPrompts,
      agentLoopStrategy: maxIterations(loopMax),
      messages: input.messages,
      stream: false,
    })
    reply = result.text
  } catch {
    // Provider errors may contain credentials. Preserve proposal receipts
    // without returning the SDK's raw error message to the browser.
    if (
      toolResults.some(
        (tool) => tool.kind === 'write' && tool.status === 'success',
      )
    ) {
      reply =
        'Changes were proposed before the model stopped responding. Review the proposal cards or the review queue before retrying.'
    } else {
      throw new CmsError(
        'The AI provider could not complete this request. Check its configuration or try again later.',
        'INTERNAL',
      )
    }
  }
  return { reply, ...(input.includeToolResults ? { toolResults } : {}) }
}

/**
 * Run a named agent (`defineCms({ ai: { agents } })`) or the default content
 * agent (`name` undefined) from server code (e.g. an event handler) without an
 * HTTP hop. The agent acts as `options.access` (an `accessContext`, or a
 * `systemContext` for a trusted job), else `options.session`, else a local
 * admin session; its tools enforce that context's access and stage writes.
 */
export async function runAgent(
  name: string | undefined,
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  options?: {
    access?: AccessContext
    session?: CmsSession
    includeToolResults?: boolean
  },
): Promise<{ reply: string; toolResults?: Array<CmsToolResult> }> {
  const session =
    options?.access?.session ?? options?.session ?? DEFAULT_UNCONFIGURED_SESSION
  const access = options?.access ?? accessContext({ session, mode: 'edit' })
  const actor =
    (name ? getCmsConfig().ai?.agents?.[name]?.actor : undefined) ??
    name ??
    'content-agent'
  return executeAgentChat(
    {
      ...(name ? { agent: name } : {}),
      messages,
      includeToolResults: options?.includeToolResults,
    },
    { session, actor, access },
  )
}

/**
 * The context an agent's tools act with: the caller's session as the named
 * agent actor, in the caller's mode. A trusted context is used as it is.
 */
function agentContext(access: AccessContext, actor: string): AccessContext {
  if (!access.session) return access
  return accessContext({
    session: access.session,
    mode: access.mode,
    agent: agentActorName(actor, access.session),
  })
}

/**
 * The public site's read: published documents for everyone, whatever the
 * collection's read rule, and drafts only when `liveOnly` is false.
 */
function siteRead(ctx: CmsOpContext, liveOnly: boolean): AccessContext {
  return accessContext({
    session: ctx.session,
    mode: liveOnly ? 'live' : ctx.access.mode,
    publicRead: true,
  })
}

/**
 * The context `get` and `list` read with over a transport: the site's read,
 * live unless the caller asked for more and may read `collection` (any
 * content, without one) beyond what's published.
 */
function readerContext(ctx: CmsOpContext, collection?: string): AccessContext {
  return siteRead(
    ctx,
    ctx.access.mode === 'live' ||
      !(collection
        ? canReadCollection(editing(ctx), collection)
        : hasPermission(ctx.session, 'content.read')),
  )
}

/** A canonical read verb from the registry. */
function readVerb(name: ReadVerbName) {
  const verb = readVerbs.find((v) => v.name === name)
  if (!verb) throw new Error(`Unknown read verb: ${name}`)
  return verb
}

const onPageSystem = () =>
  `You edit the blocks of a CMS page in place. Given the current blocks and an ` +
  `instruction, return the COMPLETE updated blocks array. Keep blocks the ` +
  `instruction doesn't touch unchanged, preserve their order unless asked, and ` +
  `write real copy. Available block types:\n` +
  `${blocksBrief()}\n` +
  `Image fields are URLs — leave them as given, don't invent them.`

function resolveBlocksField(
  collectionName: string,
  explicitField?: string,
): string {
  if (explicitField) return explicitField
  const col = getCmsConfig().collections[collectionName]
  const found = col?.fields.find((f) => f.type === 'blocks')
  return found?.name ?? 'blocks'
}
