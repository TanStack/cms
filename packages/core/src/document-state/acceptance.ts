/**
 * The document state strategy acceptance suite: legal and editorial approval
 * in parallel on one change set (steps 1–11), plus core's rules. Every
 * storage adapter runs it, so a strategy behaves the same on every backend:
 *
 * ```ts
 * import { afterEach, beforeEach, describe, expect, it } from 'vitest'
 * import { runDocumentStateAcceptance } from '@tanstack/cms-core/document-state/acceptance'
 *
 * runDocumentStateAcceptance(
 *   'libsql',
 *   {
 *     database: () => {
 *       const url = `file:${tempFile()}`
 *       return () => createLibsqlStorage({ url })
 *     },
 *     strategies: { legalReview, legalReviewV2, legalReviewV2WithoutMigrate },
 *   },
 *   { describe, it, expect, beforeEach, afterEach },
 * )
 * ```
 *
 * The test runner and the strategies are injected, so this module depends on
 * neither a test framework nor XState. The reference strategies are the
 * XState example in the docs ("Custom Document State Strategies"). The suite
 * drives only the public engine calls.
 */
import { defineCms, defineEventHandler, isCmsError } from '../index'
import {
  accessContext,
  actOnDocument,
  availableDocumentActions,
  closeStore,
  getStorage,
  listAudit,
  listStrandedChangeSets,
  publicContext,
  readChangeSet,
  getAs,
  runEventDispatch,
  runScheduledPublishing,
  systemContext,
} from '../server'
import {
  commit,
  emit,
  publish,
  schedule,
  stage,
  strategyKey,
} from '../document-state'
import type {
  AccessContext,
  Action,
  ActionDescriptor,
  AnyDocumentStateStrategy,
  ChangeSetView,
  DocumentStateStrategy,
  Effect,
} from '../index'
import type { CmsSession } from '../lib/auth'
import type { Permission } from '../lib/access'
import type { StorageAdapter } from '../storage/types'

/* oxlint-disable typescript/no-explicit-any -- minimal structural typing for an injected test runner */
export interface AcceptanceRunner {
  describe: (name: string, fn: () => void) => void
  it: (name: string, fn: () => Promise<void>) => void
  beforeEach: (fn: () => Promise<void>) => void
  afterEach: (fn: () => Promise<void>) => void
  expect: ((value: unknown) => any) & {
    objectContaining: (value: object) => any
  }
}
/* oxlint-enable typescript/no-explicit-any */

/**
 * The parallel-approval strategy under test, in its three versions:
 *
 * - `legalReview` (`legal-review@1`): an author's `edit` stages the change
 *   set with `{ review: { legal: 'pending', editorial: 'pending' } }`;
 *   `approve:legal` (role `legal`) and `approve:editorial` (role `editor`)
 *   land in either order; the last one commits and publishes, or schedules
 *   the author's `input.publishAt`, which the scheduler's `publish` fires; a
 *   reject moves to `changesRequested` and emits `legal-review.rejected`; a
 *   new edit resets both approvals.
 * - `legalReviewV2` (`@2`): drops `changesRequested`; its `migrate` moves
 *   such change sets back to both approvals pending.
 * - `legalReviewV2WithoutMigrate`: `@2` with no `migrate`.
 */
export interface ParallelApprovalStrategies {
  legalReview: AnyDocumentStateStrategy
  legalReviewV2: AnyDocumentStateStrategy
  legalReviewV2WithoutMigrate: AnyDocumentStateStrategy
}

export interface DocumentStateAcceptanceOptions {
  /**
   * A new, empty database for one test. Returns an opener: core calls it on
   * boot and again on every restart, and each adapter it returns must see
   * the same data.
   */
  database: () => () => StorageAdapter
  strategies: ParallelApprovalStrategies
}

interface DocRef {
  collection: string
  id: string
}

interface LiveRead {
  doc: Record<string, unknown>
  revision: number
  published: boolean
}

type ActResult =
  | { ok: true; state: unknown; effects: ReadonlyArray<Effect> }
  | { ok: false; reason: string }

interface AuditRow {
  changeSet: string | null
  actor: string
  action: string
  from: unknown
  to: unknown
  effects: ReadonlyArray<unknown>
}

interface OutboxEvent {
  type: string
  collection: string
  id: string
  actor: string
  payload?: unknown
}

interface StrandedChangeSet {
  collection: string
  id: string
  changeSet: string
  strategy: string
  reason: string
}

interface BoundHandle {
  /** Honors the context's mode: a `live` context reads the published record. */
  get: (ref: DocRef) => Promise<LiveRead | null>
  act: (ref: DocRef & { action: Action }) => Promise<ActResult>
  availableActions: (ref: DocRef) => Promise<ReadonlyArray<ActionDescriptor>>
}

interface AcceptanceHarness {
  as: (ctx: AccessContext) => BoundHandle
  /** Seeds a committed document straight into storage, outside any strategy. */
  seed: (
    ref: DocRef & {
      doc: Record<string, unknown>
      revision: number
      published: boolean
    },
  ) => Promise<void>
  changeSet: (ref: DocRef) => Promise<ChangeSetView<unknown> | null>
  /** The document's audit rows, oldest first. */
  audit: (ref: DocRef) => Promise<ReadonlyArray<AuditRow>>
  /** Everything enqueued in the outbox since this harness booted. */
  events: () => Promise<ReadonlyArray<OutboxEvent>>
  /** Runs one scheduler sweep as if the clock read `nowIso`. */
  runScheduler: (nowIso: string) => Promise<void>
  /** Closes this engine and boots a new one over the same database. */
  restart: (options?: {
    strategy?: AnyDocumentStateStrategy
  }) => Promise<AcceptanceHarness>
  strandedChangeSets: () => Promise<ReadonlyArray<StrandedChangeSet>>
  /** Idempotent; `restart` closes the harness it was called on. */
  close: () => Promise<void>
}

const COLLECTION = 'post'

/** The events the suite reads back from the outbox. */
const OUTBOX_EVENTS = [
  'document.created',
  'document.updated',
  'document.published',
  'document.unpublished',
  'document.deleted',
  'legal-review.rejected',
] as const

/** Past every time the suite schedules, so a drain delivers everything. */
const DRAIN_AT = '3000-01-01T00:00:00.000Z'

/**
 * Who may act is the strategy's call in this suite: every signed-in actor
 * holds the permissions core checks before a decision writes live content,
 * and the strategy's guards read the role.
 */
const PERMISSIONS: ReadonlyArray<Permission> = [
  'content.read',
  'content.write',
  'content.publish',
  'review.decide',
]

function session(id: string, role: string): CmsSession {
  return {
    isAuthenticated: true,
    isAdmin: false,
    role,
    permissions: [...PERMISSIONS],
    user: { id },
  }
}

const userContext = (id: string, role: string): AccessContext =>
  accessContext({ session: session(id, role), mode: 'edit' })

const agentContext = (name: string, role = 'author'): AccessContext => {
  const agent = `agent:${name}`
  return accessContext({ session: session(agent, role), agent, mode: 'edit' })
}

const schedulerContext = (): AccessContext =>
  systemContext('scheduled publishing', { actor: 'scheduler' })

async function bootHarness(
  open: () => StorageAdapter,
  strategy: AnyDocumentStateStrategy,
): Promise<AcceptanceHarness> {
  const delivered: Array<OutboxEvent> = []
  defineCms({
    storage: open(),
    collections: [
      {
        name: COLLECTION,
        label: 'Posts',
        titleField: 'title',
        fields: [
          { name: 'title', label: 'Title', type: 'text' },
          { name: 'published', label: 'Published', type: 'boolean' },
        ],
        documentState: strategy,
      },
    ],
    blockTypes: [],
    events: { dispatch: 'manual' },
    eventHandlers: OUTBOX_EVENTS.map((type) =>
      defineEventHandler({
        id: `acceptance-${type}`,
        on: type,
        run: ({ event }) => {
          delivered.push({
            type: event.type,
            collection: event.collection ?? '',
            id: event.documentId ?? '',
            actor: event.actor,
            ...(event.payload === undefined ? {} : { payload: event.payload }),
          })
        },
      }),
    ),
  })
  await getStorage()
  let closed = false

  const drain = async () => {
    await runEventDispatch({ now: DRAIN_AT })
  }

  const harness: AcceptanceHarness = {
    as: (ctx) => ({
      async get(ref) {
        const doc = (
          await getAs(ctx, {
            collection: ref.collection,
            id: ref.id,
            staged: false,
            populate: false,
          })
        )?.doc
        if (!doc) return null
        return {
          doc,
          revision: typeof doc._revision === 'number' ? doc._revision : 0,
          published: Boolean(doc.published),
        }
      },
      async act(ref) {
        try {
          const outcome = await actOnDocument(ctx, ref)
          return { ok: true, state: outcome.state, effects: outcome.effects }
        } catch (err) {
          if (isCmsError(err)) return { ok: false, reason: err.message }
          throw err
        }
      },
      availableActions: (ref) =>
        availableDocumentActions(ctx, ref.collection, ref.id),
    }),
    async seed({ collection, id, doc, revision, published }) {
      const storage = await getStorage()
      const at = new Date().toISOString()
      const stored = { ...doc, published, _revision: revision, _updatedAt: at }
      await storage.transaction(async (tx) => {
        await tx.putDocument(
          { collection, id, doc: stored, updatedAt: at },
          {
            title: String(doc.title ?? id),
            published,
            slug: null,
            locale: 'en',
            publishAt: null,
            unpublishAt: null,
            deletedAt: null,
          },
        )
        await tx.insertRevision({
          id: `${collection}:${id}:${revision}`,
          collection,
          docId: id,
          revision,
          doc: stored,
          actor: 'seed',
          createdAt: at,
        })
      })
    },
    changeSet: (ref) => readChangeSet(ref.collection, ref.id),
    async audit(ref) {
      const entries = await listAudit({ limit: 1000 })
      return entries
        .filter((e) => e.collection === ref.collection && e.docId === ref.id)
        .reverse()
        .map((e) => ({
          changeSet: e.changeSet ?? null,
          actor: e.actor,
          action: e.action ?? '',
          from: e.from ?? null,
          to: e.to ?? null,
          effects: e.effects ?? [],
        }))
    },
    async events() {
      await drain()
      return [...delivered]
    },
    async runScheduler(nowIso) {
      await runScheduledPublishing(nowIso)
    },
    async restart(options) {
      await harness.close()
      return bootHarness(open, options?.strategy ?? strategy)
    },
    async strandedChangeSets() {
      return (await listStrandedChangeSets()).map(({ pending, reason }) => ({
        collection: pending.collection,
        id: pending.docId,
        changeSet: pending.id,
        strategy: pending.workflow?.strategy ?? '',
        reason,
      }))
    },
    async close() {
      if (closed) return
      closed = true
      await drain()
      await closeStore()
    },
  }
  return harness
}

const p1: DocRef = { collection: COLLECTION, id: 'p1' }
const p2: DocRef = { collection: COLLECTION, id: 'p2' }

const bothPending = { review: { legal: 'pending', editorial: 'pending' } }
const legalApproved = { review: { legal: 'approved', editorial: 'pending' } }
const editorialApproved = {
  review: { legal: 'pending', editorial: 'approved' },
}

/** Far ahead, so the store's own throttled sweep (real clock) never fires it. */
const PUBLISH_AT = '2999-12-01T09:00:00.000Z'
const BEFORE_PUBLISH_AT = '2999-11-30T09:00:00.000Z'

/**
 * Register the acceptance suite as one `describe` block named after
 * `name`. Pass `describe.skip` (e.g. Postgres without a URL) to skip it.
 */
export function runDocumentStateAcceptance(
  name: string,
  options: DocumentStateAcceptanceOptions,
  runner: AcceptanceRunner,
): void {
  const { describe, it, expect, beforeEach, afterEach } = runner
  const { legalReview, legalReviewV2, legalReviewV2WithoutMigrate } =
    options.strategies

  const author = userContext('user:ada', 'author')
  const lawyer = userContext('user:lee', 'legal')
  const editor = userContext('user:eve', 'editor')
  const reader = publicContext()

  describe(`document state strategy acceptance: parallel approval (${name})`, () => {
    let cms: AcceptanceHarness

    beforeEach(async () => {
      cms = await bootHarness(options.database(), legalReview)
      await cms.seed({
        ...p1,
        doc: { title: 'Hello' },
        revision: 3,
        published: true,
      })
    })

    afterEach(async () => {
      await cms.close()
    })

    const liveTitle = async (ref: DocRef = p1) =>
      (await cms.as(reader).get(ref))?.doc.title

    const edit = (title: string, input?: Record<string, unknown>) =>
      cms.as(author).act({
        ...p1,
        action: { type: 'edit', patch: { title }, ...(input ? { input } : {}) },
      })

    const act = (ctx: AccessContext, type: string) =>
      cms.as(ctx).act({ ...p1, action: { type } })

    const actionTypes = async (ctx: AccessContext) =>
      (await cms.as(ctx).availableActions(p1)).map((a) => a.type)

    const documentEvents = async () =>
      (await cms.events()).filter((e) => e.type.startsWith('document.'))

    const stateOf = async () =>
      (
        (await cms.changeSet(p1))?.workflow?.state as
          | { value: unknown }
          | undefined
      )?.value

    it('1. an author edit stages a change set with both approvals pending; live is untouched', async () => {
      const result = await edit('Hello, world')

      expect(result).toMatchObject({ ok: true, effects: [stage()] })
      expect(result.ok && (result.state as { value: unknown }).value).toEqual(
        bothPending,
      )

      expect(await cms.changeSet(p1)).toMatchObject({
        actor: 'user:ada',
        after: { title: 'Hello, world' },
        baseRevision: 3,
        workflow: {
          strategy: strategyKey(legalReview),
          state: { value: bothPending },
        },
      })
      expect(await liveTitle()).toBe('Hello')
      expect(await cms.as(reader).get(p1)).toMatchObject({
        revision: 3,
        published: true,
      })
    })

    it("2. availableActions are per actor: each reviewer sees only their region's pair, the author sees neither", async () => {
      await edit('Hello, world')

      expect(await actionTypes(lawyer)).toEqual([
        'approve:legal',
        'reject:legal',
      ])
      expect(await actionTypes(editor)).toEqual([
        'approve:editorial',
        'reject:editorial',
      ])
      const authorActions = await actionTypes(author)
      for (const type of [
        'approve:legal',
        'reject:legal',
        'approve:editorial',
        'reject:editorial',
      ])
        expect(authorActions).not.toContain(type)
      // A system context is privileged for core, not a reviewer for the strategy.
      expect(await actionTypes(systemContext('acceptance-spec'))).toEqual([])

      // A verb the strategy didn't offer is refused, and nothing changes.
      expect(await act(author, 'approve:legal')).toMatchObject({ ok: false })
      expect(await stateOf()).toEqual(bothPending)
    })

    describe('3. approvals land in either order', () => {
      it('legal first, then editorial', async () => {
        await edit('Hello, world')
        expect(await act(lawyer, 'approve:legal')).toMatchObject({
          ok: true,
          state: { value: legalApproved },
          effects: [],
        })
        expect(await act(editor, 'approve:editorial')).toMatchObject({
          ok: true,
          effects: [commit(), publish()],
        })
      })

      it('editorial first, then legal', async () => {
        await edit('Hello, world')
        expect(await act(editor, 'approve:editorial')).toMatchObject({
          ok: true,
          state: { value: editorialApproved },
          effects: [],
        })
        expect(await act(lawyer, 'approve:legal')).toMatchObject({
          ok: true,
          effects: [commit(), publish()],
        })
      })

      it('either reviewer may reject; legal-review@1 sends the change set back to the author', async () => {
        await edit('Hello, world')
        await act(editor, 'approve:editorial')

        expect(await act(lawyer, 'reject:legal')).toMatchObject({
          ok: true,
          state: { value: 'changesRequested' },
          effects: [emit('legal-review.rejected', { region: 'legal' })],
        })
        expect(await cms.changeSet(p1)).toMatchObject({
          after: { title: 'Hello, world' },
          workflow: { state: { value: 'changesRequested' } },
        })
        expect(await actionTypes(editor)).toEqual([])
        expect(await actionTypes(author)).toEqual(['edit', 'discard'])
        expect(await liveTitle()).toBe('Hello')
        expect(
          (await cms.events()).filter(
            (e) => e.type === 'legal-review.rejected',
          ),
        ).toEqual([expect.objectContaining({ id: 'p1', actor: 'user:lee' })])
      })
    })

    it('4. a new edit during partial approval reaches decide as `edit`; legal-review@1 resets both approvals', async () => {
      await edit('Hello, world')
      await act(lawyer, 'approve:legal')

      const result = await edit('Hello, world!')

      expect(result).toMatchObject({
        ok: true,
        state: { value: bothPending },
        effects: [stage()],
      })
      expect(await cms.changeSet(p1)).toMatchObject({
        after: { title: 'Hello, world!' },
        workflow: { state: { value: bothPending } },
      })
      expect(await actionTypes(lawyer)).toEqual([
        'approve:legal',
        'reject:legal',
      ])
    })

    it('5. the final approval commits and publishes; only then does live change, and `published` stays true', async () => {
      await edit('Hello, world')
      expect(await cms.as(reader).get(p1)).toMatchObject({ published: true })

      await act(lawyer, 'approve:legal')
      expect(await liveTitle()).toBe('Hello')
      expect(await cms.as(reader).get(p1)).toMatchObject({ published: true })

      const final = await act(editor, 'approve:editorial')

      expect(final).toMatchObject({ ok: true, effects: [commit(), publish()] })
      expect(await cms.as(reader).get(p1)).toEqual({
        doc: expect.objectContaining({ title: 'Hello, world' }),
        revision: 4,
        published: true,
      })
      // `commit` consumes the coalesced change set.
      expect(await cms.changeSet(p1)).toBeNull()
    })

    it('6. core rejects a decision that commits on a live doc without publishing, atomically', async () => {
      const commitOnly: DocumentStateStrategy<'edited'> = {
        id: 'commit-only',
        version: 1,
        decide: () => ({ state: 'edited', effects: [commit()] }),
        availableActions: () => [],
        label: () => 'Edited',
      }
      const broken = await cms.restart({ strategy: commitOnly })

      const result = await broken.as(author).act({
        ...p1,
        action: { type: 'edit', patch: { title: 'Sneaky' } },
      })

      expect(result).toMatchObject({ ok: false })
      expect(await broken.as(reader).get(p1)).toMatchObject({
        doc: { title: 'Hello' },
        revision: 3,
        published: true,
      })
      expect(await broken.changeSet(p1)).toBeNull()
      expect(
        (await broken.events()).filter((e) => e.type.startsWith('document.')),
      ).toEqual([])
      await broken.close()
    })

    it('7. every decision writes an audit row (actor, action, from/to, effects); core emits the content event once', async () => {
      await edit('Hello, world')
      await act(lawyer, 'approve:legal')
      await act(editor, 'approve:editorial')

      expect(await cms.audit(p1)).toEqual([
        expect.objectContaining({
          actor: 'user:ada',
          action: 'edit',
          from: null,
          to: expect.objectContaining({ value: bothPending }),
          effects: [stage()],
        }),
        expect.objectContaining({
          actor: 'user:lee',
          action: 'approve:legal',
          from: expect.objectContaining({ value: bothPending }),
          to: expect.objectContaining({ value: legalApproved }),
          effects: [],
        }),
        expect.objectContaining({
          actor: 'user:eve',
          action: 'approve:editorial',
          from: expect.objectContaining({ value: legalApproved }),
          to: expect.objectContaining({ value: 'published' }),
          effects: [commit(), publish()],
        }),
      ])
      // Audit is core's job: no strategy effect asked for it. The document
      // stayed live, so core emits `document.updated`; `document.published`
      // means it went live.
      expect(await documentEvents()).toEqual([
        expect.objectContaining({
          type: 'document.updated',
          collection: COLLECTION,
          id: 'p1',
          actor: 'user:eve',
        }),
      ])
    })

    it("8. scheduling: approvals schedule the author's publishAt; the scheduler fires `publish` as actor `scheduler`", async () => {
      await edit('Hello, world', { publishAt: PUBLISH_AT })
      await act(lawyer, 'approve:legal')

      expect(await act(editor, 'approve:editorial')).toMatchObject({
        ok: true,
        state: { value: 'scheduled' },
        effects: [schedule({ publishAt: PUBLISH_AT })],
      })
      expect(await liveTitle()).toBe('Hello')
      expect(await cms.changeSet(p1)).toMatchObject({ publishAt: PUBLISH_AT })
      // Only the scheduler can fire the scheduled publish.
      expect(await actionTypes(author)).not.toContain('publish')
      expect(await actionTypes(schedulerContext())).toEqual(['publish'])

      await cms.runScheduler(BEFORE_PUBLISH_AT)
      expect(await liveTitle()).toBe('Hello')
      expect(await stateOf()).toBe('scheduled')

      await cms.runScheduler(PUBLISH_AT)
      expect(await liveTitle()).toBe('Hello, world')
      expect(await cms.changeSet(p1)).toBeNull()

      const audit = await cms.audit(p1)
      expect(audit.at(-1)).toMatchObject({
        actor: 'scheduler',
        action: 'publish',
        effects: [commit(), publish()],
      })
      expect(await documentEvents()).toEqual([
        expect.objectContaining({
          type: 'document.updated',
          id: 'p1',
          actor: 'scheduler',
        }),
      ])
    })

    it('9. strategy state survives a serialize/restart round trip', async () => {
      await edit('Hello, world')
      await act(lawyer, 'approve:legal')
      const before = await cms.changeSet(p1)

      cms = await cms.restart()

      expect(await cms.changeSet(p1)).toEqual(before)
      expect(await actionTypes(lawyer)).toEqual([])
      expect(await actionTypes(editor)).toEqual([
        'approve:editorial',
        'reject:editorial',
      ])
      expect(await act(editor, 'approve:editorial')).toMatchObject({
        ok: true,
        effects: [commit(), publish()],
      })
      expect(await liveTitle()).toBe('Hello, world')
    })

    describe('11. bumping the strategy version', () => {
      beforeEach(async () => {
        await cms.seed({
          ...p2,
          doc: { title: 'Untouched' },
          revision: 1,
          published: true,
        })
        await edit('Hello, world')
        await act(lawyer, 'reject:legal')
        expect(await stateOf()).toBe('changesRequested')
      })

      it('@2 without `migrate` reports the in-flight @1 change set as stranded; published docs are unaffected', async () => {
        cms = await cms.restart({ strategy: legalReviewV2WithoutMigrate })

        expect(await cms.strandedChangeSets()).toEqual([
          expect.objectContaining({
            collection: COLLECTION,
            id: 'p1',
            strategy: strategyKey(legalReview),
          }),
        ])
        expect(await liveTitle(p1)).toBe('Hello')
        expect(await liveTitle(p2)).toBe('Untouched')
        // Core does not guess: acting on a stranded change set is refused.
        expect(
          await cms
            .as(author)
            .act({ ...p1, action: { type: 'edit', patch: { title: 'x' } } }),
        ).toMatchObject({ ok: false })
      })

      it('@2 with `migrate` moves the removed state forward at boot', async () => {
        cms = await cms.restart({ strategy: legalReviewV2 })

        expect(await cms.strandedChangeSets()).toEqual([])
        expect(await cms.changeSet(p1)).toMatchObject({
          after: { title: 'Hello, world' },
          workflow: {
            strategy: strategyKey(legalReviewV2),
            state: { value: bothPending },
          },
        })
        expect(await liveTitle(p2)).toBe('Untouched')
      })
    })

    describe('core rules beyond the eleven steps', () => {
      const directForEveryone = (
        grants?: DocumentStateStrategy<undefined>['grants'],
      ): DocumentStateStrategy<undefined> => ({
        id: 'direct-test',
        version: 1,
        ...(grants ? { grants } : {}),
        decide: () => ({ effects: [commit(), publish()] }),
        availableActions: () => [{ type: 'edit', label: 'Save' }],
        label: () => 'Published',
      })
      const agent = agentContext('enrich')
      const agentEdit = {
        ...p1,
        action: { type: 'edit', patch: { title: 'By agent' } },
      }
      const unchanged = async (harness: AcceptanceHarness) => {
        expect(await harness.as(reader).get(p1)).toMatchObject({
          doc: { title: 'Hello' },
          revision: 3,
        })
        expect(await harness.changeSet(p1)).toBeNull()
        expect(
          (await harness.events()).filter((e) =>
            e.type.startsWith('document.'),
          ),
        ).toEqual([])
      }

      it('agents may stage under legal-review@1 but never publish through it', async () => {
        expect(await cms.as(agent).act(agentEdit)).toMatchObject({
          ok: true,
          effects: [stage()],
        })
        expect(await cms.changeSet(p1)).toMatchObject({ actor: 'agent:enrich' })
      })

      it('core rejects a publish caused by an agent unless the strategy grants it', async () => {
        const floor = await cms.restart({ strategy: directForEveryone() })
        expect(await floor.as(agent).act(agentEdit)).toMatchObject({
          ok: false,
        })
        expect(await floor.as(reader).get(p1)).toMatchObject({
          doc: { title: 'Hello' },
        })

        cms = await floor.restart({
          strategy: directForEveryone({ publish: ['agent'] }),
        })
        expect(await cms.as(agent).act(agentEdit)).toMatchObject({
          ok: true,
        })
        expect(await cms.as(reader).get(p1)).toMatchObject({
          doc: { title: 'By agent' },
        })
      })

      it('core rejects `emit` of reserved `document.*` events, so a strategy cannot forge document.published', async () => {
        const forger: DocumentStateStrategy<undefined> = {
          id: 'forger',
          version: 1,
          decide: () => ({
            effects: [stage(), emit('document.published')],
          }),
          availableActions: () => [],
          label: () => 'Forged',
        }
        cms = await cms.restart({ strategy: forger })

        expect(
          await cms.as(author).act({
            ...p1,
            action: { type: 'edit', patch: { title: 'Forged' } },
          }),
        ).toMatchObject({ ok: false })
        await unchanged(cms)
      })

      it('core rejects an `edit` decision that neither stages nor commits, so an incoming patch is never dropped silently', async () => {
        const dropper: DocumentStateStrategy<'seen'> = {
          id: 'dropper',
          version: 1,
          decide: () => ({ state: 'seen', effects: [] }),
          availableActions: () => [],
          label: () => 'Seen',
        }
        cms = await cms.restart({ strategy: dropper })

        expect(
          await cms.as(author).act({
            ...p1,
            action: { type: 'edit', patch: { title: 'Dropped' } },
          }),
        ).toMatchObject({ ok: false })
        await unchanged(cms)
      })

      it('a refused decision is audited with its reason, and nothing else changes', async () => {
        await edit('Hello, world')
        await act(author, 'approve:legal')

        expect((await cms.audit(p1)).at(-1)).toMatchObject({
          actor: 'user:ada',
          action: 'approve:legal',
          from: { value: bothPending },
          to: null,
          effects: [],
        })
        expect(await stateOf()).toEqual(bothPending)
      })
    })
  })
}
