/**
 * Server-side handlers for the CMS operations declared in `../ops`.
 *
 * `runOp(name, input, actor)` is the one place every agent surface funnels
 * through — the content agent, the HTTP MCP server, and the `/api/cms` RPC
 * (WebMCP). `actor` is recorded on staged writes so the review queue and audit
 * trail show who proposed each change.
 *
 * Server-only.
 */
import { CmsError } from '../errors'
import { configuredOps, opSchemas } from '../ops'
import { getCmsConfig } from '../config'
import { canAccessCollection } from '../lib/access'
import { accessibleCollections, protectWrite, redactDoc } from './access'
import {
  assertCollectionAccess,
  currentSession,
  requirePermission,
  resolveSession,
} from './auth'
import * as store from './store'
import type { CollectionAction, Permission } from '../lib/access'
import type { CmsSession } from '../lib/auth'
import type { CmsOpDefinition } from '../ops'
import type { Doc } from '../schema'

async function readOrPending(collection: string, id: string) {
  const doc = (await store.readDocumentWithPending(collection, id)).doc
  if (!doc) {
    throw new CmsError(
      `No ${collection} document with id "${id}".`,
      'NOT_FOUND',
    )
  }
  return doc
}

function staged(pending: store.Pending, status: string) {
  return { staged: true, pendingId: pending.id, status }
}

const QUEUED = 'Staged for human approval in the review queue.'

/**
 * Agent tools that need more than `content.write`, mirroring the human ops:
 * proposing a delete needs delete rights, proposing an unpublish needs publish rights.
 */
const TOOL_ACCESS: Record<
  string,
  { permission: Permission; action: CollectionAction }
> = {
  create_document: { permission: 'content.write', action: 'create' },
  update_document: { permission: 'content.write', action: 'update' },
  delete_document: { permission: 'content.delete', action: 'delete' },
  restore_document: { permission: 'content.delete', action: 'delete' },
  unpublish_document: { permission: 'content.publish', action: 'publish' },
  // Anyone who can read a document can comment on it.
  add_comment: { permission: 'content.read', action: 'read' },
  list_comments: { permission: 'content.read', action: 'read' },
}

/** The built-in agent tools as operations, so every transport can serve them. */
const builtInAgentOps: ReadonlyArray<CmsOpDefinition> = opSchemas.map(
  (schema) => ({
    name: schema.name,
    method: schema.kind === 'read' ? 'GET' : 'POST',
    access:
      TOOL_ACCESS[schema.name]?.permission ??
      (schema.kind === 'write' ? 'content.write' : 'content.read'),
    description: schema.description,
    input: schema.inputSchema,
    agent: { kind: schema.kind },
    run: (input, ctx) =>
      dispatch(schema.name, input, ctx.actor, currentSession()),
  }),
)

/** Every agent tool as an operation: the built-ins plus app ops marked `agent`. */
export function agentOps(): Array<CmsOpDefinition> {
  return [...builtInAgentOps, ...configuredOps().filter((op) => op.agent)]
}

/**
 * Run an agent operation. When a session is bound (`runWithSession`, which
 * every transport does), the op's permission and collection access are
 * enforced, unwritable fields are preserved, and unreadable fields are
 * redacted.
 */
export async function runOp(
  name: string,
  input: unknown,
  actor: string,
): Promise<unknown> {
  const op = agentOps().find((o) => o.name === name)
  if (!op) throw new CmsError(`Unknown operation: ${name}`, 'NOT_FOUND')
  const parsed = op.input.safeParse(input ?? {})
  if (!parsed.success) {
    throw new CmsError('Invalid input.', 'BAD_REQUEST', {
      issues: parsed.error.issues,
    })
  }
  const data = parsed.data as { collection?: unknown } | undefined
  const kind = op.agent?.kind ?? 'read'
  const session = currentSession()
  if (session) {
    if (op.access !== 'public') await requirePermission(op.access, session)
    if (typeof data?.collection === 'string') {
      const ref = data as { collection: string; id?: string; doc?: Doc }
      const existing = ref.id
        ? ((await store.readDocument(ref.collection, ref.id)) ??
          (await store.readDocumentWithPending(ref.collection, ref.id)).doc)
        : undefined
      assertCollectionAccess(
        session,
        data.collection,
        name === 'create_document' && existing
          ? 'update'
          : (TOOL_ACCESS[name]?.action ??
              (kind === 'write' ? 'update' : 'read')),
        ref.id ? (existing ?? ref.doc ?? null) : undefined,
      )
    }
  }
  return op.run(data, {
    session: session ?? (await resolveSession()),
    actor,
  })
}

function visible(session: CmsSession | undefined) {
  return session ? accessibleCollections(session, 'read') : undefined
}

function redact<T extends Doc | null | undefined>(
  session: CmsSession | undefined,
  collection: string,
  doc: T,
): T {
  return session ? redactDoc(collection, doc, session) : doc
}

async function dispatch(
  name: string,
  // oxlint-disable-next-line no-explicit-any -- see runOp
  input: any,
  actor: string,
  session: CmsSession | undefined,
): Promise<unknown> {
  switch (name) {
    case 'list_collections': {
      const allowed = visible(session)
      const all = store.listCollectionsMeta()
      return allowed ? all.filter((c) => allowed.includes(c.name)) : all
    }

    case 'list_documents':
      return store.listDocuments(input?.collection, {
        locale: input?.locale,
        limit: input?.limit,
        offset: input?.offset,
        collections: visible(session),
        session,
      })

    case 'read_document':
      return redact(
        session,
        input.collection,
        await readOrPending(input.collection, input.id),
      )

    case 'create_document': {
      const doc = session
        ? protectWrite(input.collection, input.doc ?? {}, null, session)
        : input.doc
      const pending = await store.stageWrite({
        collection: input.collection,
        docId: input.id,
        type: 'create',
        doc,
        actor,
        instruction: input.instruction,
      })
      return {
        ...staged(pending, QUEUED),
        resultingDocument: redact(session, input.collection, pending.after),
      }
    }

    case 'update_document': {
      const existing = await readOrPending(input.collection, input.id)
      const merged = { ...existing, ...input.doc }
      const pending = await store.stageWrite({
        collection: input.collection,
        docId: input.id,
        type: 'update',
        doc: session
          ? protectWrite(input.collection, merged, existing, session)
          : merged,
        actor,
        instruction: input.instruction,
      })
      return {
        ...staged(pending, QUEUED),
        resultingDocument: redact(session, input.collection, pending.after),
      }
    }

    case 'delete_document': {
      const pending = (await store.deleteDocument(input.collection, input.id, {
        actor,
        stage: true,
        instruction: input.instruction,
      })) as store.Pending
      return staged(
        pending,
        'Deletion staged for human approval in the review queue.',
      )
    }

    case 'restore_document': {
      const pending = (await store.restoreDocument(
        input.collection,
        input.id,
        { actor, stage: true, instruction: input.instruction },
      )) as store.Pending
      return {
        ...staged(
          pending,
          'Restore staged for human approval in the review queue.',
        ),
        resultingDocument: redact(session, input.collection, pending.after),
      }
    }

    case 'unpublish_document': {
      const pending = (await store.unpublishDocument(
        input.collection,
        input.id,
        {
          actor,
          stage: true,
          instruction: input.instruction,
        },
      )) as store.Pending
      return staged(
        pending,
        'Unpublish staged for human approval in the review queue.',
      )
    }

    case 'search_documents': {
      const result = await store.queryDocuments({
        collection: input?.collection,
        collections: visible(session),
        query: input?.query,
        locale: input?.locale,
        publishedOnly: input?.publishedOnly,
        where: input?.where,
        sort: input?.sort,
        limit: input?.limit,
        offset: input?.offset,
        cursor: input?.cursor,
        ...(session ? { session } : {}),
      })
      if (!session) return result
      const redacted = result.items.map((i) => ({
        ...i,
        doc: redactDoc(i.collection, i.doc, session),
      }))
      // Full-text search matches the entire stored document, including fields
      // this session may not read. Returning (or counting) a document that
      // matched only on a redacted field leaks its hidden content via
      // match/no-match inference. Keep only documents whose *redacted* form
      // still contains the term, and never report more matches than survive.
      const searchTerm = input?.query?.trim()
      if (!searchTerm) return { ...result, items: redacted }
      const needle = searchTerm.toLowerCase()
      const visibleItems = redacted.filter((i) =>
        `${i.title ?? ''}\n${JSON.stringify(i.doc)}`
          .toLowerCase()
          .includes(needle),
      )
      return {
        ...result,
        items: visibleItems,
        total: result.total,
      }
    }

    case 'list_revisions': {
      const revisions = await store.listRevisions(input.collection, input.id)
      return session
        ? revisions
            .filter((r) =>
              canAccessCollection(
                session,
                getCmsConfig().collections[input.collection],
                'read',
                r.doc,
              ),
            )
            .map((r) => ({
              ...r,
              doc: redactDoc(input.collection, r.doc, session),
            }))
        : revisions
    }

    case 'restore_revision': {
      const pending = (await store.restoreRevision(
        input.collection,
        input.id,
        input.revision,
        { actor, stage: true, ...(session ? { session } : {}) },
      )) as store.Pending
      return {
        ...staged(
          pending,
          'Revision restore staged for human approval in the review queue.',
        ),
        resultingDocument: redact(session, input.collection, pending.after),
      }
    }

    case 'schedule_document': {
      const pending = (await store.scheduleDocument(
        input.collection,
        input.id,
        input.publishAt ?? '',
        { actor, stage: true },
      )) as store.Pending
      return staged(
        pending,
        'Schedule change staged for human approval in the review queue.',
      )
    }

    case 'list_translations':
      return store.listTranslations(input.collection, input.id, session)

    case 'assign_document': {
      const doc = await store.assignDocument({
        collection: input.collection,
        docId: input.id,
        assignee: input.assignee ?? '',
        ...(session?.user ? {} : { actor }),
        ...(session ? { session } : {}),
      })
      return { ok: true, assignee: input.assignee || null, document: doc }
    }

    case 'list_comments':
      return store.listComments(input.collection, input.id, session)

    case 'add_comment': {
      // The author is the session user when there is one; fall back to the
      // transport actor (e.g. `api`, `mcp`) for an unauthenticated caller.
      const comment = await store.addComment({
        collection: input.collection,
        docId: input.id,
        body: input.body,
        fieldPath: input.fieldPath ?? null,
        parentId: input.parentId ?? null,
        ...(session?.user ? {} : { author: actor }),
        ...(session ? { session } : {}),
      })
      return comment
    }

    default:
      throw new CmsError(`Unknown operation: ${name}`, 'NOT_FOUND')
  }
}
