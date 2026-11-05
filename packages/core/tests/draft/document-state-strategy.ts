/**
 * DRAFT document state strategy API (phase 0 of the core API refactor).
 *
 * Test-local on purpose: nothing here is exported from `src`. Phase 4a
 * promotes these types (and the effect constructors) into
 * `@tanstack/cms-core` once core has an effect executor. Until then they are
 * the contract the parallel-approval acceptance spec is written against.
 *
 * The decided model: core owns the live record (`documents.published`, the
 * schedule columns, revisions). A strategy owns only the workflow of the one
 * coalesced pending change set per document, and asks core to act through
 * effects.
 */

// ---------------------------------------------------------------------------
// Access context (phase 2). The actor shape waits for the task 8 review.
// ---------------------------------------------------------------------------

export type ActorType =
  | 'anonymous'
  | 'user'
  | 'agent'
  | 'system'
  | 'scheduler'
  | 'import'

export interface Actor {
  type: ActorType
  /** Attribution id written to audit rows, e.g. `user:lee`, `agent:enrich`. */
  id: string
  roles: ReadonlyArray<string>
}

/**
 * `live` reads what readers see (`published` is true). `preview` and `edit`
 * read the change set overlay.
 */
export type ReadMode = 'live' | 'preview' | 'edit'

export interface AccessContext {
  actor: Actor
  mode: ReadMode
}

export function publicContext(): AccessContext {
  return {
    actor: { type: 'anonymous', id: 'anonymous', roles: [] },
    mode: 'live',
  }
}

export function userContext(
  id: string,
  roles: ReadonlyArray<string>,
  mode: ReadMode = 'edit',
): AccessContext {
  return { actor: { type: 'user', id, roles }, mode }
}

export function agentContext(
  name: string,
  roles: ReadonlyArray<string> = ['author'],
): AccessContext {
  return { actor: { type: 'agent', id: `agent:${name}`, roles }, mode: 'edit' }
}

/** `reason` is required so privileged contexts stay greppable in review. */
export function systemContext(reason: string): AccessContext {
  return {
    actor: { type: 'system', id: `system:${reason}`, roles: [] },
    mode: 'edit',
  }
}

/** The context core's scheduler acts under when a scheduled time comes due. */
export function schedulerContext(): AccessContext {
  return {
    actor: { type: 'scheduler', id: 'scheduler', roles: [] },
    mode: 'edit',
  }
}

// ---------------------------------------------------------------------------
// Effects: the only way a strategy changes anything.
// ---------------------------------------------------------------------------

export type Effect =
  /** Keep the incoming change in the doc's (coalesced) change set. */
  | { type: 'stage' }
  /** Apply the change set as a new revision. Consumes the change set. */
  | { type: 'commit' }
  /** Make a revision live. Default: the one just committed. */
  | { type: 'publish'; revision?: number }
  | { type: 'unpublish' }
  | { type: 'schedule'; publishAt?: string; unpublishAt?: string }
  /** Drop the change set. */
  | { type: 'discard' }
  /** Strategy-named event through the outbox. */
  | { type: 'emit'; event: string; payload?: unknown }

export const stage = (): Effect => ({ type: 'stage' })
export const commit = (): Effect => ({ type: 'commit' })
export const publish = (revision?: number): Effect =>
  revision === undefined ? { type: 'publish' } : { type: 'publish', revision }
export const unpublish = (): Effect => ({ type: 'unpublish' })
export const schedule = (at: {
  publishAt?: string
  unpublishAt?: string
}): Effect => ({ type: 'schedule', ...at })
export const discard = (): Effect => ({ type: 'discard' })
export const emit = (event: string, payload?: unknown): Effect =>
  payload === undefined
    ? { type: 'emit', event }
    : { type: 'emit', event, payload }

export type Decision<S> =
  | { state?: S; effects?: ReadonlyArray<Effect> }
  | { reject: string }

// ---------------------------------------------------------------------------
// What the strategy sees and receives.
// ---------------------------------------------------------------------------

export interface Action {
  /** `edit`, or a strategy-defined verb such as `approve:legal`. */
  type: string
  /** The incoming field changes, for `edit`. */
  patch?: Record<string, unknown>
  /** Verb arguments, e.g. a requested `publishAt`. */
  input?: Record<string, unknown>
}

export interface ActionDescriptor {
  type: string
  label: string
  tone?: 'default' | 'primary' | 'danger'
}

/** Core-owned live record. `null` for a document that was never committed. */
export interface LiveView {
  doc: Record<string, unknown>
  revision: number
  published: boolean
  publishAt: string | null
  unpublishAt: string | null
}

export interface ChangeSetView<S> {
  id: string
  actor: string
  after: Record<string, unknown>
  baseRevision: number | null
  workflow: {
    /** `id@version` of the strategy that wrote `state`. */
    strategy: string
    state: S
  }
}

export interface DocView<S> {
  collection: string
  id: string
  live: LiveView | null
  changeSet: ChangeSetView<S> | null
}

/** A graph for the generated Mermaid chart. */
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

export type Migration<S> = { state: S } | { stranded: string }

/**
 * `S` is the strategy's serializable state for one change set. Core stores it
 * verbatim next to `strategy@version` and never interprets it.
 */
export interface DocumentStateStrategy<S> {
  id: string
  version: number
  /**
   * Actor types allowed to cause `publish`/`unpublish` effects beyond core's
   * floor. Core rejects a publish caused by an `agent` actor unless `agent`
   * is listed here.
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
   * Called by core at boot for change sets written by an older version.
   * Without it, every older in-flight change set is reported as stranded.
   */
  migrate?: (from: { version: number; state: unknown }) => Migration<S>
}

export function strategyKey(
  strategy: Pick<DocumentStateStrategy<unknown>, 'id' | 'version'>,
): string {
  return `${strategy.id}@${strategy.version}`
}
