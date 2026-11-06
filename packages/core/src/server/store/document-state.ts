/**
 * The document state strategy executor: every write door asks the
 * collection's strategy for a decision, checks it against core's rules, and
 * runs its effects here.
 *
 * Rules core enforces on every decision:
 * 1. Atomic: the effects run in order, in one transaction.
 * 2. A published document's content changes only together with `publish`
 *    (or comes down with `unpublish`).
 * 3. Audit is not an effect: core writes the audit row (actor, action,
 *    outcome), refusals included.
 * 4. Collection hooks run when a change is staged or committed; core emits
 *    `document.*` events from the commit and the publish / unpublish effects.
 * 5. Agents can't cause `publish` / `unpublish` unless the strategy grants it.
 * 6. A decision on an incoming change must stage or commit it.
 * 7. Strategies can't emit `document.*` events.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { getCmsConfig } from '../../config'
import { CmsError } from '../../errors'
import { assetCollectionName, emptyDoc } from '../../schema'
import { actorOf, reviewStrategy, strategyKey } from '../../document-state'
import { protectWrite } from '../access'
import { assertCollectionAccess } from '../auth'
import {
  stampContentVersion,
  upgradeIncomingDoc,
  upgradeStoredDoc,
} from '../content-migrations'
import { emitCmsEvent } from '../events'
import { deleteAssetBlob } from '../media-store'
import { queueNotification } from '../notifications'
import { enqueueDocumentChange, enqueueEvent } from '../outbox'
import { getStorage, notifyStorageCommit } from '../storage'
import {
  applyPostRead,
  assertExpectedRevision,
  assertSingletonSlot,
  checkFieldRules,
  emitCommit,
  recordAudit,
  recordRevision,
  requireWritableCollection,
  runAfterChange,
  runAfterDelete,
  runPreValidate,
  runPostValidate,
  runPreDelete,
  validate,
  writeDocument,
} from './internal'
import { commitDeletion } from './write'
import { systemContext } from '../access-context'
import type { ResolvedCmsConfig } from '../../config'
import type {
  Action,
  ActionDescriptor,
  AnyDocumentStateStrategy,
  ChangeSetView,
  DocView,
  Effect,
  EffectType,
} from '../../document-state'
import type { CmsSession } from '../../lib/auth'
import type { Collection, Doc, JsonValue } from '../../schema'
import type {
  AuditRecord,
  IndexedDocumentRecord,
  PendingSource,
  StorageOps,
  WriteType,
} from '../../storage/types'
import type { AccessContext } from '../../lib/access-context'
import type { Pending } from './internal'

// ---------------------------------------------------------------------------
// Resolving the strategy
// ---------------------------------------------------------------------------

const defaults = new WeakMap<ResolvedCmsConfig, AnyDocumentStateStrategy>()

/**
 * The strategy `collectionName` follows: its own `documentState`, else the
 * app's, else `reviewStrategy` with the app's `review.autoApprove`.
 */
export function documentStateStrategy(
  collectionName: string,
): AnyDocumentStateStrategy {
  const config = getCmsConfig()
  const own = config.collections[collectionName]?.documentState
  if (own) return own
  if (config.documentState) return config.documentState
  let fallback = defaults.get(config)
  if (!fallback) {
    fallback = reviewStrategy({ autoApprove: config.review?.autoApprove })
    defaults.set(config, fallback)
  }
  return fallback
}

// ---------------------------------------------------------------------------
// The document view
// ---------------------------------------------------------------------------

interface LoadedView {
  view: DocView<unknown>
  liveRow: IndexedDocumentRecord | null
  pending: Pending | null
}

function changeSetView(pending: Pending): ChangeSetView<unknown> {
  return {
    id: pending.id,
    version: pending.version ?? 1,
    type: pending.type,
    source: pending.source,
    actor: pending.actor,
    after: pending.after,
    baseRevision: pending.baseRevision ?? null,
    ...(pending.instruction ? { instruction: pending.instruction } : {}),
    workflow: null,
  }
}

async function loadView(
  storage: StorageOps,
  collection: string,
  docId: string,
  pendingOverride?: Pending | null,
): Promise<LoadedView> {
  const liveRow = await storage.getDocument(collection, docId)
  const pending =
    pendingOverride === undefined
      ? await storage.getPendingFor(collection, docId)
      : pendingOverride
  const revision = liveRow?.doc._revision
  return {
    liveRow,
    pending,
    view: {
      collection,
      id: docId,
      live: liveRow
        ? {
            doc: liveRow.doc,
            revision: typeof revision === 'number' ? revision : 0,
            published: liveRow.published,
            publishAt: liveRow.publishAt,
            unpublishAt: liveRow.unpublishAt,
          }
        : null,
      changeSet: pending ? changeSetView(pending) : null,
    },
  }
}

/** The actions `ctx` can take on a document right now, from its strategy. */
export async function availableDocumentActions(
  ctx: AccessContext,
  collection: string,
  docId: string,
): Promise<ReadonlyArray<ActionDescriptor>> {
  const storage = await getStorage()
  const { view } = await loadView(storage, collection, docId)
  return documentStateStrategy(collection).availableActions(ctx, view)
}

/** The strategy's label for a document's current state. */
export async function documentStateLabel(
  collection: string,
  docId: string,
): Promise<string> {
  const storage = await getStorage()
  const { view } = await loadView(storage, collection, docId)
  return documentStateStrategy(collection).label(undefined, view)
}

// ---------------------------------------------------------------------------
// Deciding
// ---------------------------------------------------------------------------

/** Which of core's rules refused a decision (`strategy` = the strategy said no). */
export type RefusalRule =
  | 'strategy'
  | 'effects'
  | 'live-content'
  | 'agent-floor'
  | 'drops-change'
  | 'core-event'

const EFFECT_TYPES = new Set<EffectType>([
  'stage',
  'commit',
  'publish',
  'unpublish',
  'schedule',
  'discard',
  'emit',
])

interface Refusal {
  rule: RefusalRule
  reason: string
}

function checkDecision(
  strategy: AnyDocumentStateStrategy,
  ctx: AccessContext,
  loaded: LoadedView,
  action: Action,
  effects: ReadonlyArray<Effect>,
  change: WriteType | null,
): Refusal | null {
  for (const effect of effects) {
    if (!EFFECT_TYPES.has(effect.type)) {
      return {
        rule: 'effects',
        reason: `Unknown effect "${String(effect.type)}".`,
      }
    }
    if (effect.type === 'emit' && effect.event.startsWith('document.')) {
      return {
        rule: 'core-event',
        reason: `Strategies can't emit "${effect.event}": document.* events are core's.`,
      }
    }
  }
  const has = (type: EffectType) => effects.some((e) => e.type === type)
  if (change !== null && !has('stage') && !has('commit')) {
    return {
      rule: 'drops-change',
      reason: `A "${action.type}" decision must stage or commit the incoming change.`,
    }
  }
  const actor = actorOf(ctx)
  if (
    actor.type === 'agent' &&
    (has('publish') || has('unpublish')) &&
    !strategy.grants?.publish?.includes('agent')
  ) {
    return {
      rule: 'agent-floor',
      reason: `Agents can't publish or unpublish under the "${strategy.id}" strategy.`,
    }
  }
  let staged = false
  let discarded = false
  for (const effect of effects) {
    switch (effect.type) {
      case 'stage':
        if (change === null) {
          return {
            rule: 'effects',
            reason: `"${action.type}" carries no change to stage.`,
          }
        }
        staged = true
        break
      case 'commit':
        if (discarded || (!staged && change === null && !loaded.pending)) {
          return { rule: 'effects', reason: 'There is no change to commit.' }
        }
        break
      case 'discard':
        if (!loaded.pending && !staged) {
          return {
            rule: 'effects',
            reason: 'There is no change set to discard.',
          }
        }
        discarded = true
        break
      case 'publish':
      case 'unpublish':
      case 'schedule':
      case 'emit':
        break
    }
  }
  const committed = committedChange(loaded, effects, change)
  if (
    loaded.view.live?.published &&
    has('commit') &&
    committed !== 'delete' &&
    !has('publish') &&
    !has('unpublish')
  ) {
    return {
      rule: 'live-content',
      reason:
        'A published document changes only through publish: commit without publish (or unpublish) is refused.',
    }
  }
  return null
}

/** The type of change the decision's `commit` applies, if any. */
function committedChange(
  loaded: LoadedView,
  effects: ReadonlyArray<Effect>,
  change: WriteType | null,
): WriteType | null {
  if (!effects.some((e) => e.type === 'commit')) return null
  return change ?? loaded.pending?.type ?? null
}

export interface RefusedDecision {
  collection: string
  docId: string
  by: string
  action: Action
  change: WriteType | null
  rule: RefusalRule
  reason: string
}

/** Audit a refused decision (nothing else changes) and throw it as `FORBIDDEN`. */
export async function refuseDecision(refused: RefusedDecision): Promise<never> {
  const storage = await getStorage()
  await storage.transaction(async (tx) => {
    await recordAudit(tx, {
      collection: refused.collection,
      docId: refused.docId,
      ...(refused.change ? { type: refused.change } : {}),
      actor: refused.by,
      action: refused.action.type,
      decision: 'refused',
      at: new Date().toISOString(),
    })
  })
  throw new CmsError(refused.reason, 'FORBIDDEN', {
    action: refused.action.type,
    rule: refused.rule,
    reason: refused.reason,
  })
}

export interface DecideArgs {
  ctx: AccessContext
  /** Attribution for revisions, audit and events (today's actor strings). */
  by: string
  collection: string
  docId: string
  action: Action
  incoming?: IncomingChange
  /** Act on this change set rather than the document's current one. */
  pending?: Pending
  /** Staging: the source to record and the instruction to keep. */
  source?: PendingSource
  instruction?: string
}

export type DecidedWrite =
  | {
      ok: true
      strategy: AnyDocumentStateStrategy
      loaded: LoadedView
      action: Action
      state: unknown
      effects: ReadonlyArray<Effect>
    }
  | { ok: false; refused: RefusedDecision }

/**
 * Ask the collection's strategy what `args.action` does and check the
 * decision against core's rules. Reads only, through `storage`.
 */
export async function decideStrategyWrite(
  storage: StorageOps,
  args: DecideArgs,
): Promise<DecidedWrite> {
  const strategy = documentStateStrategy(args.collection)
  const loaded = await loadView(
    storage,
    args.collection,
    args.docId,
    args.pending,
  )
  const change = args.incoming?.type ?? null
  const action: Action = {
    ...args.action,
    by: args.by,
    input: {
      ...args.action.input,
      ...(change ? { change } : {}),
      ...(args.source ? { source: args.source } : {}),
      ...(args.instruction ? { instruction: args.instruction } : {}),
    },
    ...(args.incoming && args.action.patch === undefined
      ? { patch: args.incoming.doc }
      : {}),
  }
  const refused = (rule: RefusalRule, reason: string): DecidedWrite => ({
    ok: false,
    refused: {
      collection: args.collection,
      docId: args.docId,
      by: args.by,
      action,
      change: change ?? loaded.pending?.type ?? null,
      rule,
      reason,
    },
  })
  const decision = await strategy.decide(args.ctx, loaded.view, action)
  if ('reject' in decision) return refused('strategy', decision.reject)
  const effects = decision.effects ?? []
  const refusal = checkDecision(
    strategy,
    args.ctx,
    loaded,
    action,
    effects,
    change,
  )
  if (refusal) return refused(refusal.rule, refusal.reason)
  return { ok: true, strategy, loaded, action, state: decision.state, effects }
}

// ---------------------------------------------------------------------------
// Executing
// ---------------------------------------------------------------------------

/** The change an action carries, prepared by the door that received it. */
export interface IncomingChange {
  type: WriteType
  /** Validated; for `delete`, the document being deleted. */
  doc: Doc
  /**
   * The hooks the door already ran: `stage` ran `preValidate` (as staging
   * does), `commit` ran both stages (as a direct save does), `raw` ran none
   * (an import restores documents as they are).
   */
  prepared: 'stage' | 'commit' | 'raw'
  /** The live document as the door read it (hooks applied), for `before`. */
  before?: Doc | null
  /** The live `_revision` the door saw (absent for a new document). */
  baseRevision?: number
}

export interface StrategyWrite extends DecideArgs {
  /** The clock for this write (the scheduler's sweep time). */
  at?: string
  /** Committing: the revision summary. */
  summary?: string
  /** Committing a deletion: delete despite references. */
  forceDelete?: boolean
  /** Committing: check this session's update and publish rights in the transaction. */
  session?: CmsSession
  /** Committing a change set: who wrote it, for the revision (default `by`). */
  author?: string
  /** The audit row's actor (default `by`). */
  auditActor?: string
  /** The outbox and bus events' actor (default `by`). */
  eventActor?: string
  /**
   * When the decision commits the change it stages (an auto-approval), who
   * approved it: the audit reads `<by> (approved by <approvedBy>)` and the
   * events name `approvedBy`, with `by` as the author.
   */
  approvedBy?: string
  /**
   * Runs first in the transaction. Throw to abort; return `false` to skip
   * the decision silently (a scheduled publish that no longer applies).
   * `readLive` reads the live row once; the precondition decides whether
   * that read comes before or after its own (row-lock order on Postgres).
   */
  precondition?: (
    tx: StorageOps,
    readLive: () => Promise<IndexedDocumentRecord | null>,
  ) => Promise<boolean | void>
  /**
   * The live `_revision` (0 for none) the door expects, checked in the
   * transaction after the session's access (a forced approval).
   */
  expectedRevision?: number
}

export interface StrategyOutcome {
  /** `id@version` of the strategy that decided. */
  strategy: string
  state: unknown
  effects: ReadonlyArray<Effect>
  /** The change set this decision staged, decided or discarded. */
  pending: Pending | null
  /** The committed document, when the decision committed one. */
  committed: Doc | null
  /** True when the decision committed a deletion. */
  deleted: boolean
  /** True when the precondition skipped the decision. */
  skipped: boolean
}

/**
 * `doc` with the visibility and schedule the effects give it: `published`
 * follows `publish` / `unpublish` (else stays as live), and `schedule` sets
 * or clears the times.
 */
export function sealVisibility(
  doc: Doc,
  effects: ReadonlyArray<Effect>,
  live: IndexedDocumentRecord | null,
): Doc {
  const has = (type: EffectType) => effects.some((e) => e.type === type)
  const published = has('publish')
    ? true
    : has('unpublish')
      ? false
      : Boolean(live?.published)
  let next: Doc =
    Boolean(doc.published) === published ? doc : { ...doc, published }
  for (const effect of effects) {
    if (effect.type !== 'schedule') continue
    for (const key of ['publishAt', 'unpublishAt'] as const) {
      const value = effect[key]
      if (value === undefined) continue
      if (value === null || value === '') {
        const { [key]: _cleared, ...rest } = next
        next = rest
      } else {
        next = { ...next, [key]: value }
      }
    }
  }
  return next
}

type CommitSource =
  | { from: 'incoming'; doc: Doc; prepared: IncomingChange['prepared'] }
  | { from: 'changeSet'; doc: Doc }
  | { from: 'live'; doc: Doc; summary: string }

async function prepareCommit(
  collection: Collection,
  write: StrategyWrite,
  source: CommitSource,
  effects: ReadonlyArray<Effect>,
  live: IndexedDocumentRecord | null,
  storage: StorageOps,
): Promise<Doc> {
  const actor = write.author ?? write.by
  const operation = live ? 'update' : 'create'
  const id = write.docId
  if (source.from === 'incoming' && source.prepared !== 'stage') {
    return sealVisibility(source.doc, effects, live)
  }
  if (source.from === 'live') {
    let next = sealVisibility(source.doc, effects, live)
    next = validate(
      collection,
      await runPreValidate(collection, next, id, operation, actor),
    )
    await checkFieldRules(storage, collection, id, next)
    next = await runPostValidate(collection, next, id, operation, actor)
    next = sealVisibility(next, effects, live)
    next = { ...next, ...validate(collection, next) }
    await checkFieldRules(storage, collection, id, next)
    return next
  }
  let doc: Doc = sealVisibility(
    await upgradeStoredDoc(write.collection, id, source.doc),
    effects,
    live,
  )
  if (write.session)
    doc = protectWrite(write.collection, doc, live?.doc, write.session)
  doc = await runPostValidate(collection, doc, id, operation, actor)
  doc = sealVisibility(doc, effects, live)
  doc = { ...doc, ...validate(collection, doc) }
  await checkFieldRules(storage, collection, id, doc)
  return doc
}

function auditDecision(
  action: Action,
  effects: ReadonlyArray<Effect>,
): AuditRecord['decision'] | null {
  if (action.type === 'reject') return 'rejected'
  const has = (type: EffectType) => effects.some((e) => e.type === type)
  if (has('commit') || has('publish') || has('unpublish') || has('schedule'))
    return 'approved'
  if (has('discard')) return 'discarded'
  return null
}

/**
 * Ask the collection's strategy what `write.action` does, check the decision
 * against core's rules, and run its effects in one transaction. A refused
 * decision is audited and thrown as `FORBIDDEN`.
 */
export async function executeStrategyWrite(
  write: StrategyWrite,
): Promise<StrategyOutcome> {
  const collection = requireWritableCollection(write.collection)
  const storage = await getStorage()
  const decided = await decideStrategyWrite(storage, write)
  if (!decided.ok) return refuseDecision(decided.refused)
  const { strategy, loaded, action, effects } = decided
  const change = write.incoming?.type ?? null

  const has = (type: EffectType) => effects.some((e) => e.type === type)
  const stagesFirst =
    has('stage') &&
    effects.findIndex((e) => e.type === 'stage') <
      effects.findIndex((e) => e.type === 'commit')
  const commitType = committedChange(loaded, effects, change)
  const writesLive =
    has('commit') || has('publish') || has('unpublish') || has('schedule')
  const { liveRow } = loaded
  const operation: 'create' | 'update' = liveRow ? 'update' : 'create'
  const author = write.author ?? write.by
  const autoApproved = stagesFirst && write.approvedBy !== undefined
  const eventActor = autoApproved
    ? (write.approvedBy ?? write.by)
    : (write.eventActor ?? write.by)
  const auditActor = autoApproved
    ? `${write.by} (approved by ${write.approvedBy ?? ''})`
    : (write.auditActor ?? write.by)
  const proposer = write.author ?? (autoApproved ? write.by : undefined)
  const eventAuthor = proposer !== eventActor ? proposer : undefined
  const actsOnChangeSet =
    (has('commit') && (!write.incoming || stagesFirst)) || has('discard')
  const now = write.at ?? new Date().toISOString()

  // Prepare what the transaction writes: hooks and validation run outside it.
  let content: Doc | null = null
  let summary = write.summary
  if (writesLive && commitType !== 'delete') {
    let source: CommitSource
    if (has('commit')) {
      if (write.incoming && !stagesFirst) {
        source = {
          from: 'incoming',
          doc: write.incoming.doc,
          prepared: write.incoming.prepared,
        }
      } else {
        const after = stagesFirst ? write.incoming?.doc : loaded.pending?.after
        if (!after)
          throw new CmsError('There is no change to commit.', 'CONFLICT')
        source = { from: 'changeSet', doc: after }
      }
    } else {
      const publishEffect = effects.find((e) => e.type === 'publish')
      const revision =
        publishEffect?.type === 'publish' ? publishEffect.revision : undefined
      const liveRevision = loaded.view.live?.revision ?? 0
      if (revision !== undefined && revision !== liveRevision) {
        const restored = (
          await storage.listRevisions(write.collection, write.docId)
        ).find((r) => r.revision === revision)
        if (!restored || restored.doc._deleted)
          throw new CmsError(
            `No revision ${revision} of ${write.collection}/${write.docId}.`,
            'NOT_FOUND',
          )
        source = {
          from: 'live',
          doc: restored.doc,
          summary: `Published revision ${revision}`,
        }
      } else {
        if (!liveRow)
          throw new CmsError(
            `No ${write.collection} document with id "${write.docId}".`,
            'NOT_FOUND',
          )
        source = {
          from: 'live',
          doc: liveRow.doc,
          summary: has('publish')
            ? 'Published document'
            : has('unpublish')
              ? 'Unpublished document'
              : 'Scheduled document',
        }
      }
      summary ??= source.summary
    }
    content = await prepareCommit(
      collection,
      write,
      source,
      effects,
      liveRow,
      storage,
    )
  }
  if (commitType === 'delete')
    await runPreDelete(collection, write.docId, author)

  let staged: Pending | null = null
  let committed: Doc | null = null
  let deleted: Doc | null | undefined
  let notifySubmitted = false
  const outcome = await storage.transaction(async (tx) => {
    let liveRead: Promise<IndexedDocumentRecord | null> | undefined
    const readLive = () =>
      (liveRead ??= tx.getDocument(write.collection, write.docId))
    if ((await write.precondition?.(tx, readLive)) === false) return false
    const live = await readLive()
    if (write.session && writesLive && commitType !== 'delete') {
      assertCollectionAccess(
        write.session,
        write.collection,
        live ? 'update' : 'create',
        live?.doc ?? content,
      )
      assertCollectionAccess(
        write.session,
        write.collection,
        'publish',
        live?.doc ?? content,
      )
    }
    if (write.expectedRevision !== undefined)
      assertExpectedRevision(live?.doc ?? null, write.expectedRevision)
    let changeSet: Pending | null = loaded.pending
    for (const effect of effects) {
      switch (effect.type) {
        case 'stage': {
          const incoming = write.incoming
          if (!incoming) break
          const latest = await tx.getPendingFor(write.collection, write.docId)
          staged = {
            id: latest?.id ?? randomUUID(),
            version: (latest?.version ?? 0) + 1,
            collection: write.collection,
            docId: write.docId,
            type: incoming.type,
            before: latest
              ? (latest.before ?? incoming.before ?? null)
              : (incoming.before ?? null),
            after: incoming.doc,
            actor: write.by,
            instruction: write.instruction ?? latest?.instruction,
            createdAt: now,
            source: write.source ?? stageSource(write),
            baseRevision:
              latest?.baseRevision ??
              (typeof live?.doc._revision === 'number'
                ? live.doc._revision
                : undefined),
          }
          await tx.putPending(staged)
          changeSet = staged
          break
        }
        case 'commit':
          if (commitType === 'delete') {
            deleted = await commitDeletion(
              tx,
              write.collection,
              write.docId,
              {
                actor: author,
                summary:
                  write.summary ??
                  changeSet?.instruction ??
                  `Approved delete from ${author}`,
                force: write.forceDelete,
                ...(changeSet ? { auditId: changeSet.id } : {}),
                auditActor,
                auditAction: action.type,
                eventActor,
                ...(eventAuthor ? { eventAuthor } : {}),
                session: write.session,
              },
              now,
            )
            break
          }
          committed = await writeLive(tx, live, content, {
            fromChangeSet: !write.incoming || stagesFirst,
            consumed: changeSet,
          })
          break
        case 'publish':
        case 'unpublish':
        case 'schedule':
          if (!has('commit') && !committed)
            committed = await writeLive(tx, live, content, {
              fromChangeSet: false,
              consumed: null,
            })
          break
        case 'discard': {
          const target = changeSet ?? loaded.pending
          if (target) await tx.deletePending(target.id)
          break
        }
        case 'emit': {
          const target = changeSet ?? loaded.pending
          const extra =
            effect.payload && typeof effect.payload === 'object'
              ? (effect.payload as Record<string, JsonValue>)
              : effect.payload === undefined
                ? {}
                : { value: effect.payload as JsonValue }
          await enqueueEvent(tx, {
            type: effect.event,
            collection: write.collection,
            documentId: write.docId,
            actor: eventActor,
            occurredAt: now,
            ...(eventAuthor ? { author: eventAuthor } : {}),
            payload: target
              ? { pendingId: target.id, type: target.type, ...extra }
              : extra,
          })
          if (effect.event === 'review.submitted') notifySubmitted = true
          break
        }
      }
    }
    const decisionValue = auditDecision(action, effects)
    if (decisionValue && commitType !== 'delete') {
      const target = actsOnChangeSet ? (changeSet ?? loaded.pending) : null
      await recordAudit(tx, {
        ...(target ? { id: target.id } : {}),
        collection: write.collection,
        docId: write.docId,
        type: commitType ?? target?.type ?? 'update',
        actor: auditActor,
        action: action.type,
        decision: decisionValue,
        at: now,
      })
    }
    return true
  })

  function eventBefore(live: IndexedDocumentRecord | null): Doc | null {
    const incoming = write.incoming
    if (incoming?.prepared === 'commit' && incoming.before !== undefined)
      return incoming.before
    return live?.doc ?? null
  }

  async function writeLive(
    tx: StorageOps,
    live: IndexedDocumentRecord | null,
    doc: Doc | null,
    opts: { fromChangeSet: boolean; consumed: Pending | null },
  ): Promise<Doc> {
    if (!doc) throw new CmsError('There is no change to commit.', 'CONFLICT')
    await assertSingletonSlot(tx, collection, write.docId)
    await checkFieldRules(tx, collection, write.docId, doc, {
      validators: false,
    })
    const revision = (await tx.maxRevision(write.collection, write.docId)) + 1
    const final: Doc = { ...doc, _revision: revision, _updatedAt: now }
    await writeDocument(tx, write.collection, write.docId, final, now)
    if (opts.fromChangeSet && opts.consumed) {
      await tx.deletePending(opts.consumed.id)
    } else if (has('commit')) {
      const draft = await tx.getPendingFor(write.collection, write.docId)
      if (draft?.source === 'draft') await tx.deletePending(draft.id)
    }
    await recordRevision(tx, {
      collection: write.collection,
      docId: write.docId,
      revision,
      doc: final,
      actor: author,
      summary:
        summary ??
        (opts.fromChangeSet && opts.consumed
          ? (opts.consumed.instruction ??
            `Approved ${opts.consumed.type} from ${opts.consumed.actor}`)
          : live
            ? 'Edited document'
            : 'Created document'),
      at: now,
    })
    await enqueueDocumentChange(tx, {
      collection: write.collection,
      id: write.docId,
      actor: eventActor,
      ...(eventAuthor ? { author: eventAuthor } : {}),
      before: eventBefore(live),
      after: final,
      occurredAt: now,
    })
    return final
  }

  const key = strategyKey(strategy)
  if (!outcome) {
    return {
      strategy: key,
      state: decided.state,
      effects,
      pending: null,
      committed: null,
      deleted: false,
      skipped: true,
    }
  }
  notifyStorageCommit()
  const decidedPending: Pending | null =
    staged ?? (actsOnChangeSet ? loaded.pending : null)
  if (committed) {
    const doc: Doc = committed
    await runAfterChange(collection, {
      doc,
      id: write.docId,
      operation,
      actor: author,
    })
    emitCommit(
      write.collection,
      write.docId,
      eventActor,
      eventBefore(liveRow),
      doc,
    )
  }
  if (deleted !== undefined) {
    await runAfterDelete(collection, { id: write.docId, actor: author })
    emitCmsEvent('delete', {
      collection: write.collection,
      id: write.docId,
      actor: eventActor,
      ...(deleted ? { doc: deleted } : {}),
    })
  }
  if (notifySubmitted && staged) notifyReviewSubmitted(staged, write.incoming)
  if (has('discard') && decidedPending) await cleanupDiscarded(decidedPending)
  return {
    strategy: key,
    state: decided.state,
    effects,
    pending: decidedPending,
    committed,
    deleted: deleted !== undefined,
    skipped: false,
  }
}

function stageSource(write: StrategyWrite): PendingSource {
  if (write.action.type === 'draft') return 'draft'
  return actorOf(write.ctx).type === 'agent' ? 'agent' : 'review'
}

function notifyReviewSubmitted(
  pending: Pending,
  incoming: IncomingChange | undefined,
): void {
  const before = incoming?.before
  const assignee =
    typeof pending.after._assignee === 'string'
      ? pending.after._assignee
      : typeof before?._assignee === 'string'
        ? before._assignee
        : undefined
  queueNotification({
    type: 'review.submitted',
    collection: pending.collection,
    documentId: pending.docId,
    actor: pending.actor,
    ...(assignee ? { recipient: assignee } : {}),
    title: `${pending.collection}/${pending.docId} entered review (${pending.type})`,
    at: pending.createdAt,
  })
}

/**
 * A discarded staged asset *create* leaves an uploaded blob with no
 * document; delete the orphaned bytes. Discarding an asset *update* keeps
 * the committed asset and its blob.
 */
async function cleanupDiscarded(pending: Pending): Promise<void> {
  if (
    pending.type === 'create' &&
    pending.collection === assetCollectionName() &&
    typeof pending.after?.blobKey === 'string'
  ) {
    await deleteAssetBlob(pending.after.blobKey)
  }
}

// ---------------------------------------------------------------------------
// Preparing incoming changes
// ---------------------------------------------------------------------------

/**
 * Validate a change the way staging does: `preValidate`, the schema and the
 * field rules. `type` is recomputed from whether a live document exists.
 */
const STAGE_BEFORE_READ = systemContext('staging: the committed document')

export async function prepareStagedChange(
  collection: Collection,
  docId: string,
  doc: Record<string, unknown>,
  options: { delete?: boolean; actor: string; existing?: Pending | null },
): Promise<IncomingChange> {
  const storage = await getStorage()
  const beforeRow = await storage.getDocument(collection.name, docId)
  const before = beforeRow
    ? await applyPostRead(
        collection.name,
        docId,
        beforeRow.doc,
        STAGE_BEFORE_READ,
      )
    : null
  const baseRevision =
    typeof beforeRow?.doc._revision === 'number'
      ? beforeRow.doc._revision
      : undefined
  if (options.delete) {
    const existing =
      options.existing === undefined
        ? await storage.getPendingFor(collection.name, docId)
        : options.existing
    if (!before && !existing) {
      throw new CmsError(
        `No ${collection.name} document with id "${docId}".`,
        'NOT_FOUND',
      )
    }
    return {
      type: 'delete',
      doc: before ?? existing?.after ?? {},
      prepared: 'stage',
      before,
      baseRevision,
    }
  }
  if (!before) await assertSingletonSlot(storage, collection, docId)
  const type: WriteType = before ? 'update' : 'create'
  const incoming = await upgradeIncomingDoc(collection.name, docId, doc as Doc)
  let after = validate(
    collection,
    await runPreValidate(
      collection,
      { ...emptyDoc(collection), ...incoming },
      docId,
      type,
      options.actor,
    ),
  )
  await checkFieldRules(storage, collection, docId, after)
  after = stampContentVersion(collection.name, after)
  return { type, doc: after, prepared: 'stage', before, baseRevision }
}

/**
 * The generic door: run `action` on a document as `ctx`. A `patch` is
 * validated the way staging does first. Core's rules apply; a refused
 * decision is audited and thrown as `FORBIDDEN`.
 */
export async function actOnDocument(
  ctx: AccessContext,
  args: { collection: string; id: string; action: Action },
): Promise<StrategyOutcome> {
  const collection = requireWritableCollection(args.collection)
  const by = actorOf(ctx).id
  const incoming = args.action.patch
    ? await prepareStagedChange(collection, args.id, args.action.patch, {
        actor: by,
      })
    : undefined
  return executeStrategyWrite({
    ctx,
    by,
    collection: args.collection,
    docId: args.id,
    action: incoming ? { ...args.action, patch: incoming.doc } : args.action,
    incoming,
    ...(ctx.session ? { session: ctx.session } : {}),
  })
}
