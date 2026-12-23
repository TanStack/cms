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
 *    outcome, from / to state, effects), refusals included.
 * 4. Collection hooks run when a change is staged or committed; core emits
 *    `document.*` events from the commit and the publish / unpublish effects.
 * 5. Publish / unpublish is actor-neutral: the strategy's decision and the
 *    caller's permissions govern it — there is no agent-publish floor (D5).
 * 6. A decision on an incoming change must stage or commit it.
 * 7. Strategies can't emit `document.*` events.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { getCmsConfig } from '../../config'
import { CmsError } from '../../errors'
import { assetCollectionName, emptyDoc } from '../../schema'
import {
  actorOf,
  discard,
  reviewStrategy,
  strategyKey,
} from '../../document-state'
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
import { changedFields, enqueueDocumentChange, enqueueEvent } from '../outbox'
import { suffixGeneratedSlug } from '../locators'
import { getStorage, notifyStorageCommit } from '../storage'
import {
  applyPostRead,
  assertExpectedRevision,
  assertBeforeCommitAtomic,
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
  runBeforeCommit,
  lockBeforeCommitCollections,
  runPreDelete,
  validate,
  writeDocument,
} from './internal'
import { commitDeletion } from './write'
import { systemContext } from '../access-context'
import type { ResolvedCmsConfig } from '../../config'
import type { WriteState } from '../../ops'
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
  /** The change set's state was upgraded by `migrate`; store it with the decision. */
  migrated: boolean
}

interface ResolvedWorkflow {
  workflow: { strategy: string; state: unknown } | null
  stranded?: string
  migrated: boolean
}

function parseStrategyKey(key: string): { id: string; version: number } {
  const at = key.lastIndexOf('@')
  return at < 0
    ? { id: key, version: 0 }
    : { id: key.slice(0, at), version: Number(key.slice(at + 1)) || 0 }
}

/**
 * The change set's stored state as `strategy` sees it: as stored when the
 * same version wrote it, upgraded by `migrate` when an older version did,
 * else stranded.
 */
function resolveWorkflow(
  strategy: AnyDocumentStateStrategy,
  pending: Pending,
): ResolvedWorkflow {
  const stored = pending.workflow
  if (!stored) return { workflow: null, migrated: false }
  const key = strategyKey(strategy)
  if (stored.strategy === key) return { workflow: stored, migrated: false }
  const from = parseStrategyKey(stored.strategy)
  const stranded = (reason: string): ResolvedWorkflow => ({
    workflow: stored,
    stranded: `Change set ${pending.id} was written by ${stored.strategy}; ${reason}`,
    migrated: false,
  })
  if (from.id !== strategy.id || from.version > strategy.version)
    return stranded(`the collection now uses ${key}.`)
  if (!strategy.migrate) return stranded(`${key} has no migrate().`)
  try {
    const result = strategy.migrate({
      version: from.version,
      state: stored.state,
    })
    if ('stranded' in result) return stranded(result.stranded)
    return { workflow: { strategy: key, state: result.state }, migrated: true }
  } catch (err) {
    return stranded(
      `${key}'s migrate() threw: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

function changeSetView(
  pending: Pending,
  resolved: ResolvedWorkflow,
): ChangeSetView<unknown> {
  return {
    id: pending.id,
    version: pending.version ?? 1,
    type: pending.type,
    source: pending.source,
    actor: pending.actor,
    after: pending.after,
    baseRevision: pending.baseRevision ?? null,
    ...(pending.instruction ? { instruction: pending.instruction } : {}),
    publishAt: pending.publishAt ?? null,
    workflow: resolved.workflow,
    ...(resolved.stranded ? { stranded: resolved.stranded } : {}),
  }
}

async function loadView(
  storage: StorageOps,
  strategy: AnyDocumentStateStrategy,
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
  const resolved = pending ? resolveWorkflow(strategy, pending) : null
  return {
    liveRow,
    pending,
    migrated: resolved?.migrated ?? false,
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
      changeSet: pending && resolved ? changeSetView(pending, resolved) : null,
    },
  }
}

const DISCARD_STRANDED: ActionDescriptor = {
  type: 'discard',
  label: 'Discard change set',
  tone: 'danger',
}

/** Reviewers (and trusted callers) may discard a stranded change set. */
function canDiscardStranded(ctx: AccessContext): boolean {
  return (
    actorOf(ctx).type !== 'agent' &&
    ctx.permissions.some((p) => p === 'review.decide')
  )
}

/**
 * The actions `ctx` can take on a document right now, from its strategy. On
 * a stranded change set the strategy isn't asked: reviewers may discard it.
 */
export async function availableDocumentActions(
  ctx: AccessContext,
  collection: string,
  docId: string,
): Promise<ReadonlyArray<ActionDescriptor>> {
  const storage = await getStorage()
  const strategy = documentStateStrategy(collection)
  const { view } = await loadView(storage, strategy, collection, docId)
  if (view.changeSet?.stranded)
    return canDiscardStranded(ctx) ? [DISCARD_STRANDED] : []
  return strategy.availableActions(ctx, view)
}

/** The strategy's label for a document's current state. */
export async function documentStateLabel(
  collection: string,
  docId: string,
): Promise<string> {
  const storage = await getStorage()
  const strategy = documentStateStrategy(collection)
  const { view } = await loadView(storage, strategy, collection, docId)
  if (view.changeSet?.stranded) return 'Stranded'
  return strategy.label(view.changeSet?.workflow?.state, view)
}

/** Where a document stands, as `save` and `act` report it (see `WriteState`). */
export async function documentWriteState(
  collection: string,
  docId: string,
): Promise<WriteState> {
  const storage = await getStorage()
  const strategy = documentStateStrategy(collection)
  const { view } = await loadView(storage, strategy, collection, docId)
  const cs = view.changeSet
  return {
    label: cs?.stranded
      ? 'Stranded'
      : strategy.label(cs?.workflow?.state, view),
    published: view.live?.published ?? false,
    revision: view.live?.revision ?? 0,
    changeSet: cs
      ? {
          id: cs.id,
          version: cs.version,
          source: cs.source,
          publishAt: cs.publishAt,
        }
      : null,
  }
}

/**
 * The document's open change set as its strategy reads it (state upgraded by
 * `migrate`, `stranded` set when it can't be read), or `null`.
 */
export async function readChangeSet(
  collection: string,
  docId: string,
): Promise<ChangeSetView<unknown> | null> {
  const storage = await getStorage()
  const strategy = documentStateStrategy(collection)
  const { view } = await loadView(storage, strategy, collection, docId)
  return view.changeSet
}

export interface StrandedChangeSet {
  pending: Pending
  reason: string
}

/**
 * Change sets whose stored state their collection's strategy can't read:
 * written by another strategy, or by an older version without a `migrate`
 * that upgrades it. Decisions on them are refused until they're discarded.
 */
export async function listStrandedChangeSets(): Promise<
  Array<StrandedChangeSet>
> {
  const storage = await getStorage()
  const out: Array<StrandedChangeSet> = []
  for (const pending of await storage.listPending()) {
    if (!pending.workflow || !getCmsConfig().collections[pending.collection])
      continue
    const { stranded } = resolveWorkflow(
      documentStateStrategy(pending.collection),
      pending,
    )
    if (stranded) out.push({ pending, reason: stranded })
  }
  return out
}

// ---------------------------------------------------------------------------
// Deciding
// ---------------------------------------------------------------------------

/** Which of core's rules refused a decision (`strategy` = the strategy said no). */
export type RefusalRule =
  | 'strategy'
  | 'effects'
  | 'live-content'
  | 'drops-change'
  | 'core-event'
  | 'stranded'

/**
 * Whether the decision's `schedule` lands on the change set: a published
 * document with an open (or just staged) change set keeps its live version
 * up, and the scheduler publishes the change set when it's due. Anything
 * else schedules the document itself.
 */
function schedulesChangeSet(
  loaded: LoadedView,
  effects: ReadonlyArray<Effect>,
  change: WriteType | null,
): boolean {
  const has = (type: EffectType) => effects.some((e) => e.type === type)
  return (
    has('schedule') &&
    !has('commit') &&
    !has('publish') &&
    !has('unpublish') &&
    Boolean(loaded.view.live?.published) &&
    (loaded.pending !== null || (has('stage') && change !== null))
  )
}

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
    if (
      effect.type === 'emit' &&
      (effect.event.startsWith('document.') ||
        effect.event.startsWith('release.'))
    ) {
      const ns = effect.event.startsWith('release.') ? 'release' : 'document'
      return {
        rule: 'core-event',
        reason: `Strategies can't emit "${effect.event}": ${ns}.* events are core's.`,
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
  // D5: no agent-publish floor. Publish/unpublish is governed by the strategy's
  // decision, the caller's permissions, and the audit log — actor-neutral.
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
      case 'schedule':
        if (
          effect.unpublishAt !== undefined &&
          schedulesChangeSet(loaded, effects, change)
        ) {
          return {
            rule: 'effects',
            reason:
              'A change set can only be scheduled to publish: unpublishAt belongs to the document.',
          }
        }
        break
      case 'publish':
      case 'unpublish':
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

/** The open change set's strategy state, as audited (`null`: none). */
function stateOf(loaded: LoadedView): JsonValue {
  return (loaded.view.changeSet?.workflow?.state ?? null) as JsonValue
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
  /** The open change set the action targeted, if any. */
  changeSet?: string
  /** Its strategy state (`null`: none). */
  from: JsonValue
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
      ...(refused.changeSet ? { changeSet: refused.changeSet } : {}),
      from: refused.from,
      reason: refused.reason,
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
    strategy,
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
      ...(loaded.pending ? { changeSet: loaded.pending.id } : {}),
      from: stateOf(loaded),
    },
  })
  // The strategy can't read a stranded change set's state, so it isn't
  // asked: core discards it for a reviewer and refuses anything else.
  const stranded = loaded.view.changeSet?.stranded
  if (stranded) {
    if (action.type !== 'discard' || !canDiscardStranded(args.ctx))
      return refused(
        'stranded',
        `${stranded} A reviewer must discard it before anything else is decided.`,
      )
    return {
      ok: true,
      strategy,
      loaded,
      action,
      state: undefined,
      effects: [discard()],
    }
  }
  const decision = await strategy.decide(args.ctx, loaded.view, action)
  if ('reject' in decision) return refused('strategy', decision.reject)
  const effects = decision.effects ?? []
  const refusal = checkDecision(loaded, action, effects, change)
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
    let next = sealVisibility(
      await upgradeStoredDoc(write.collection, id, source.doc),
      effects,
      live,
    )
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

/** The audited outcome of a decision; `null` only for a pure `emit`. */
function auditDecision(
  action: Action,
  effects: ReadonlyArray<Effect>,
  schedulesOnChangeSet: boolean,
  storesState: boolean,
): AuditRecord['decision'] | null {
  if (action.type === 'reject') return 'rejected'
  const has = (type: EffectType) => effects.some((e) => e.type === type)
  if (
    has('commit') ||
    has('publish') ||
    has('unpublish') ||
    (has('schedule') && !schedulesOnChangeSet)
  )
    return 'approved'
  if (has('discard')) return 'discarded'
  if (has('stage')) return storesState ? 'transitioned' : 'staged'
  if (storesState || has('schedule')) return 'transitioned'
  return null
}

/**
 * Whether a change set overlaps a commit of `content`: both changed the same
 * field, relative to the live versions they were based on, to different
 * values. A staged delete overlaps any change.
 */
function overlaps(
  pending: Pending,
  changed: ReadonlySet<string>,
  content: Doc,
): boolean {
  if (pending.type === 'delete') return changed.size > 0
  return changedFields(pending.before ?? {}, pending.after).some(
    (field) =>
      changed.has(field) &&
      JSON.stringify(pending.after[field]) !== JSON.stringify(content[field]),
  )
}

/**
 * `open` moved onto the new live version `live`: its own fields re-applied
 * over it, based on that revision.
 */
function rebaseChangeSet(
  open: Pending,
  live: Doc,
  touched: ReadonlyArray<string>,
): Pending {
  const { _revision: revision, _updatedAt: _stamp, ...base } = live
  const after: Doc = { ...base }
  for (const field of touched) {
    if (field in open.after) after[field] = open.after[field] as JsonValue
    else delete after[field]
  }
  return {
    ...open,
    version: (open.version ?? 0) + 1,
    type: open.type === 'delete' ? 'delete' : 'update',
    before: live,
    after,
    ...(typeof revision === 'number' ? { baseRevision: revision } : {}),
  }
}

/** What a new live revision does to the document's open change set (#5). */
interface StalePlan {
  pending: Pending
  /** Rebase: the change set's fields, re-applied over the new live version. */
  touched: ReadonlyArray<string>
  /** Invalidate instead: the strategy's `discard` (reason `stale`) effects. */
  invalidate: ReadonlyArray<Effect> | null
  from: JsonValue
}

/**
 * Ask the strategy how to discard a proposal a direct commit made stale.
 * Anything but discard (and emits) falls back to a plain discard: core
 * won't leave a stale change set behind.
 */
async function staleDiscard(
  storage: StorageOps,
  write: StrategyWrite,
  pending: Pending,
): Promise<ReadonlyArray<Effect>> {
  const decided = await decideStrategyWrite(storage, {
    ctx: write.ctx,
    by: write.by,
    collection: write.collection,
    docId: write.docId,
    action: { type: 'discard', input: { reason: 'stale' } },
    pending,
  })
  if (
    decided.ok &&
    decided.effects.some((e) => e.type === 'discard') &&
    decided.effects.every((e) => e.type === 'discard' || e.type === 'emit')
  )
    return decided.effects
  return [{ type: 'discard' }]
}

/**
 * A stage that would mix sources: the open change set came through another
 * door (an agent's proposal, an author's review request, a draft), so it is
 * refused until that change set is approved, rejected or discarded.
 */
function assertSameSource(open: Pending | null, source: PendingSource): void {
  if (!open || open.source === source) return
  throw new CmsError(
    `${open.collection}/${open.docId} has an open ${open.source} change set (${open.id}). Approve, reject or discard it first.`,
    'CONFLICT',
    { pendingId: open.id, source: open.source },
  )
}

interface EmitTarget {
  collection: string
  docId: string
  actor: string
  author?: string
  at: string
}

async function enqueueEmit(
  tx: StorageOps,
  effect: Extract<Effect, { type: 'emit' }>,
  changeSet: Pending | null,
  target: EmitTarget,
): Promise<void> {
  const extra =
    effect.payload && typeof effect.payload === 'object'
      ? (effect.payload as Record<string, JsonValue>)
      : effect.payload === undefined
        ? {}
        : { value: effect.payload as JsonValue }
  await enqueueEvent(tx, {
    type: effect.event,
    collection: target.collection,
    documentId: target.docId,
    actor: target.actor,
    occurredAt: target.at,
    ...(target.author ? { author: target.author } : {}),
    payload: changeSet
      ? { pendingId: changeSet.id, type: changeSet.type, ...extra }
      : extra,
  })
}

const asJson = (effects: ReadonlyArray<Effect>): Array<JsonValue> =>
  effects.map((e) => ({ ...e }) as JsonValue)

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
  // Released publishing (D6): a publish/unpublish does not go live now — it
  // commits the revision (publish) and records the pending-release flag, which
  // a later `goLive` applies. The served `documents` row and `published` flag
  // are left untouched, so public reads keep serving the last released state.
  const releasedMode =
    (getCmsConfig().publishing?.kind ?? 'live') === 'released'
  const pendingPublish = releasedMode && has('publish')
  const pendingUnpublish = releasedMode && has('unpublish') && !has('publish')
  const pendingRelease = pendingPublish || pendingUnpublish
  const stagesFirst =
    has('stage') &&
    effects.findIndex((e) => e.type === 'stage') <
      effects.findIndex((e) => e.type === 'commit')
  const commitType = committedChange(loaded, effects, change)
  const onChangeSet = schedulesChangeSet(loaded, effects, change)
  const writesLive =
    has('commit') ||
    has('publish') ||
    has('unpublish') ||
    (has('schedule') && !onChangeSet)
  const scheduledUnpublish =
    write.by === 'scheduler' &&
    has('unpublish') &&
    !has('publish') &&
    !has('commit')
  const guardedWriteCollections =
    writesLive && !scheduledUnpublish ? [write.collection] : []
  assertBeforeCommitAtomic(storage, guardedWriteCollections)
  const stagedSource =
    has('stage') && write.incoming ? (write.source ?? stageSource(write)) : null
  if (stagedSource) assertSameSource(loaded.pending, stagedSource)
  const key = strategyKey(strategy)
  const storesState = decided.state !== undefined
  const workflow: Pending['workflow'] = storesState
    ? { strategy: key, state: decided.state as JsonValue }
    : ((loaded.view.changeSet?.workflow as Pending['workflow'] | null) ??
      undefined)
  const scheduled = onChangeSet
    ? effects.find((e) => e.type === 'schedule')
    : undefined
  const changeSetPublishAt =
    scheduled?.type === 'schedule' ? scheduled.publishAt : undefined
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
  /** The decision commits or discards the open (or just staged) change set. */
  const closesChangeSet =
    (has('commit') && (!write.incoming || stagesFirst)) || has('discard')
  /** It keeps the open change set and changes its state or publish time. */
  const updatesChangeSet =
    !closesChangeSet &&
    !has('stage') &&
    loaded.pending !== null &&
    (storesState || loaded.migrated || onChangeSet)
  const actsOnChangeSet = closesChangeSet || updatesChangeSet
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

  // A new live revision that leaves the open change set in place moves it
  // onto that revision, or invalidates it when they changed the same field.
  let stale: StalePlan | null = null
  const foldsDraft = has('commit') && loaded.pending?.source === 'draft'
  if (
    content &&
    loaded.pending &&
    !closesChangeSet &&
    !has('stage') &&
    !foldsDraft
  ) {
    const changed = new Set(changedFields(liveRow?.doc ?? {}, content))
    stale = {
      pending: loaded.pending,
      touched: changedFields(loaded.pending.before ?? {}, loaded.pending.after),
      invalidate: overlaps(loaded.pending, changed, content)
        ? await staleDiscard(storage, write, loaded.pending)
        : null,
      from: stateOf(loaded),
    }
  }

  let staged: Pending | null = null
  let updated: Pending | null = null
  let committed: Doc | null = null
  let deleted: Doc | null | undefined
  let invalidated: Pending | null = null
  let notifySubmitted = false
  const outcome = await storage.transaction(async (tx) => {
    await lockBeforeCommitCollections(tx, guardedWriteCollections)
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
    let releaseHandled = false
    for (const effect of effects) {
      switch (effect.type) {
        case 'stage': {
          const incoming = write.incoming
          if (!incoming) break
          const latest = await tx.getPendingFor(write.collection, write.docId)
          const source = stagedSource ?? stageSource(write)
          assertSameSource(latest, source)
          const publishAt =
            changeSetPublishAt === undefined
              ? latest?.publishAt
              : changeSetPublishAt || undefined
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
            source,
            baseRevision:
              latest?.baseRevision ??
              (typeof live?.doc._revision === 'number'
                ? live.doc._revision
                : undefined),
            ...(workflow ? { workflow } : {}),
            ...(publishAt ? { publishAt } : {}),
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
                auditTransition: {
                  ...(changeSet ? { changeSet: changeSet.id } : {}),
                  from: stateOf(loaded),
                  to: storesState ? (workflow?.state ?? null) : null,
                  effects: asJson(effects),
                },
                eventActor,
                ...(eventAuthor ? { eventAuthor } : {}),
                session: write.session,
              },
              now,
            )
            break
          }
          // Released mode: a commit that accompanies a publish/unpublish does
          // not write the content live; `applyPendingRelease` (run from the
          // publish/unpublish case) records it as a pending-release revision.
          if (pendingRelease) break
          committed = await writeLive(tx, live, content, {
            fromChangeSet: !write.incoming || stagesFirst,
            consumed: changeSet,
          })
          break
        case 'publish':
        case 'unpublish':
        case 'schedule':
          if (onChangeSet) break
          if (pendingRelease) {
            if (!releaseHandled) {
              releaseHandled = true
              await applyPendingRelease(tx, live, content, changeSet)
            }
            break
          }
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
        case 'emit':
          await enqueueEmit(tx, effect, changeSet ?? loaded.pending, {
            collection: write.collection,
            docId: write.docId,
            actor: eventActor,
            ...(eventAuthor ? { author: eventAuthor } : {}),
            at: now,
          })
          if (effect.event === 'review.submitted') notifySubmitted = true
          break
      }
    }
    if (updatesChangeSet && loaded.pending) {
      const current = await tx.getPending(loaded.pending.id)
      if (!current || (current.version ?? 0) !== (loaded.pending.version ?? 0))
        throw new CmsError(
          'This change set was decided or changed. Reload it and try again.',
          'CONFLICT',
        )
      const { workflow: _old, publishAt: _at, ...rest } = current
      const publishAt =
        changeSetPublishAt === undefined
          ? current.publishAt
          : changeSetPublishAt || undefined
      updated = {
        ...rest,
        version: (current.version ?? 0) + 1,
        ...(workflow ? { workflow } : {}),
        ...(publishAt ? { publishAt } : {}),
      }
      await tx.putPending(updated)
      changeSet = updated
    }
    if (stale) {
      const open = await tx.getPendingFor(write.collection, write.docId)
      if (
        open?.id !== stale.pending.id ||
        (open.version ?? 0) !== (stale.pending.version ?? 0)
      )
        throw new CmsError(
          "The document's change set changed while this was saved. Try again.",
          'CONFLICT',
          { pendingId: stale.pending.id },
        )
      if (!stale.invalidate) {
        if (committed) {
          await tx.putPending(rebaseChangeSet(open, committed, stale.touched))
        }
      } else {
        await tx.deletePending(open.id)
        for (const effect of stale.invalidate) {
          if (effect.type !== 'emit') continue
          await enqueueEmit(tx, effect, open, {
            collection: write.collection,
            docId: write.docId,
            actor: eventActor,
            author: open.actor,
            at: now,
          })
        }
        await recordAudit(tx, {
          id: open.id,
          collection: write.collection,
          docId: write.docId,
          type: open.type,
          actor: auditActor,
          action: 'discard',
          decision: 'discarded',
          changeSet: open.id,
          from: stale.from,
          to: null,
          effects: asJson(stale.invalidate),
          reason: 'stale',
          at: now,
        })
        invalidated = open
      }
    }
    const decisionValue = auditDecision(
      action,
      effects,
      onChangeSet,
      storesState,
    )
    if (decisionValue && commitType !== 'delete') {
      const target =
        actsOnChangeSet || has('stage') ? (changeSet ?? loaded.pending) : null
      const survives = target !== null && !closesChangeSet
      await recordAudit(tx, {
        ...(target && closesChangeSet ? { id: target.id } : {}),
        collection: write.collection,
        docId: write.docId,
        type: commitType ?? target?.type ?? 'update',
        actor: auditActor,
        action: action.type,
        decision: decisionValue,
        ...(target ? { changeSet: target.id } : {}),
        from: stateOf(loaded),
        to: (survives || storesState
          ? (workflow?.state ?? null)
          : null) as JsonValue,
        effects: asJson(effects),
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

  /**
   * Released publishing (D6). A publish commits the revision but does not make
   * it live: the served `documents` row is untouched for an existing document
   * (public reads keep serving the last released revision) and only created,
   * still unpublished, for a brand-new document (so the revision has a parent
   * row). An unpublish only records the flag. `goLive` applies both later.
   */
  async function applyPendingRelease(
    tx: StorageOps,
    live: IndexedDocumentRecord | null,
    doc: Doc | null,
    consumed: Pending | null,
  ): Promise<void> {
    if (pendingUnpublish) {
      await tx.setPendingRelease(write.collection, write.docId, {
        unpublish: true,
      })
      return
    }
    if (!doc) throw new CmsError('There is no change to publish.', 'CONFLICT')
    await assertSingletonSlot(tx, collection, write.docId)
    await checkFieldRules(tx, collection, write.docId, doc, {
      validators: false,
    })
    const revision = (await tx.maxRevision(write.collection, write.docId)) + 1
    // Keep the live visibility as-is; `goLive` flips `published`, not this.
    const final: Doc = {
      ...doc,
      published: Boolean(live?.published),
      _revision: revision,
      _updatedAt: now,
    }
    if (!live)
      await writeDocument(tx, write.collection, write.docId, final, now)
    // Consume the staged change set exactly as a commit would.
    if (consumed && (!write.incoming || stagesFirst)) {
      await tx.deletePending(consumed.id)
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
      summary: summary ?? 'Published (pending release)',
      at: now,
    })
    await tx.setPendingRelease(write.collection, write.docId, { revision })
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
    if (!scheduledUnpublish) {
      const before = live
        ? await upgradeStoredDoc(write.collection, write.docId, live.doc)
        : null
      await runBeforeCommit(collection, {
        before,
        after: doc,
        id: write.docId,
        actor: author,
        tx,
      })
    }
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
    staged ?? updated ?? (actsOnChangeSet ? loaded.pending : null)
  if (invalidated) await cleanupDiscarded(invalidated)
  if (committed) {
    const doc: Doc = committed
    await runAfterChange(collection, {
      doc,
      id: write.docId,
      operation,
      actor: author,
      ...(write.session ? { session: write.session } : {}),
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
    await runAfterDelete(collection, {
      id: write.docId,
      actor: author,
      ...(write.session ? { session: write.session } : {}),
    })
    emitCmsEvent('document.deleted', {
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
  const input = await runPreValidate(
    collection,
    { ...emptyDoc(collection), ...incoming },
    docId,
    type,
    options.actor,
  )
  let after = await suffixGeneratedSlug(
    storage,
    collection,
    docId,
    input,
    validate(collection, input),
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
