/**
 * The review gate: staging writes, drafts, approving and rejecting
 * pending changes, and the audit log. Each door is an action the
 * collection's document state strategy decides.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { CmsError } from '../../errors'
import { getStorage } from '../storage'
import { accessContext, systemContext } from '../access-context'
import {
  assertExpectedRevision,
  assertSingletonSlot,
  checkFieldRules,
  requireWritableCollection,
} from './internal'
import { readCommittedAs } from './read'
import { executeStrategyWrite, prepareStagedChange } from './document-state'
import type { CmsSession } from '../../lib/auth'
import type { PendingSource, StorageOps, WriteType } from '../../storage/types'
import type { AccessContext } from '../../lib/access-context'
import type { IncomingChange, StrategyOutcome } from './document-state'
import type { AuditEntry, Pending } from './internal'

const STAGE_BEFORE_READ = systemContext('saveDraft: the committed document')

export interface StageWriteArgs {
  collection: string
  docId: string
  type: WriteType
  doc: Record<string, unknown>
  actor: string
  instruction?: string
  source?: PendingSource
  expectedRevision?: number
  expectedPendingVersion?: number
  /**
   * Who is writing. Defaults to an agent context for `source: 'agent'`
   * (the default) and a system context for author saves and drafts.
   */
  ctx?: AccessContext
}

function stageContext(args: StageWriteArgs, source: PendingSource) {
  if (args.ctx) return args.ctx
  // No explicit context: stage under a labelled trusted context. The sessionless
  // agent context was removed (D4); attribution stays with `args.actor`, and the
  // agent tool path passes its own agent-narrowed context via `ctx`.
  return systemContext(`${source} write by ${args.actor}`)
}

/**
 * Stage a write as the strategy's `submit` (or `draft`) action and return
 * the decision's outcome: the change set it staged, and the committed
 * document when the strategy committed it at once (auto-approval, `direct`).
 */
export async function submitWrite(
  args: StageWriteArgs,
): Promise<StrategyOutcome & { change: IncomingChange }> {
  const collection = requireWritableCollection(args.collection)
  const source = args.source ?? 'agent'
  const incoming = await prepareStagedChange(collection, args.docId, args.doc, {
    delete: args.type === 'delete',
    actor: args.actor,
  })
  const outcome = await executeStrategyWrite({
    ctx: stageContext(args, source),
    by: args.actor,
    collection: args.collection,
    docId: args.docId,
    action: { type: source === 'draft' ? 'draft' : 'submit' },
    incoming,
    source,
    ...(args.instruction ? { instruction: args.instruction } : {}),
    approvedBy: 'auto-approve',
    async precondition(tx, readLive) {
      const live = await readLive()
      assertExpectedRevision(
        live?.doc ?? null,
        args.expectedRevision ?? incoming.baseRevision ?? 0,
      )
      if (!live) await assertSingletonSlot(tx, collection, args.docId)
      if (incoming.type !== 'delete')
        await checkFieldRules(tx, collection, args.docId, incoming.doc, {
          validators: false,
        })
      const latest = await tx.getPendingFor(args.collection, args.docId)
      if (
        args.expectedPendingVersion !== undefined &&
        args.expectedPendingVersion !== (latest?.version ?? 0)
      )
        throw new CmsError(
          'The pending document changed. Reload it before saving.',
          'CONFLICT',
        )
    },
  })
  return { ...outcome, change: incoming }
}

/**
 * Validate and stage a write in the review queue. Nothing touches committed
 * documents until someone approves. A second staged write for the same
 * document coalesces into the existing pending entry.
 */
export async function stageWrite(args: StageWriteArgs): Promise<Pending> {
  return stagedPending(args, await submitWrite(args))
}

/**
 * The change set a submit staged, or, when the strategy committed it without
 * staging (`direct`), one describing the change the way a staged-and-approved
 * one reads.
 */
function stagedPending(
  args: Pick<
    StageWriteArgs,
    'collection' | 'docId' | 'actor' | 'instruction' | 'source'
  >,
  outcome: StrategyOutcome & { change: IncomingChange },
): Pending {
  const pending = outcome.pending
  if (pending)
    return outcome.committed
      ? { ...pending, after: outcome.committed }
      : pending
  if (!outcome.committed && !outcome.deleted)
    throw new CmsError('The write was not staged.', 'CONFLICT', {
      effects: outcome.effects,
    })
  return {
    id: randomUUID(),
    version: 1,
    collection: args.collection,
    docId: args.docId,
    type: outcome.change.type,
    before: outcome.change.before ?? null,
    after: outcome.committed ?? outcome.change.doc,
    actor: args.actor,
    ...(args.instruction ? { instruction: args.instruction } : {}),
    createdAt: new Date().toISOString(),
    source: args.source ?? 'agent',
    ...(outcome.change.baseRevision === undefined
      ? {}
      : { baseRevision: outcome.change.baseRevision }),
  }
}

export async function listPending(options?: {
  limit?: number
  offset?: number
}): Promise<Array<Pending>> {
  const storage = await getStorage()
  return storage.listPending(options)
}

export async function getPending(pendingId: string): Promise<Pending | null> {
  const storage = await getStorage()
  return storage.getPending(pendingId)
}

export interface ApproveOptions {
  publish?: boolean
  /** Who approved (recorded on the audit entry). Defaults to the proposer. */
  approver?: string
  /**
   * Approve even if the live document changed after the proposal was staged,
   * overwriting those changes. Without it, a stale proposal is a `CONFLICT`.
   */
  force?: boolean
  forceDelete?: boolean
  expectedVersion?: number
  session?: CmsSession
  /** Who is approving. Defaults to the session's context, else a system one. */
  ctx?: AccessContext
}

async function assertPendingCurrent(
  tx: StorageOps,
  pending: Pending,
  force: boolean | undefined,
): Promise<void> {
  const current = await tx.getPending(pending.id)
  if (!current || (current.version ?? 0) !== (pending.version ?? 0)) {
    throw new CmsError(
      'This proposal was decided or changed. Reload the review queue.',
      'CONFLICT',
    )
  }
  if (force) return
  const live = await tx.getDocument(pending.collection, pending.docId)
  const actual =
    typeof live?.doc._revision === 'number' ? live.doc._revision : 0
  const base = pending.baseRevision ?? 0
  if (actual !== base) {
    throw new CmsError(
      `${pending.collection}/${pending.docId} changed after this proposal was staged (proposed against revision ${base}, now at revision ${actual}). Reject it, or approve with force to overwrite the newer version.`,
      'CONFLICT',
      { baseRevision: base, actualRevision: actual },
    )
  }
}

async function requirePending(
  pendingId: string,
  expectedVersion: number | undefined,
): Promise<Pending> {
  const storage = await getStorage()
  const pending = await storage.getPending(pendingId)
  if (!pending) {
    throw new CmsError(`Unknown pending change: ${pendingId}`, 'NOT_FOUND')
  }
  if (
    expectedVersion !== undefined &&
    expectedVersion !== (pending.version ?? 0)
  )
    throw new CmsError(
      'This proposal changed. Reload the review queue.',
      'CONFLICT',
    )
  return pending
}

function deciderContext(
  ctx: AccessContext | undefined,
  session: CmsSession | undefined,
  reason: string,
): AccessContext {
  if (ctx) return ctx
  return session
    ? accessContext({ session, mode: 'edit' })
    : systemContext(reason)
}

/**
 * Commit a staged change as the strategy's `approve` action: writes the
 * document, a revision, and an audit entry. Events name the approver as the
 * actor and the proposer as the author.
 */
export async function approve(
  pendingId: string,
  options?: ApproveOptions,
): Promise<Pending> {
  const pending = await requirePending(pendingId, options?.expectedVersion)
  const storage = await getStorage()
  await assertPendingCurrent(storage, pending, options?.force)
  const approver = options?.approver
  const existingRow = await storage.getDocument(
    pending.collection,
    pending.docId,
  )
  const outcome = await executeStrategyWrite({
    ctx: deciderContext(options?.ctx, options?.session, 'approve'),
    by: approver ?? pending.actor,
    collection: pending.collection,
    docId: pending.docId,
    action: {
      type: 'approve',
      ...(typeof options?.publish === 'boolean'
        ? { input: { publish: options.publish } }
        : {}),
    },
    pending,
    author: pending.actor,
    auditActor: approver
      ? `${pending.actor} (approved by ${approver})`
      : pending.actor,
    eventActor: approver ?? pending.actor,
    ...(options?.session ? { session: options.session } : {}),
    ...(options?.forceDelete ? { forceDelete: true } : {}),
    ...(options?.force && pending.type !== 'delete'
      ? {
          expectedRevision:
            typeof existingRow?.doc._revision === 'number'
              ? existingRow.doc._revision
              : 0,
        }
      : {}),
    async precondition(tx) {
      await assertPendingCurrent(tx, pending, options?.force)
    },
  })
  return outcome.committed ? { ...pending, after: outcome.committed } : pending
}

/**
 * Save changes to a published document without touching the live version.
 * The draft is a pending change with source `draft`; publish it by
 * committing (`commitDocument`), or throw it away with `discardDraft`.
 */
export async function saveDraft(
  collectionName: string,
  id: string,
  doc: Record<string, unknown>,
  options?: {
    actor?: string
    expectedRevision?: number
    expectedPendingVersion?: number
    summary?: string
    ctx?: AccessContext
  },
): Promise<Pending> {
  const live = await readCommittedAs(STAGE_BEFORE_READ, collectionName, id)
  assertExpectedRevision(live, options?.expectedRevision)
  return stageWrite({
    collection: collectionName,
    docId: id,
    type: live ? 'update' : 'create',
    doc,
    actor: options?.actor ?? 'human',
    source: 'draft',
    instruction: options?.summary,
    expectedRevision: options?.expectedRevision,
    expectedPendingVersion: options?.expectedPendingVersion,
    ...(options?.ctx ? { ctx: options.ctx } : {}),
  })
}

function assertVersion(pending: Pending) {
  return async (tx: StorageOps): Promise<void> => {
    const current = await tx.getPending(pending.id)
    if (!current || (current.version ?? 0) !== (pending.version ?? 0)) {
      throw new CmsError(
        'This proposal was decided or changed. Reload the review queue.',
        'CONFLICT',
      )
    }
  }
}

/**
 * Throw away a document's draft as the strategy's `discard` action (audited
 * as `discarded`; no review event). Returns false when there is none.
 */
export async function discardDraft(
  collectionName: string,
  id: string,
  options?: { actor?: string; ctx?: AccessContext },
): Promise<boolean> {
  const storage = await getStorage()
  const pending = await storage.getPendingFor(collectionName, id)
  if (!pending || pending.source !== 'draft') return false
  const by = options?.actor ?? pending.actor
  await executeStrategyWrite({
    ctx: options?.ctx ?? systemContext('discard draft'),
    by,
    collection: collectionName,
    docId: id,
    action: { type: 'discard' },
    pending,
    auditActor: options?.actor
      ? `${pending.actor} (discarded by ${options.actor})`
      : pending.actor,
    precondition: assertVersion(pending),
  })
  return true
}

/** Reject a staged change as the strategy's `reject` action. */
export async function reject(
  pendingId: string,
  options?: {
    rejecter?: string
    expectedVersion?: number
    ctx?: AccessContext
  },
): Promise<Pending> {
  const pending = await requirePending(pendingId, options?.expectedVersion)
  const rejectActor = options?.rejecter
    ? `${pending.actor} (rejected by ${options.rejecter})`
    : pending.actor
  await executeStrategyWrite({
    ctx: options?.ctx ?? systemContext('reject'),
    by: options?.rejecter ?? pending.actor,
    collection: pending.collection,
    docId: pending.docId,
    action: { type: 'reject' },
    pending,
    auditActor: rejectActor,
    eventActor: rejectActor,
    precondition: assertVersion(pending),
  })
  return pending
}

export async function listAudit(options?: {
  limit?: number
  offset?: number
}): Promise<Array<AuditEntry>> {
  const storage = await getStorage()
  return storage.listAudit({
    limit: options?.limit ?? 50,
    offset: options?.offset,
  })
}
