/**
 * Document state strategies: the workflow a document's change set follows on
 * its way live, expressed as decisions over effects.
 *
 * Core owns the live record (the `published` flag, the schedule, revisions);
 * a strategy only decides what an action does, by returning effects
 * (`stage`, `commit`, `publish`, `unpublish`, `schedule`, `discard`, `emit`).
 * Core's executor runs them in one transaction, enforces its rules on every
 * decision, and writes the audit trail.
 *
 * ```ts
 * defineCms({
 *   documentState: reviewStrategy(),
 *   collections: [{ ...note, documentState: directStrategy() }],
 * })
 * ```
 *
 * Client-safe: types, effect constructors and the built-in strategies. The
 * executor lives server-side.
 */
import type { CmsReviewConfig } from './config'
import type { Doc } from './schema'
import type { AccessActor, AccessContext } from './lib/access-context'
import type { PendingSource, WriteType } from './storage/types'

// ---------------------------------------------------------------------------
// Actors
// ---------------------------------------------------------------------------

/**
 * Who acts, as far as a strategy (and the agent publish floor) is concerned:
 * the access context's actor kind.
 */
export type ActorType = AccessActor['kind']

export interface StrategyActor {
  type: ActorType
  /** A stable id for messages and guards, e.g. a user id or `mcp:enrich`. */
  id: string
  /** The CMS role(s) the actor holds. */
  roles: ReadonlyArray<string>
}

/** The actor `ctx` acts as. */
export function actorOf(ctx: AccessContext): StrategyActor {
  const { actor } = ctx
  switch (actor.kind) {
    case 'public':
      return { type: 'public', id: 'public', roles: [] }
    case 'user':
      return {
        type: 'user',
        id: actor.id ?? 'user',
        roles: actor.role ? [actor.role] : [],
      }
    case 'agent':
      return {
        type: 'agent',
        id: actor.agent,
        roles: actor.role ? [actor.role] : [],
      }
    case 'system':
      return { type: 'system', id: `system:${actor.reason}`, roles: [] }
    case 'scheduler':
      return { type: 'scheduler', id: 'scheduler', roles: [] }
    case 'import':
      return { type: 'import', id: actor.reason, roles: [] }
    case 'preview':
      return { type: 'preview', id: `preview:${actor.tokenId}`, roles: [] }
  }
}

// ---------------------------------------------------------------------------
// Effects: the only way a strategy changes anything
// ---------------------------------------------------------------------------

export type Effect =
  /** Keep the incoming change in the document's (one, coalesced) change set. */
  | { readonly type: 'stage' }
  /** Apply the change set (or the incoming change) as a new revision. */
  | { readonly type: 'commit' }
  /**
   * Make a revision live. Default: the one this decision commits, else the
   * current one. An older `revision` is restored as a new live revision.
   */
  | { readonly type: 'publish'; readonly revision?: number }
  | { readonly type: 'unpublish' }
  /** Set (a string) or clear (`null`) the publish / unpublish times. */
  | {
      readonly type: 'schedule'
      readonly publishAt?: string | null
      readonly unpublishAt?: string | null
    }
  /** Drop the change set. */
  | { readonly type: 'discard' }
  /**
   * A strategy-named event through the durable outbox. `document.*` events
   * are core's and can't be emitted.
   */
  | {
      readonly type: 'emit'
      readonly event: string
      readonly payload?: unknown
    }

export type EffectType = Effect['type']

export const stage = (): Effect => ({ type: 'stage' })
export const commit = (): Effect => ({ type: 'commit' })
export const publish = (revision?: number): Effect =>
  revision === undefined ? { type: 'publish' } : { type: 'publish', revision }
export const unpublish = (): Effect => ({ type: 'unpublish' })
export const schedule = (at: {
  publishAt?: string | null
  unpublishAt?: string | null
}): Effect => ({ type: 'schedule', ...at })
export const discard = (): Effect => ({ type: 'discard' })
export const emit = (event: string, payload?: unknown): Effect =>
  payload === undefined
    ? { type: 'emit', event }
    : { type: 'emit', event, payload }

/** What a strategy answers: a new state and effects, or a refusal. */
export type Decision<S> =
  | { state?: S; effects?: ReadonlyArray<Effect> }
  | { reject: string }

// ---------------------------------------------------------------------------
// What a strategy sees and receives
// ---------------------------------------------------------------------------

/**
 * The verbs the built-in strategies understand. A custom strategy may define
 * its own (`approve:legal`).
 *
 * - `edit`: save `patch` to the working copy now (the publisher's save).
 * - `submit`: propose `patch` for review (agents, authors).
 * - `draft`: save `patch` as a private draft of a published document.
 * - `approve` / `reject`: decide the open change set. `approve` takes
 *   `input.publish` to override the proposed published flag. Under the
 *   default strategy a reviewer who can't publish moves the change set to
 *   `approved`, and a publisher's `publish` then applies it.
 * - `discard`: drop the open change set. Core asks for it with
 *   `input.reason: 'stale'` when a direct commit overlaps a proposal.
 * - `schedule`: set (`input.publishAt`) or clear (`null`) when the open change
 *   set of a published document goes live.
 * - `publish` / `unpublish`: take the live revision up or down (the
 *   scheduler), or apply an approved change set. A change set's scheduled
 *   publish arrives as `publish` with `input.changeSet` set to its id.
 * - `import`: restore `patch` from an export (actor `import`).
 */
export type BuiltInActionType =
  | 'edit'
  | 'submit'
  | 'draft'
  | 'approve'
  | 'reject'
  | 'discard'
  | 'schedule'
  | 'publish'
  | 'unpublish'
  | 'import'

export interface Action {
  /**
   * A built-in verb (`BuiltInActionType`), or a strategy-defined one such as
   * `approve:legal`.
   */
  type: string
  /**
   * The incoming document for actions that carry a change (`edit`, `submit`,
   * `draft`, `import`), already validated and through the collection's
   * hooks.
   */
  patch?: Record<string, unknown>
  /**
   * Verb arguments. Core sets `change` (`create` / `update` / `delete`) on
   * actions that carry one, and `source` on `submit` / `draft`.
   */
  input?: Record<string, unknown>
  /**
   * The attribution label core writes to revisions and the audit trail
   * (`human`, `agent`, `mcp:<name>`, `scheduler`, `import`).
   */
  by?: string
}

export interface ActionDescriptor {
  type: string
  label: string
  tone?: 'default' | 'primary' | 'danger'
}

/** The core-owned live record. */
export interface LiveView {
  doc: Doc
  revision: number
  published: boolean
  publishAt: string | null
  unpublishAt: string | null
}

/** The document's open change set (at most one, coalesced). */
export interface ChangeSetView<S> {
  id: string
  version: number
  type: WriteType
  /** Which door opened it: an agent proposal, an author's review request, or a draft. */
  source: PendingSource
  /** Attribution of the latest write to it. */
  actor: string
  after: Doc
  baseRevision: number | null
  instruction?: string
  /** When the scheduler publishes this change set (a live document's scheduled update). */
  publishAt: string | null
  /**
   * The strategy state stored with the change set, with the `id@version` of
   * the strategy that wrote it (already upgraded by `migrate`). `null` when
   * no decision stored a state.
   */
  workflow: { strategy: string; state: S } | null
  /**
   * Set when the change set was written by another strategy, or by an older
   * version this one can't `migrate`: core then refuses every decision on it
   * except discarding it.
   */
  stranded?: string
}

export interface DocView<S> {
  collection: string
  id: string
  /** `null` for a document that was never committed. */
  live: LiveView | null
  changeSet: ChangeSetView<S> | null
}

/** A state graph, for the generated Mermaid chart. */
export interface StateGraph {
  nodes: ReadonlyArray<{
    id: string
    label: string
    parent?: string
    parallel?: boolean
    final?: boolean
  }>
  edges: ReadonlyArray<{ from: string; to: string; action: string }>
}

/**
 * A Mermaid `stateDiagram-v2` chart of a strategy's `describe()` graph.
 * Nested nodes become composite states, a parallel node's regions are split
 * with `--`, final nodes lead to `[*]`, and each edge is drawn in the
 * innermost state that holds both ends.
 */
export function stateGraphToMermaid(graph: StateGraph): string {
  const key = (id: string) => id.replace(/[^A-Za-z0-9_]/g, '_')
  const label = (text: string) => text.replace(/"/g, "'")
  const parentOf = new Map<string, string | undefined>(
    graph.nodes.map((n) => [n.id, n.parent]),
  )
  const ancestors = (id: string): Array<string | undefined> => {
    const out: Array<string | undefined> = []
    for (let at = parentOf.get(id); at !== undefined; at = parentOf.get(at))
      out.push(at)
    return [...out, undefined]
  }
  const scopeOf = (from: string, to: string): string | undefined => {
    const toScopes = new Set(ancestors(to))
    if (from === to) return parentOf.get(from)
    return ancestors(from).find((scope) => toScopes.has(scope))
  }
  const lines = ['stateDiagram-v2']
  const render = (parent: string | undefined, depth: number) => {
    const pad = '  '.repeat(depth)
    const children = graph.nodes.filter((n) => n.parent === parent)
    const parallel = graph.nodes.find((n) => n.id === parent)?.parallel
    children.forEach((node, i) => {
      if (parallel && i > 0) lines.push(`${pad}--`)
      lines.push(`${pad}state "${label(node.label)}" as ${key(node.id)}`)
      if (graph.nodes.some((n) => n.parent === node.id)) {
        lines.push(`${pad}state ${key(node.id)} {`)
        render(node.id, depth + 1)
        lines.push(`${pad}}`)
      }
      if (node.final) lines.push(`${pad}${key(node.id)} --> [*]`)
    })
    for (const edge of graph.edges) {
      if (scopeOf(edge.from, edge.to) !== parent) continue
      lines.push(
        `${pad}${key(edge.from)} --> ${key(edge.to)}: ${label(edge.action)}`,
      )
    }
  }
  render(undefined, 1)
  return lines.join('\n')
}

export type Migration<S> = { state: S } | { stranded: string }

/**
 * A document state strategy. `S` is the serializable state of one change
 * set; core stores it next to `id@version` and never interprets it.
 */
export interface DocumentStateStrategy<S = unknown> {
  id: string
  version: number
  /**
   * Actor types allowed to cause `publish` / `unpublish` effects beyond
   * core's floor. Core refuses a publish caused by an `agent` actor unless
   * `agent` is listed here.
   */
  grants?: { publish?: ReadonlyArray<ActorType> }
  decide: (
    ctx: AccessContext,
    doc: DocView<S>,
    action: Action,
  ) => Decision<S> | Promise<Decision<S>>
  availableActions: (
    ctx: AccessContext,
    doc: DocView<S>,
  ) => ReadonlyArray<ActionDescriptor>
  label: (state: S | undefined, doc: DocView<S>) => string
  describe?: () => StateGraph
  /**
   * Upgrades state written by an older version. Without it, change sets from
   * an older version are reported as stranded.
   */
  migrate?: (from: { version: number; state: unknown }) => Migration<S>
}

/**
 * A strategy of any state type, as configured on `defineCms` or a
 * collection.
 */
// oxlint-disable-next-line typescript/no-explicit-any -- S is invariant (decide reads and returns it), so a config slot must accept every S
export type AnyDocumentStateStrategy = DocumentStateStrategy<any>

/** `id@version`, as stored with change-set state. */
export function strategyKey(
  strategy: Pick<DocumentStateStrategy, 'id' | 'version'>,
): string {
  return `${strategy.id}@${strategy.version}`
}

/** Type-safe identity helper for a custom strategy. */
export function defineDocumentStateStrategy<S>(
  strategy: DocumentStateStrategy<S>,
): DocumentStateStrategy<S> {
  return strategy
}

// ---------------------------------------------------------------------------
// Built-in strategies
// ---------------------------------------------------------------------------

function changeOf(action: Action): WriteType {
  const change = action.input?.change
  return change === 'create' || change === 'delete' ? change : 'update'
}

/** Publish when the outcome is published; take a live document down otherwise. */
function visibility(live: LiveView | null, published: boolean): Array<Effect> {
  if (published) return [publish()]
  return live?.published ? [unpublish()] : []
}

function proposedPublished(doc: Record<string, unknown> | undefined): boolean {
  return doc?.published === true
}

/** Commit an incoming change (or the open change set) with matching visibility. */
function commitChange(
  live: LiveView | null,
  change: WriteType,
  doc: Record<string, unknown> | undefined,
  published?: boolean,
): Array<Effect> {
  if (change === 'delete') return [commit()]
  return [commit(), ...visibility(live, published ?? proposedPublished(doc))]
}

function approvedPublished(action: Action, after: Doc): boolean {
  const override = action.input?.publish
  return typeof override === 'boolean' ? override : proposedPublished(after)
}

function scheduledActions(
  doc: DocView<ReviewState>,
  action: Action,
): Decision<never> | null {
  switch (action.type) {
    case 'publish': {
      const cs = doc.changeSet
      const approved = changeSetState(doc) === 'approved'
      if (cs && (approved || action.input?.changeSet === cs.id)) {
        return {
          effects: [
            ...commitChange(doc.live, cs.type, cs.after, true),
            ...(cs.source === 'draft' || approved
              ? []
              : [emit('review.approved')]),
          ],
        }
      }
      return { effects: [publish()] }
    }
    case 'unpublish':
      return { effects: [unpublish(), schedule({ unpublishAt: null })] }
    case 'schedule': {
      if (!doc.changeSet) return { reject: 'There is no change to schedule.' }
      const at = action.input?.publishAt
      return {
        effects: [schedule({ publishAt: typeof at === 'string' ? at : null })],
      }
    }
    default:
      return null
  }
}

/** Discard the open change set; a stale proposal tells its proposer. */
function discardChangeSet(
  doc: DocView<ReviewState>,
  action: Action,
): Decision<never> {
  const cs = doc.changeSet
  if (!cs) return { reject: `There is no change to ${action.type}.` }
  const reason = action.input?.reason
  if (typeof reason === 'string' && cs.source !== 'draft')
    return { effects: [discard(), emit('review.discarded', { reason })] }
  return { effects: [discard()] }
}

function liveLabel(live: LiveView | null): string {
  if (!live) return 'New'
  return live.published ? 'Published' : 'Unpublished'
}

function can(ctx: AccessContext, permission: string): boolean {
  return ctx.permissions.some((p) => p === permission)
}

const ACTIONS: Record<BuiltInActionType, ActionDescriptor> = {
  edit: { type: 'edit', label: 'Save', tone: 'primary' },
  submit: { type: 'submit', label: 'Submit for review', tone: 'primary' },
  draft: { type: 'draft', label: 'Save draft' },
  approve: { type: 'approve', label: 'Approve', tone: 'primary' },
  reject: { type: 'reject', label: 'Reject', tone: 'danger' },
  discard: { type: 'discard', label: 'Discard draft', tone: 'danger' },
  schedule: { type: 'schedule', label: 'Schedule' },
  publish: { type: 'publish', label: 'Publish' },
  unpublish: { type: 'unpublish', label: 'Unpublish' },
  import: { type: 'import', label: 'Import' },
}

const PUBLISH_APPROVED: ActionDescriptor = {
  type: 'publish',
  label: 'Publish',
  tone: 'primary',
}

const DELETE_APPROVED: ActionDescriptor = {
  type: 'publish',
  label: 'Delete',
  tone: 'danger',
}

/**
 * Change-set states of the built-in strategies: a publisher's private
 * `draft`, a proposal `pending_review`, and a proposal a reviewer `approved`
 * that waits for a publisher (live content is untouched until then).
 */
export type ReviewState = 'draft' | 'pending_review' | 'approved'

function changeSetState(doc: DocView<ReviewState>): ReviewState | undefined {
  const cs = doc.changeSet
  if (!cs) return undefined
  return (
    cs.workflow?.state ?? (cs.source === 'draft' ? 'draft' : 'pending_review')
  )
}

function builtInLabel(
  state: ReviewState | undefined,
  doc: DocView<ReviewState>,
): string {
  switch (state ?? changeSetState(doc)) {
    case 'draft':
      return 'Draft'
    case 'pending_review':
      return 'Pending Review'
    case 'approved':
      return 'Approved'
    case undefined:
      return liveLabel(doc.live)
  }
}

const DIRECT_GRAPH: StateGraph = {
  nodes: [
    { id: 'unpublished', label: 'Unpublished' },
    { id: 'published', label: 'Published' },
    { id: 'draft', label: 'Draft' },
  ],
  edges: [
    { from: 'published', to: 'draft', action: 'draft' },
    { from: 'draft', to: 'published', action: 'edit' },
    { from: 'draft', to: 'published', action: 'discard' },
    { from: 'unpublished', to: 'published', action: 'publish' },
    { from: 'published', to: 'unpublished', action: 'unpublish' },
  ],
}

const REVIEW_GRAPH: StateGraph = {
  nodes: [
    { id: 'unpublished', label: 'Unpublished' },
    { id: 'published', label: 'Published' },
    { id: 'draft', label: 'Draft' },
    { id: 'pending_review', label: 'Pending Review' },
    { id: 'approved', label: 'Approved' },
  ],
  edges: [
    { from: 'unpublished', to: 'pending_review', action: 'submit' },
    { from: 'published', to: 'pending_review', action: 'submit' },
    { from: 'published', to: 'draft', action: 'draft' },
    { from: 'draft', to: 'published', action: 'edit' },
    { from: 'draft', to: 'published', action: 'discard' },
    { from: 'pending_review', to: 'approved', action: 'approve' },
    { from: 'pending_review', to: 'published', action: 'approve (publisher)' },
    { from: 'pending_review', to: 'unpublished', action: 'reject' },
    { from: 'approved', to: 'published', action: 'publish' },
    { from: 'approved', to: 'pending_review', action: 'submit' },
    { from: 'approved', to: 'unpublished', action: 'reject' },
    { from: 'unpublished', to: 'published', action: 'publish' },
    { from: 'published', to: 'unpublished', action: 'unpublish' },
  ],
}

export interface ReviewStrategyOptions {
  /**
   * Approve submitted changes at once, as actor `auto-approve` (same shape
   * as `defineCms({ review: { autoApprove } })`, which the default strategy
   * reads). Setting it grants agents the publish its approvals cause.
   */
  autoApprove?: CmsReviewConfig['autoApprove']
  /** Actor types allowed to publish beyond core's floor. */
  grants?: DocumentStateStrategy['grants']
}

async function autoApproves(
  rule: CmsReviewConfig['autoApprove'],
  ctx: AccessContext,
  doc: DocView<ReviewState>,
  action: Action,
): Promise<boolean> {
  if (typeof rule === 'boolean') return rule
  if (typeof rule !== 'function') return false
  const source = action.input?.source
  try {
    return Boolean(
      await rule({
        collection: doc.collection,
        docId: doc.id,
        type: changeOf(action),
        actor: action.by ?? actorOf(ctx).id,
        source: source === 'review' || source === 'draft' ? source : 'agent',
      }),
    )
  } catch {
    return false
  }
}

/**
 * The default strategy: Draft → Pending Review → Approved → Published.
 * Publishers save directly, everyone else proposes changes that wait for
 * review, and publishers can keep a private draft of a published document.
 *
 * A reviewer who can't publish (`review.decide` without `content.publish`)
 * approves a proposal into `approved`; the live document is untouched until
 * a publisher's `publish` (or a scheduled publish) applies it. A reviewer who
 * can publish approves and publishes in one decision.
 */
export function reviewStrategy(
  options: ReviewStrategyOptions = {},
): DocumentStateStrategy<ReviewState> {
  const { autoApprove } = options
  const grants =
    options.grants ??
    (autoApprove !== undefined && autoApprove !== false
      ? { publish: ['agent'] as const }
      : undefined)
  return {
    id: 'review',
    version: 1,
    ...(grants ? { grants } : {}),
    async decide(ctx, doc, action) {
      if (
        action.type === 'publish' &&
        changeSetState(doc) === 'approved' &&
        doc.changeSet?.type === 'delete' &&
        !can(ctx, 'content.delete')
      )
        return { reject: 'Applying an approved deletion needs content.delete.' }
      switch (action.type) {
        case 'edit':
        case 'import':
          return {
            effects: commitChange(doc.live, changeOf(action), action.patch),
          }
        case 'draft':
          return { state: 'draft', effects: [stage()] }
        case 'submit': {
          const change = changeOf(action)
          if (await autoApproves(autoApprove, ctx, doc, action)) {
            return {
              effects: [
                stage(),
                ...commitChange(doc.live, change, action.patch),
                emit('review.approved'),
              ],
            }
          }
          const instruction = action.input?.instruction
          return {
            state: 'pending_review',
            effects: doc.changeSet
              ? [stage()]
              : [
                  stage(),
                  emit('review.submitted', {
                    source: action.input?.source ?? 'agent',
                    ...(typeof instruction === 'string' && instruction
                      ? { instruction }
                      : {}),
                  }),
                ],
          }
        }
        case 'approve': {
          const cs = doc.changeSet
          if (!cs) return { reject: 'There is no change to approve.' }
          const approved = changeSetState(doc) === 'approved'
          if (!can(ctx, 'content.publish')) {
            if (!can(ctx, 'review.decide'))
              return { reject: 'Approving a change needs review.decide.' }
            if (approved)
              return {
                reject: 'This change is approved and waits for a publisher.',
              }
            return { state: 'approved', effects: [emit('review.approved')] }
          }
          return {
            effects: [
              ...commitChange(
                doc.live,
                cs.type,
                cs.after,
                approvedPublished(action, cs.after),
              ),
              ...(approved ? [] : [emit('review.approved')]),
            ],
          }
        }
        case 'reject':
          if (!doc.changeSet) return { reject: 'There is no change to reject.' }
          return { effects: [discard(), emit('review.rejected')] }
        case 'discard':
          return discardChangeSet(doc, action)
        default:
          return (
            scheduledActions(doc, action) ?? {
              reject: `The review strategy has no "${action.type}" action.`,
            }
          )
      }
    },
    availableActions(ctx, doc) {
      const out: Array<ActionDescriptor> = []
      const state = changeSetState(doc)
      const agent = actorOf(ctx).type === 'agent'
      const decides = can(ctx, 'review.decide') && !agent
      if (state === 'pending_review' && decides)
        out.push(ACTIONS.approve, ACTIONS.reject)
      if (state === 'approved') {
        const deletes = doc.changeSet?.type === 'delete'
        if (can(ctx, deletes ? 'content.delete' : 'content.publish') && !agent)
          out.push(deletes ? DELETE_APPROVED : PUBLISH_APPROVED)
        if (decides) out.push(ACTIONS.reject)
      }
      if (can(ctx, 'content.publish') && !agent) {
        out.push(ACTIONS.edit)
        if (doc.live?.published) out.push(ACTIONS.draft)
        if (state === 'draft') out.push(ACTIONS.discard)
        if (state && doc.live?.published) out.push(ACTIONS.schedule)
      } else if (can(ctx, 'content.write') || agent) {
        out.push(ACTIONS.submit)
      }
      return out
    },
    label: builtInLabel,
    describe: () => REVIEW_GRAPH,
  }
}

export interface DirectStrategyOptions {
  /** Actor types allowed to publish beyond core's floor (agents need it). */
  grants?: DocumentStateStrategy['grants']
}

/**
 * No review: every save, submission and import commits at once, published
 * or not as the document says. Drafts still work, and an open change set can
 * still be approved, rejected or discarded.
 *
 * Agents can't publish under `direct` unless `grants.publish` lists `agent`.
 */
export function directStrategy(
  options: DirectStrategyOptions = {},
): DocumentStateStrategy<ReviewState> {
  return {
    id: 'direct',
    version: 1,
    ...(options.grants ? { grants: options.grants } : {}),
    decide(_ctx, doc, action) {
      switch (action.type) {
        case 'edit':
        case 'submit':
        case 'import':
          return {
            effects: commitChange(doc.live, changeOf(action), action.patch),
          }
        case 'draft':
          return { state: 'draft', effects: [stage()] }
        case 'approve': {
          const cs = doc.changeSet
          if (!cs) return { reject: 'There is no change to approve.' }
          return {
            effects: commitChange(
              doc.live,
              cs.type,
              cs.after,
              approvedPublished(action, cs.after),
            ),
          }
        }
        case 'reject':
        case 'discard':
          if (!doc.changeSet)
            return { reject: `There is no change to ${action.type}.` }
          return { effects: [discard()] }
        default:
          return (
            scheduledActions(doc, action) ?? {
              reject: `The direct strategy has no "${action.type}" action.`,
            }
          )
      }
    },
    availableActions(ctx, doc) {
      const out: Array<ActionDescriptor> = []
      if (!can(ctx, 'content.write')) return out
      out.push(ACTIONS.edit)
      if (doc.live?.published) out.push(ACTIONS.draft)
      const state = changeSetState(doc)
      if (state === 'draft') out.push(ACTIONS.discard)
      if (state === 'pending_review' && can(ctx, 'review.decide'))
        out.push(ACTIONS.approve, ACTIONS.reject)
      if (state && doc.live?.published) out.push(ACTIONS.schedule)
      return out
    },
    label: builtInLabel,
    describe: () => DIRECT_GRAPH,
  }
}
