/**
 * DRAFT core-side surface the document state strategy acceptance spec drives.
 *
 * The strategy types are real since phase 4a (re-exported through
 * `./document-state-strategy`), and so are the effect executor and the
 * scheduler firing `publish` as the `scheduler` actor. `createAcceptanceHarness`
 * still rejects, because the spec needs what lands later:
 *
 * - 4b: strategy state persisted with the change set (`workflow_strategy` /
 *   `workflow_state` on `pending`, so `ChangeSetView.workflow` is not
 *   `null`); transition fields on `audit` (`from`, `to`, `effects`, a
 *   refusal's `reason`) behind `AuditRow`; change-set scheduling (a
 *   `schedule` effect on a live doc's change set, and the sweep that fires
 *   `publish` for it); stranded change-set detection for `stranded()`.
 * - 4c: the spec shipped as an exported, runner-injected suite (like
 *   `runStorageConformance`) so `store-libsql` and `store-postgres` run it,
 *   this harness implemented on the public engine calls, and the `.skip`
 *   removed.
 *
 * Keep this file thin: it should map one-to-one onto public engine calls, so
 * the spec never reaches into core internals.
 */
import type {
  AccessContext,
  Action,
  ActionDescriptor,
  ChangeSetView,
  DocumentStateStrategy,
  Effect,
} from './document-state-strategy'

export type StorageDialect = 'libsql' | 'postgres'

export interface LiveRead {
  doc: Record<string, unknown>
  revision: number
  published: boolean
}

export type ActResult<S> =
  | { ok: true; state: S | undefined; effects: ReadonlyArray<Effect> }
  | { ok: false; reason: string }

export interface AuditRow {
  changeSet: string | null
  actor: string
  action: string
  from: unknown
  to: unknown
  effects: ReadonlyArray<Effect>
}

export interface OutboxEvent {
  type: string
  collection: string
  id: string
  actor: string
  payload?: unknown
}

export interface StrandedChangeSet {
  collection: string
  id: string
  changeSet: string
  /** `id@version` the change set was written with. */
  strategy: string
  reason: string
}

export interface DocRef {
  collection: string
  id: string
}

/** What `cms.as(ctx)` will offer for this spec. */
export interface BoundHandle<S> {
  /** Honors the context mode: `live` reads the core-owned live record. */
  get: (ref: DocRef) => Promise<LiveRead | null>
  act: (ref: DocRef & { action: Action }) => Promise<ActResult<S>>
  availableActions: (ref: DocRef) => Promise<ReadonlyArray<ActionDescriptor>>
}

export interface AcceptanceHarness<S> {
  as: (ctx: AccessContext) => BoundHandle<S>
  /** Seeds a committed document directly, outside any strategy. */
  seed: (
    ref: DocRef & {
      doc: Record<string, unknown>
      revision: number
      published: boolean
    },
  ) => Promise<void>
  changeSet: (ref: DocRef) => Promise<ChangeSetView<S> | null>
  audit: (ref: DocRef) => Promise<ReadonlyArray<AuditRow>>
  /** Everything enqueued in the outbox since the harness started. */
  events: () => Promise<ReadonlyArray<OutboxEvent>>
  /** Runs one scheduler sweep as if the clock read `nowIso`. */
  runScheduler: (nowIso: string) => Promise<void>
  /** Closes the engine and boots a new one over the same storage. */
  restart: <S2>(options?: {
    strategy?: DocumentStateStrategy<S2>
  }) => Promise<AcceptanceHarness<S2>>
  /** The boot report of change sets the current strategy can't interpret. */
  strandedChangeSets: () => Promise<ReadonlyArray<StrandedChangeSet>>
  /** Idempotent; `restart` closes the harness it was called on. */
  close: () => Promise<void>
}

export interface AcceptanceHarnessOptions<S> {
  storage: StorageDialect
  collection: string
  strategy: DocumentStateStrategy<S>
}

export function createAcceptanceHarness<S>(
  options: AcceptanceHarnessOptions<S>,
): Promise<AcceptanceHarness<S>> {
  return Promise.reject(
    new Error(
      `createAcceptanceHarness(${options.storage}, ${options.strategy.id}@${options.strategy.version}) lands in phase 4 of the core API refactor`,
    ),
  )
}
