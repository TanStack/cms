/**
 * Characterization of today's save, stage and publish paths in the engine
 * (`stageWrite`, `approve`, `reject`, drafts, `commitDocument`, scheduling,
 * `review.autoApprove`, `importContent`, agent ops). Each test is one row of
 * a behaviour table: an action, then what lands in `documents`, `pending`,
 * `revisions` and `audit`, which durable outbox events are recorded and which
 * in-process bus events fire.
 *
 * The suite pins what the code does today, not what it should do. Phase 4a of
 * the core API refactor replaces the implicit workflow with a document state
 * strategy whose built-in `review` and `direct` strategies must keep every row
 * green. Rows marked `characterization: current behaviour` look surprising
 * and are pinned as-is on purpose.
 *
 * Rows labelled `known bug, fixed in phase 4 (#N: …)`, with the test name
 * suffixed `[known bug, fixed in phase 4 (#N)]`, pin behaviour that was ruled
 * a bug on 2026-11-05 (cms-refactor-plan.md § Phase 4). They stay green until
 * phase 4 fixes the bug and updates the row in the same diff; rows marked
 * `fixed in phase 4a (#N)` or `fixed in phase 4b (#N)` pin the fix. N is the
 * decision number (phase 4a fixed #1, #3, #6, #8, #9 and #10; phase 4b fixed
 * #2, #4, #5 and #7):
 *   #1 direct commits write no audit row
 *   #2 bus/webhook `publish` fires on every save of a published doc
 *   #3 discarding a draft is logged and emitted as a rejection
 *   #4 one pending change mixes sources
 *   #5 a direct commit leaves a stale proposal behind
 *   #6 autoApprove saves report `staged: true` (API table)
 *   #7 scheduling a future publishAt takes a live doc offline
 *   #8 import emits no import.* events or audit
 *   #9 events after approve carry the proposer, not the approver
 *   #10 a coalesced stage without an instruction drops the earlier one
 *
 * Rows labelled `decided in phase 4 (2026-11-06): one event vocabulary`
 * changed with the coordinator's ruling that the in-process bus, webhooks and
 * the SSE stream use the durable `document.*` names (the short names stay as
 * deprecated subscription aliases). Rows labelled `decided in phase 4
 * (2026-11-06): stage decisions are audited` changed with the coordinator's ruling that 4a's mandatory-audit
 * rule covers stage-only decisions: they used to pin "no audit" for a stage.
 *
 * Shared by the storage adapters: core runs it on the built-in SQLite
 * storage, `@tanstack/cms-store-libsql` on libsql and
 * `@tanstack/cms-store-postgres` on Postgres.
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  defineCms,
  defineEventHandler,
  normalizeSession,
} from '../../src/index'
import {
  CMS_EXPORT_FORMAT,
  CMS_EXPORT_VERSION,
  approve,
  closeStore,
  commitDocument,
  deleteDocument,
  discardDraft,
  getPending,
  importContent,
  listAudit,
  listPending,
  listPublicDocuments,
  onCmsEvent,
  reject,
  runEventDispatch,
  runOp,
  runScheduledPublishing,
  saveDraft,
  scheduleDocument,
  stageWrite,
  unpublishDocument,
  publicContext,
  systemContext,
  accessContext,
  readTrashedDocument,
  listRevisionsAs,
  readDocumentWithPendingAs,
  getAs,
} from '../../src/server'
import type { CmsReviewConfig } from '../../src/index'
import type { CmsExport, StorageAdapter } from '../../src/server'

const DURABLE_EVENTS = [
  'review.submitted',
  'review.approved',
  'review.rejected',
  'review.discarded',
  'document.created',
  'document.updated',
  'document.published',
  'document.unpublished',
  'document.deleted',
  'import.document',
  'import.completed',
] as const

/** Far enough ahead that the store's own throttled sweep never finds it due. */
const LATER = '2999-01-01T00:00:00.000Z'
const AFTER_LATER = '2999-01-02T00:00:00.000Z'

export interface WorkflowCharacterizationOptions {
  /** Skip the suite (e.g. Postgres without `POSTGRES_TEST_URL`). */
  skip?: boolean
}

export function runWorkflowCharacterization(
  name: string,
  createStorage: () => StorageAdapter,
  options: WorkflowCharacterizationOptions = {},
): void {
  describe.skipIf(Boolean(options.skip))(
    `workflow characterization: ${name}`,
    () => {
      const durable: Array<string> = []
      const bus: Array<string> = []
      let unsubscribe: (() => void) | undefined

      afterEach(async () => {
        unsubscribe?.()
        unsubscribe = undefined
        durable.length = 0
        bus.length = 0
        await closeStore()
      })

      function setup(extra: { review?: CmsReviewConfig } = {}): void {
        defineCms({
          storage: createStorage(),
          collections: [
            {
              name: 'post',
              label: 'Posts',
              titleField: 'title',
              slugField: 'slug',
              fields: [
                { name: 'title', label: 'Title', type: 'text' },
                { name: 'slug', label: 'Slug', type: 'text' },
                { name: 'published', label: 'Published', type: 'boolean' },
              ],
            },
          ],
          blockTypes: [],
          events: { dispatch: 'manual' },
          eventHandlers: DURABLE_EVENTS.map((type) =>
            defineEventHandler({
              id: `characterize-${type}`,
              on: type,
              run: ({ event }) => {
                durable.push(
                  `${event.type} by ${event.actor}${event.author ? ` (author ${event.author})` : ''}`,
                )
              },
            }),
          ),
          ...extra,
        })
        unsubscribe = onCmsEvent((event) => {
          bus.push(`${event.event} by ${event.actor}`)
        })
      }

      /** Deliver the outbox; returns the durable events since the last drain. */
      async function drainDurable(): Promise<Array<string>> {
        await runEventDispatch({ now: AFTER_LATER })
        return durable.splice(0).sort()
      }

      /** In-process bus events since the last call, in emit order. */
      function takeBus(): Array<string> {
        return bus.splice(0)
      }

      async function seedLive(title = 'Hello'): Promise<void> {
        await commitDocument('post', 'p1', {
          title,
          slug: 'p1',
          published: true,
        })
        await drainDurable()
        takeBus()
      }

      async function auditFor(docId: string) {
        return (await listAudit()).filter((a) => a.docId === docId)
      }

      /** The audit row of seedLive's direct commit (#1). */
      const seedAudit = () =>
        expect.objectContaining({
          type: 'create',
          actor: 'human',
          action: 'edit',
          decision: 'approved',
        })

      /**
       * The audit row of a stage-only decision. The review built-in stores
       * `pending_review` for a submission and `draft` for a draft, so it is
       * `transitioned` from no change set.
       */
      const stageAudit = (
        actor: string,
        action: 'submit' | 'draft',
        fields: Record<string, unknown> = {},
      ) =>
        expect.objectContaining({
          type: 'update',
          actor,
          action,
          decision: 'transitioned',
          from: null,
          to: action === 'submit' ? 'pending_review' : 'draft',
          effects: expect.arrayContaining([{ type: 'stage' }]),
          ...fields,
        })

      async function publicTitle(): Promise<unknown> {
        const found =
          (await getAs(publicContext(), {
            collection: 'post',
            id: 'p1',
            populate: false,
          })) ??
          (await getAs(publicContext(), {
            collection: 'post',
            locator: 'p1',
            populate: false,
          }))
        return found?.doc.title
      }

      describe('stageWrite', () => {
        it('stage create: one pending entry (version 1, source agent); nothing live, no revision, audit staged; emits review.submitted only', async () => {
          setup()
          const pending = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'create',
            doc: { title: 'Draft', slug: 'p1', published: true },
            actor: 'agent',
            instruction: 'Write it',
          })
          expect(pending).toMatchObject({
            version: 1,
            collection: 'post',
            docId: 'p1',
            type: 'create',
            before: null,
            actor: 'agent',
            instruction: 'Write it',
            source: 'agent',
          })
          expect(pending.baseRevision).toBeUndefined()
          expect(pending.after.title).toBe('Draft')
          expect(await listPending()).toHaveLength(1)
          expect(
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: 'p1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
          ).toBeNull()
          expect(await publicTitle()).toBeUndefined()
          expect(
            await listRevisionsAs(systemContext('test'), 'post', 'p1'),
          ).toEqual([])
          // decided in phase 4 (2026-11-06): stage decisions are audited.
          expect(await auditFor('p1')).toEqual([
            stageAudit('agent', 'submit', {
              type: 'create',
              changeSet: pending.id,
            }),
          ])
          expect(await drainDurable()).toEqual(['review.submitted by agent'])
          expect(takeBus()).toEqual([])
        })

        it('stage update of a live doc: live and public reads unchanged; the working copy overlays; baseRevision is the live revision', async () => {
          setup()
          await seedLive()
          const pending = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'update',
            doc: { title: 'Hello, world', slug: 'p1', published: true },
            actor: 'agent',
          })
          expect(pending).toMatchObject({
            type: 'update',
            baseRevision: 1,
            source: 'agent',
          })
          expect(pending.before?.title).toBe('Hello')
          expect(
            (
              (
                await getAs(systemContext('test'), {
                  collection: 'post',
                  id: 'p1',
                  staged: false,
                  populate: false,
                })
              )?.doc ?? null
            )?.title,
          ).toBe('Hello')
          expect(await publicTitle()).toBe('Hello')
          expect((await listPublicDocuments('post')).post?.p1?.title).toBe(
            'Hello',
          )
          expect(
            await readDocumentWithPendingAs(
              systemContext('test'),
              'post',
              'p1',
            ),
          ).toMatchObject({
            doc: { title: 'Hello, world' },
            isPending: true,
            pendingId: pending.id,
            pendingSource: 'agent',
            pendingVersion: 1,
            livePublished: true,
          })
          expect(
            await listRevisionsAs(systemContext('test'), 'post', 'p1'),
          ).toHaveLength(1)
          expect(await drainDurable()).toEqual(['review.submitted by agent'])
          expect(takeBus()).toEqual([])
        })

        it('the declared type is ignored: it is recomputed from whether a live doc exists', async () => {
          setup()
          await seedLive()
          const asCreate = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'create',
            doc: { title: 'Re-create', slug: 'p1' },
            actor: 'agent',
          })
          expect(asCreate.type).toBe('update')
          const fresh = await stageWrite({
            collection: 'post',
            docId: 'p2',
            type: 'update',
            doc: { title: 'New' },
            actor: 'agent',
          })
          expect(fresh.type).toBe('create')
        })

        it('coalesces: a second stage reuses the pending id, bumps version, keeps the first before/baseRevision and instruction, takes the latest after/actor; review.submitted fires once', async () => {
          setup()
          await seedLive()
          const first = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'update',
            doc: { title: 'One', slug: 'p1', published: true },
            actor: 'agent-a',
            instruction: 'first',
          })
          await drainDurable()
          const second = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'update',
            doc: { title: 'Two', slug: 'p1', published: true },
            actor: 'agent-b',
          })
          expect(second.id).toBe(first.id)
          expect(second.version).toBe(2)
          expect(second.before?.title).toBe('Hello')
          expect(second.baseRevision).toBe(1)
          expect(second.after.title).toBe('Two')
          expect(second.actor).toBe('agent-b')
          // fixed in phase 4a (#10: coalesce keeps instruction) — a coalesced
          // stage without an instruction keeps the earlier one.
          expect(second.instruction).toBe('first')
          const all = await listPending()
          expect(all).toHaveLength(1)
          expect(all[0]).toMatchObject({ id: first.id, version: 2 })
          expect(await drainDurable()).toEqual([])
        })

        it('optimistic concurrency: a stale expectedPendingVersion or expectedRevision is a CONFLICT and stages nothing', async () => {
          setup()
          await seedLive()
          const first = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'update',
            doc: { title: 'One', slug: 'p1', published: true },
            actor: 'agent',
          })
          await expect(
            stageWrite({
              collection: 'post',
              docId: 'p1',
              type: 'update',
              doc: { title: 'Two', slug: 'p1', published: true },
              actor: 'agent',
              expectedPendingVersion: 0,
            }),
          ).rejects.toMatchObject({ code: 'CONFLICT' })
          await expect(
            stageWrite({
              collection: 'post',
              docId: 'p1',
              type: 'update',
              doc: { title: 'Two', slug: 'p1', published: true },
              actor: 'agent',
              expectedRevision: 7,
            }),
          ).rejects.toMatchObject({ code: 'CONFLICT' })
          expect(await getPending(first.id)).toMatchObject({
            version: 1,
            after: { title: 'One' },
          })
        })

        it('stage delete: pending type delete with the live doc as after; deleting a doc that does not exist is NOT_FOUND', async () => {
          setup()
          await seedLive()
          const pending = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'delete',
            doc: {},
            actor: 'agent',
          })
          expect(pending.type).toBe('delete')
          expect(pending.after.title).toBe('Hello')
          expect(await publicTitle()).toBe('Hello')
          // A staged delete does not overlay the working copy.
          expect(
            await readDocumentWithPendingAs(
              systemContext('test'),
              'post',
              'p1',
            ),
          ).toMatchObject({
            doc: { title: 'Hello' },
            isPending: false,
          })
          await expect(
            stageWrite({
              collection: 'post',
              docId: 'missing',
              type: 'delete',
              doc: {},
              actor: 'agent',
            }),
          ).rejects.toMatchObject({ code: 'NOT_FOUND' })
        })
      })

      describe('approve (commits; there is no "approved" state)', () => {
        it('approve update: live doc replaced, revision +1, pending row deleted, audit approved under the pending id; events name the approver; the bus says document.updated, not a publish', async () => {
          setup()
          await seedLive()
          const pending = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'update',
            doc: { title: 'Hello, world', slug: 'p1', published: true },
            actor: 'agent',
            instruction: 'Retitle',
          })
          await drainDurable()
          const decided = await approve(pending.id, { approver: 'reviewer' })
          expect(decided.id).toBe(pending.id)
          expect(decided.after).toMatchObject({
            title: 'Hello, world',
            _revision: 2,
          })
          expect(await getPending(pending.id)).toBeNull()
          expect(await listPending()).toEqual([])
          expect(
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: 'p1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
          ).toMatchObject({
            title: 'Hello, world',
            published: true,
            _revision: 2,
          })
          expect(await publicTitle()).toBe('Hello, world')
          const [latest] = await listRevisionsAs(
            systemContext('test'),
            'post',
            'p1',
          )
          expect(latest).toMatchObject({
            revision: 2,
            actor: 'agent',
            summary: 'Retitle',
          })
          // fixed in phase 4a (#1: direct commit audit) — seedLive's commit is
          // audited too.
          // decided in phase 4 (2026-11-06): stage decisions are audited.
          expect(await auditFor('p1')).toEqual([
            expect.objectContaining({
              id: pending.id,
              collection: 'post',
              docId: 'p1',
              type: 'update',
              actor: 'agent (approved by reviewer)',
              action: 'approve',
              decision: 'approved',
            }),
            stageAudit('agent', 'submit', { changeSet: pending.id }),
            seedAudit(),
          ])
          // fixed in phase 4a (#9: approver as event actor) — events carry the
          // approver; the proposer is recorded as the author.
          expect(await drainDurable()).toEqual([
            'document.updated by reviewer (author agent)',
            'review.approved by reviewer (author agent)',
          ])
          // fixed in phase 4b (#2: publish event on every save) — the doc was
          // already live, so the bus fires no publish event; that is kept for
          // the unpublished → published transition.
          // decided in phase 4 (2026-11-06): one event vocabulary — the bus
          // uses the durable document.* names.
          expect(takeBus()).toEqual(['document.updated by reviewer'])
        })

        it('approve create of a published proposal: document.created + document.published; default summary names the proposer', async () => {
          setup()
          const pending = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'create',
            doc: { title: 'New', slug: 'p1', published: true },
            actor: 'agent',
          })
          await drainDurable()
          await approve(pending.id)
          expect(
            (
              (
                await getAs(systemContext('test'), {
                  collection: 'post',
                  id: 'p1',
                  staged: false,
                  populate: false,
                })
              )?.doc ?? null
            )?._revision,
          ).toBe(1)
          expect(
            (await listRevisionsAs(systemContext('test'), 'post', 'p1'))[0],
          ).toMatchObject({
            revision: 1,
            actor: 'agent',
            summary: 'Approved create from agent',
          })
          // Without an approver the audit actor is the proposer alone.
          expect((await auditFor('p1'))[0]).toMatchObject({
            actor: 'agent',
            decision: 'approved',
            type: 'create',
          })
          expect(await drainDurable()).toEqual([
            'document.created by agent',
            'document.published by agent',
            'review.approved by agent',
          ])
          // decided in phase 4 (2026-11-06): one event vocabulary — the bus
          // uses the durable document.* names.
          expect(takeBus()).toEqual([
            'document.created by agent',
            'document.published by agent',
          ])
        })

        it('approve({ publish }) overrides the proposed published flag', async () => {
          setup()
          const pending = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'create',
            doc: { title: 'New', slug: 'p1', published: false },
            actor: 'agent',
          })
          await approve(pending.id, { publish: true })
          expect(
            (
              (
                await getAs(systemContext('test'), {
                  collection: 'post',
                  id: 'p1',
                  staged: false,
                  populate: false,
                })
              )?.doc ?? null
            )?.published,
          ).toBe(true)
          expect(await publicTitle()).toBe('New')
        })

        it('stale approve: a direct commit of the same field invalidates the proposal (audited discard, reason stale); approve is NOT_FOUND', async () => {
          setup()
          await seedLive()
          const pending = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'update',
            doc: { title: 'Agent', slug: 'p1', published: true },
            actor: 'agent',
          })
          await commitDocument('post', 'p1', {
            title: 'Human',
            slug: 'p1',
            published: true,
          })
          // fixed in phase 4b (#5: stale proposal after direct commit) — both
          // changed the title, so the commit invalidates the proposal and the
          // proposer is told why.
          await expect(approve(pending.id)).rejects.toMatchObject({
            code: 'NOT_FOUND',
          })
          expect(await listPending()).toEqual([])
          expect(
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: 'p1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
          ).toMatchObject({
            title: 'Human',
            _revision: 2,
          })
          expect(
            (await auditFor('p1')).find((a) => a.decision === 'discarded'),
          ).toMatchObject({
            id: pending.id,
            changeSet: pending.id,
            action: 'discard',
            reason: 'stale',
          })
          expect(await drainDurable()).toEqual([
            'document.updated by human',
            'review.discarded by human (author agent)',
            'review.submitted by agent',
          ])
        })

        it('approve guards: unknown id is NOT_FOUND; a stale expectedVersion is CONFLICT', async () => {
          setup()
          await expect(approve('nope')).rejects.toMatchObject({
            code: 'NOT_FOUND',
          })
          const pending = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'create',
            doc: { title: 'New' },
            actor: 'agent',
          })
          await expect(
            approve(pending.id, { expectedVersion: 2 }),
          ).rejects.toMatchObject({ code: 'CONFLICT' })
          expect(await getPending(pending.id)).not.toBeNull()
        })

        it('approve delete: soft delete (revision +1, deletedAt), audit approved type delete, document.deleted + review.approved by the approver, bus document.deleted', async () => {
          setup()
          await seedLive()
          const pending = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'delete',
            doc: {},
            actor: 'agent',
          })
          await drainDurable()
          await approve(pending.id, { approver: 'reviewer' })
          expect(
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: 'p1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
          ).toBeNull()
          expect(await publicTitle()).toBeUndefined()
          expect(await readTrashedDocument('post', 'p1')).toMatchObject({
            _revision: 2,
            deletedAt: expect.any(String),
          })
          // fixed in phase 4a (#1: direct commit audit) — seedLive's commit is
          // audited too.
          // decided in phase 4 (2026-11-06): stage decisions are audited.
          expect(await auditFor('p1')).toEqual([
            expect.objectContaining({
              id: pending.id,
              type: 'delete',
              decision: 'approved',
              actor: 'agent (approved by reviewer)',
            }),
            stageAudit('agent', 'submit', {
              type: 'delete',
              changeSet: pending.id,
            }),
            seedAudit(),
          ])
          // fixed in phase 4a (#9: approver as event actor) — the events
          // carry the approver.
          expect(await drainDurable()).toEqual([
            'document.deleted by reviewer (author agent)',
            'review.approved by reviewer (author agent)',
          ])
          // decided in phase 4 (2026-11-06): one event vocabulary — the bus
          // uses the durable document.* names.
          expect(takeBus()).toEqual(['document.deleted by reviewer'])
        })
      })

      describe('reject', () => {
        it('reject: pending row deleted, live untouched, no revision, audit rejected, review.rejected; nothing on the bus', async () => {
          setup()
          await seedLive()
          const pending = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'update',
            doc: { title: 'Bad', slug: 'p1', published: true },
            actor: 'agent',
          })
          await drainDurable()
          const decided = await reject(pending.id, { rejecter: 'reviewer' })
          expect(decided.id).toBe(pending.id)
          expect(await listPending()).toEqual([])
          expect(
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: 'p1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
          ).toMatchObject({
            title: 'Hello',
            _revision: 1,
          })
          expect(
            await listRevisionsAs(systemContext('test'), 'post', 'p1'),
          ).toHaveLength(1)
          // fixed in phase 4a (#1: direct commit audit) — seedLive's commit is
          // audited too.
          // decided in phase 4 (2026-11-06): stage decisions are audited.
          expect(await auditFor('p1')).toEqual([
            expect.objectContaining({
              id: pending.id,
              type: 'update',
              action: 'reject',
              decision: 'rejected',
              actor: 'agent (rejected by reviewer)',
            }),
            stageAudit('agent', 'submit', { changeSet: pending.id }),
            seedAudit(),
          ])
          expect(await drainDurable()).toEqual([
            'review.rejected by agent (rejected by reviewer)',
          ])
          expect(takeBus()).toEqual([])
          await expect(reject(pending.id)).rejects.toMatchObject({
            code: 'NOT_FOUND',
          })
        })
      })

      describe('drafts (pending source "draft")', () => {
        it('saveDraft of a live doc: pending source draft, live unchanged, no review.submitted, audit staged', async () => {
          setup()
          await seedLive()
          const draft = await saveDraft(
            'post',
            'p1',
            { title: 'Draft edit', slug: 'p1', published: true },
            { actor: 'human' },
          )
          expect(draft).toMatchObject({
            source: 'draft',
            type: 'update',
            actor: 'human',
            baseRevision: 1,
          })
          expect(await publicTitle()).toBe('Hello')
          // fixed in phase 4a (#1: direct commit audit) — seedLive's commit is
          // audited too.
          // decided in phase 4 (2026-11-06): stage decisions are audited.
          expect(await auditFor('p1')).toEqual([
            stageAudit('human', 'draft', { changeSet: draft.id }),
            seedAudit(),
          ])
          expect(await drainDurable()).toEqual([])
          expect(takeBus()).toEqual([])
        })

        it('commitDocument publishes a draft: folds it in (pending deleted), revision +1, audit approved; the bus says document.updated', async () => {
          setup()
          await seedLive()
          const draft = await saveDraft('post', 'p1', {
            title: 'Draft edit',
            slug: 'p1',
            published: true,
          })
          const committed = await commitDocument('post', 'p1', {
            title: 'Draft edit',
            slug: 'p1',
            published: true,
          })
          expect(committed._revision).toBe(2)
          expect(await listPending()).toEqual([])
          expect(await publicTitle()).toBe('Draft edit')
          // fixed in phase 4a (#1: direct commit audit) — direct commits are
          // audited.
          // decided in phase 4 (2026-11-06): stage decisions are audited.
          expect(await auditFor('p1')).toEqual([
            expect.objectContaining({
              type: 'update',
              actor: 'human',
              action: 'edit',
              decision: 'approved',
            }),
            stageAudit('human', 'draft', { changeSet: draft.id }),
            seedAudit(),
          ])
          expect(await drainDurable()).toEqual(['document.updated by human'])
          // fixed in phase 4b (#2: publish event on every save) — the doc was
          // already live, so the bus fires an update, not a publish.
          // decided in phase 4 (2026-11-06): one event vocabulary — the bus
          // uses the durable document.* names.
          expect(takeBus()).toEqual(['document.updated by human'])
        })

        it('discardDraft: deletes the draft — audit discarded, no review.rejected', async () => {
          setup()
          await seedLive()
          const draft = await saveDraft('post', 'p1', {
            title: 'Scrap',
            slug: 'p1',
            published: true,
          })
          expect(await discardDraft('post', 'p1', { actor: 'editor' })).toBe(
            true,
          )
          expect(await listPending()).toEqual([])
          expect(
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: 'p1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
          ).toMatchObject({
            title: 'Hello',
            _revision: 1,
          })
          // fixed in phase 4a (#3: discard is not reject) — the discard is
          // logged as a discard and emits nothing.
          // fixed in phase 4a (#1: direct commit audit) — seedLive's commit is
          // audited too.
          // decided in phase 4 (2026-11-06): stage decisions are audited.
          expect(await auditFor('p1')).toEqual([
            expect.objectContaining({
              id: draft.id,
              action: 'discard',
              decision: 'discarded',
              actor: 'human (discarded by editor)',
            }),
            stageAudit('human', 'draft', { changeSet: draft.id }),
            seedAudit(),
          ])
          expect(await drainDurable()).toEqual([])
          expect(await discardDraft('post', 'p1')).toBe(false)
        })

        it('discardDraft leaves a non-draft (agent) proposal alone and returns false', async () => {
          setup()
          await seedLive()
          await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'update',
            doc: { title: 'Agent', slug: 'p1', published: true },
            actor: 'agent',
          })
          expect(await discardDraft('post', 'p1')).toBe(false)
          expect(await listPending()).toHaveLength(1)
        })

        it('one pending entry per doc across sources: a draft save over an open agent proposal is a CONFLICT naming it; the proposal stays in review', async () => {
          setup()
          await seedLive()
          const proposal = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'update',
            doc: { title: 'Agent', slug: 'p1', published: true },
            actor: 'agent',
          })
          // fixed in phase 4b (#4: pending mixes sources) — another source's
          // open change set refuses the write until it's resolved.
          await expect(
            saveDraft('post', 'p1', {
              title: 'Human draft',
              slug: 'p1',
              published: true,
            }),
          ).rejects.toMatchObject({
            code: 'CONFLICT',
            details: { pendingId: proposal.id, source: 'agent' },
          })
          expect(await listPending()).toEqual([
            expect.objectContaining({
              id: proposal.id,
              version: 1,
              source: 'agent',
              after: expect.objectContaining({ title: 'Agent' }),
            }),
          ])
        })

        it('one pending entry per doc across sources: an agent stage over an open draft is a CONFLICT naming it; the draft is kept', async () => {
          setup()
          await seedLive()
          const draft = await saveDraft('post', 'p1', {
            title: 'Human draft',
            slug: 'p1',
            published: true,
          })
          // fixed in phase 4b (#4: pending mixes sources) — another source's
          // open change set refuses the write until it's resolved.
          await expect(
            stageWrite({
              collection: 'post',
              docId: 'p1',
              type: 'update',
              doc: { title: 'Agent', slug: 'p1', published: true },
              actor: 'agent',
            }),
          ).rejects.toMatchObject({
            code: 'CONFLICT',
            details: { pendingId: draft.id, source: 'draft' },
          })
          expect(await getPending(draft.id)).toMatchObject({
            version: 1,
            source: 'draft',
            after: { title: 'Human draft' },
          })
          expect(await drainDurable()).toEqual([])
        })

        it('commitDocument of other fields rebases a non-draft proposal onto the new revision; approving it keeps both changes', async () => {
          setup()
          await seedLive()
          const proposal = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'update',
            doc: { title: 'Agent', slug: 'p1', published: true },
            actor: 'agent',
          })
          await commitDocument('post', 'p1', {
            title: 'Hello',
            slug: 'p1-moved',
            published: true,
          })
          // fixed in phase 4b (#5: stale proposal after direct commit) — the
          // commit changed a field the proposal didn't, so the proposal moves
          // onto the new revision instead of going stale.
          expect(await getPending(proposal.id)).toMatchObject({
            source: 'agent',
            version: 2,
            baseRevision: 2,
            after: { title: 'Agent', slug: 'p1-moved' },
          })
          await approve(proposal.id)
          expect(
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: 'p1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
          ).toMatchObject({
            title: 'Agent',
            slug: 'p1-moved',
            _revision: 3,
          })
        })
      })

      describe('commitDocument (direct path)', () => {
        it('revision numbers are per document and monotonic, starting at 1; summaries default to Created/Edited document', async () => {
          setup()
          await commitDocument('post', 'p1', { title: 'v1', slug: 'p1' })
          await commitDocument('post', 'p1', { title: 'v2', slug: 'p1' })
          await commitDocument('post', 'p2', { title: 'other' })
          const revisions = await listRevisionsAs(
            systemContext('test'),
            'post',
            'p1',
          )
          expect(
            revisions.map((r) => [r.revision, r.actor, r.summary]),
          ).toEqual([
            [2, 'human', 'Edited document'],
            [1, 'human', 'Created document'],
          ])
          expect(
            (
              (
                await getAs(systemContext('test'), {
                  collection: 'post',
                  id: 'p2',
                  staged: false,
                  populate: false,
                })
              )?.doc ?? null
            )?._revision,
          ).toBe(1)
        })

        it('create unpublished: document.created only, on the outbox and the bus; edit: document.updated', async () => {
          setup()
          await commitDocument('post', 'p1', { title: 'v1', slug: 'p1' })
          expect(await drainDurable()).toEqual(['document.created by human'])
          // decided in phase 4 (2026-11-06): one event vocabulary — the bus
          // uses the durable document.* names.
          expect(takeBus()).toEqual(['document.created by human'])
          await commitDocument('post', 'p1', { title: 'v2', slug: 'p1' })
          expect(await drainDurable()).toEqual(['document.updated by human'])
          // decided in phase 4 (2026-11-06): one event vocabulary — the bus
          // uses the durable document.* names.
          expect(takeBus()).toEqual(['document.updated by human'])
          expect(await publicTitle()).toBeUndefined()
        })

        it('publish transition: document.updated + document.published; editing while published: document.updated only', async () => {
          setup()
          await commitDocument('post', 'p1', { title: 'v1', slug: 'p1' })
          await drainDurable()
          takeBus()
          await commitDocument('post', 'p1', {
            title: 'v1',
            slug: 'p1',
            published: true,
          })
          expect(await drainDurable()).toEqual([
            'document.published by human',
            'document.updated by human',
          ])
          // decided in phase 4 (2026-11-06): one event vocabulary — the bus
          // uses the durable document.* names.
          expect(takeBus()).toEqual([
            'document.updated by human',
            'document.published by human',
          ])
          await commitDocument('post', 'p1', {
            title: 'v2',
            slug: 'p1',
            published: true,
          })
          expect(await drainDurable()).toEqual(['document.updated by human'])
          // fixed in phase 4b (#2: publish event on every save) — an edit of a
          // live doc fires an update, not a publish.
          // decided in phase 4 (2026-11-06): one event vocabulary — the bus
          // uses the durable document.* names.
          expect(takeBus()).toEqual(['document.updated by human'])
        })

        it('unpublishDocument: commits published false with publishAt cleared; document.updated + document.unpublished on the outbox and the bus', async () => {
          setup()
          await seedLive()
          const doc = await unpublishDocument('post', 'p1')
          expect(doc).toMatchObject({ published: false, _revision: 2 })
          expect(await publicTitle()).toBeUndefined()
          expect(
            (await listRevisionsAs(systemContext('test'), 'post', 'p1'))[0]
              ?.summary,
          ).toBe('Unpublish document')
          expect(await drainDurable()).toEqual([
            'document.unpublished by human',
            'document.updated by human',
          ])
          // decided in phase 4 (2026-11-06): one event vocabulary — the bus
          // uses the durable document.* names.
          expect(takeBus()).toEqual([
            'document.updated by human',
            'document.unpublished by human',
          ])
        })

        it('expectedRevision mismatch is a CONFLICT and writes nothing', async () => {
          setup()
          await seedLive()
          await expect(
            commitDocument(
              'post',
              'p1',
              { title: 'Mine', slug: 'p1', published: true },
              { expectedRevision: 5 },
            ),
          ).rejects.toMatchObject({
            code: 'CONFLICT',
            details: { expectedRevision: 5, actualRevision: 1 },
          })
          expect(
            await listRevisionsAs(systemContext('test'), 'post', 'p1'),
          ).toHaveLength(1)
        })

        it('deleteDocument (direct): soft delete, revision +1, audit approved type delete under the human actor', async () => {
          setup()
          await seedLive()
          await deleteDocument('post', 'p1')
          expect(
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: 'p1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
          ).toBeNull()
          expect(
            (await listRevisionsAs(systemContext('test'), 'post', 'p1'))[0],
          ).toMatchObject({
            revision: 2,
            summary: 'Deleted document',
          })
          // fixed in phase 4a (#1: direct commit audit) — seedLive's commit is
          // audited too.
          expect(await auditFor('p1')).toEqual([
            expect.objectContaining({
              type: 'delete',
              decision: 'approved',
              actor: 'human',
            }),
            seedAudit(),
          ])
          expect(await drainDurable()).toEqual(['document.deleted by human'])
          // decided in phase 4 (2026-11-06): one event vocabulary — the bus
          // uses the durable document.* names.
          expect(takeBus()).toEqual(['document.deleted by human'])
        })
      })

      describe('scheduling (actor scheduler)', () => {
        it('scheduleDocument (future) commits publishAt with published false; the sweep publishes as scheduler with a revision, an audit row and events', async () => {
          setup()
          await commitDocument('post', 'p1', { title: 'Soon', slug: 'p1' })
          await drainDurable()
          takeBus()
          const scheduled = await scheduleDocument('post', 'p1', LATER)
          expect(scheduled).toMatchObject({
            publishAt: LATER,
            published: false,
            _revision: 2,
          })
          expect(
            (await listRevisionsAs(systemContext('test'), 'post', 'p1'))[0],
          ).toMatchObject({
            actor: 'human',
            summary: `Schedule publish for ${LATER}`,
          })
          await drainDurable()
          takeBus()
          expect(await runScheduledPublishing(AFTER_LATER)).toEqual([
            { collection: 'post', id: 'p1', publishedAt: AFTER_LATER },
          ])
          expect(
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: 'p1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
          ).toMatchObject({
            published: true,
            publishAt: LATER,
            _revision: 3,
          })
          expect(await publicTitle()).toBe('Soon')
          expect(
            (await listRevisionsAs(systemContext('test'), 'post', 'p1'))[0],
          ).toMatchObject({
            revision: 3,
            actor: 'scheduler',
            summary: `Auto-published on schedule (${LATER})`,
          })
          // fixed in phase 4a (#1: direct commit audit) — the create and
          // scheduleDocument commits are audited too.
          expect(await auditFor('p1')).toEqual([
            expect.objectContaining({
              type: 'update',
              decision: 'approved',
              actor: 'scheduler',
              action: 'publish',
            }),
            expect.objectContaining({
              type: 'update',
              decision: 'approved',
              actor: 'human',
              action: 'edit',
            }),
            expect.objectContaining({
              type: 'create',
              decision: 'approved',
              actor: 'human',
              action: 'edit',
            }),
          ])
          expect(await drainDurable()).toEqual([
            'document.published by scheduler',
            'document.updated by scheduler',
          ])
          // decided in phase 4 (2026-11-06): one event vocabulary — the bus
          // uses the durable document.* names.
          expect(takeBus()).toEqual([
            'document.updated by scheduler',
            'document.published by scheduler',
          ])
          expect(await runScheduledPublishing(AFTER_LATER)).toEqual([])
        })

        it('unpublishAt: the sweep unpublishes as scheduler and drops unpublishAt', async () => {
          setup()
          await commitDocument('post', 'p1', {
            title: 'Expiring',
            slug: 'p1',
            published: true,
            unpublishAt: LATER,
          })
          await drainDurable()
          takeBus()
          // Unpublishes are not part of the returned list.
          expect(await runScheduledPublishing(AFTER_LATER)).toEqual([])
          const doc =
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: 'p1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null
          expect(doc).toMatchObject({ published: false, _revision: 2 })
          expect(doc?.unpublishAt).toBeUndefined()
          expect(
            (await listRevisionsAs(systemContext('test'), 'post', 'p1'))[0],
          ).toMatchObject({
            actor: 'scheduler',
            summary: `Auto-unpublished on schedule (${LATER})`,
          })
          expect((await auditFor('p1'))[0]).toMatchObject({
            actor: 'scheduler',
            decision: 'approved',
          })
          expect(await drainDurable()).toEqual([
            'document.unpublished by scheduler',
            'document.updated by scheduler',
          ])
          // decided in phase 4 (2026-11-06): one event vocabulary — the bus
          // uses the durable document.* names.
          expect(takeBus()).toEqual([
            'document.updated by scheduler',
            'document.unpublished by scheduler',
          ])
        })

        it('scheduling a future publish on a live doc schedules its change set: live stays up until the sweep publishes it as scheduler', async () => {
          setup()
          await seedLive()
          // fixed in phase 4b (#7: schedule unpublishes live doc) — a live doc
          // with nothing pending has nothing to schedule.
          await expect(
            scheduleDocument('post', 'p1', LATER),
          ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
          const draft = await saveDraft('post', 'p1', {
            title: 'Next',
            slug: 'p1',
            published: true,
          })
          const scheduled = await scheduleDocument('post', 'p1', LATER)
          // fixed in phase 4b (#7) — the schedule lands on the change set and
          // the live version stays up until publishAt.
          expect(scheduled).toMatchObject({
            id: draft.id,
            version: 2,
            publishAt: LATER,
          })
          expect(
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: 'p1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
          ).toMatchObject({
            title: 'Hello',
            published: true,
            _revision: 1,
          })
          expect(await publicTitle()).toBe('Hello')
          expect(await drainDurable()).toEqual([])
          takeBus()

          expect(await runScheduledPublishing(AFTER_LATER)).toEqual([
            expect.objectContaining({ collection: 'post', id: 'p1' }),
          ])
          expect(await listPending()).toEqual([])
          expect(
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: 'p1',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
          ).toMatchObject({
            title: 'Next',
            published: true,
            _revision: 2,
          })
          expect(await publicTitle()).toBe('Next')
          expect(await drainDurable()).toEqual([
            'document.updated by scheduler (author human)',
          ])
          // decided in phase 4 (2026-11-06): one event vocabulary — the bus
          // uses the durable document.* names.
          expect(takeBus()).toEqual(['document.updated by scheduler'])
          expect(await runScheduledPublishing(AFTER_LATER)).toEqual([])
        })

        it('scheduleDocument({ stage: true }) stages the schedule change as the agent', async () => {
          setup()
          await commitDocument('post', 'p1', { title: 'Soon', slug: 'p1' })
          const pending = await scheduleDocument('post', 'p1', LATER, {
            stage: true,
          })
          expect(pending).toMatchObject({
            source: 'agent',
            actor: 'agent',
            instruction: `Schedule publish for ${LATER}`,
            after: { publishAt: LATER, published: false },
          })
          expect(
            (
              (
                await getAs(systemContext('test'), {
                  collection: 'post',
                  id: 'p1',
                  staged: false,
                  populate: false,
                })
              )?.doc ?? null
            )?.publishAt,
          ).toBeUndefined()
        })
      })

      describe('review.autoApprove', () => {
        it('autoApprove true: the stage commits immediately as auto-approve; review.approved without review.submitted; events name auto-approve', async () => {
          setup({ review: { autoApprove: true } })
          const result = await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'create',
            doc: { title: 'Auto', slug: 'p1', published: true },
            actor: 'agent',
          })
          expect(result.after).toMatchObject({ title: 'Auto', _revision: 1 })
          expect(await listPending()).toEqual([])
          expect(await publicTitle()).toBe('Auto')
          expect(await auditFor('p1')).toEqual([
            expect.objectContaining({
              id: result.id,
              decision: 'approved',
              actor: 'agent (approved by auto-approve)',
            }),
          ])
          // fixed in phase 4a (#9: approver as event actor) — the events carry
          // auto-approve, with the proposer as the author.
          expect(await drainDurable()).toEqual([
            'document.created by auto-approve (author agent)',
            'document.published by auto-approve (author agent)',
            'review.approved by auto-approve (author agent)',
          ])
        })

        it('autoApprove never applies to drafts', async () => {
          setup({ review: { autoApprove: true } })
          await seedLive()
          const draft = await saveDraft('post', 'p1', {
            title: 'Draft',
            slug: 'p1',
            published: true,
          })
          expect(draft.source).toBe('draft')
          expect(await listPending()).toHaveLength(1)
          expect(await publicTitle()).toBe('Hello')
        })

        it('autoApprove predicate: receives { collection, docId, type, actor, source }; false or a throw stages normally', async () => {
          const seen: Array<unknown> = []
          setup({
            review: {
              autoApprove: (ctx) => {
                seen.push(ctx)
                if (ctx.docId === 'boom') throw new Error('rule failed')
                return ctx.actor === 'trusted'
              },
            },
          })
          await stageWrite({
            collection: 'post',
            docId: 'p1',
            type: 'create',
            doc: { title: 'Trusted' },
            actor: 'trusted',
            source: 'review',
          })
          await stageWrite({
            collection: 'post',
            docId: 'p2',
            type: 'create',
            doc: { title: 'Untrusted' },
            actor: 'agent',
          })
          await stageWrite({
            collection: 'post',
            docId: 'boom',
            type: 'create',
            doc: { title: 'Boom' },
            actor: 'trusted',
          })
          expect(seen[0]).toEqual({
            collection: 'post',
            docId: 'p1',
            type: 'create',
            actor: 'trusted',
            source: 'review',
          })
          expect(
            (
              (
                await getAs(systemContext('test'), {
                  collection: 'post',
                  id: 'p1',
                  staged: false,
                  populate: false,
                })
              )?.doc ?? null
            )?.title,
          ).toBe('Trusted')
          expect((await listPending()).map((p) => p.docId).sort()).toEqual([
            'boom',
            'p2',
          ])
        })
      })

      describe('importContent (CLI import)', () => {
        const exportOf = (title: string): CmsExport => ({
          format: CMS_EXPORT_FORMAT,
          version: CMS_EXPORT_VERSION,
          exportedAt: '2026-01-01T00:00:00.000Z',
          documents: [
            {
              collection: 'post',
              id: 'p1',
              doc: { title, slug: 'p1', published: true },
            },
          ],
        })

        it('default: bypasses review — writes live as-is with an Imported revision; no pending; audited as import; import.* events, no document.* or bus events', async () => {
          setup()
          const result = await importContent(exportOf('Imported'))
          expect(result).toMatchObject({ created: 1, updated: 0 })
          expect(await listPending()).toEqual([])
          expect(await publicTitle()).toBe('Imported')
          expect(
            await listRevisionsAs(systemContext('test'), 'post', 'p1'),
          ).toEqual([
            expect.objectContaining({
              revision: 1,
              actor: 'import',
              summary: 'Imported',
            }),
          ])
          // fixed in phase 4a (#8: import events) — the import is audited and
          // emits import.document per document and import.completed.
          expect(await auditFor('p1')).toEqual([
            expect.objectContaining({
              type: 'create',
              actor: 'import',
              action: 'import',
              decision: 'approved',
            }),
          ])
          expect(await drainDurable()).toEqual([
            'import.completed by import',
            'import.document by import',
          ])
          expect(takeBus()).toEqual([])
        })

        it('{ stage: true }: every document stages as the import actor with instruction Imported', async () => {
          setup()
          await seedLive()
          const result = await importContent(exportOf('From file'), {
            stage: true,
          })
          expect(result).toMatchObject({ created: 0, updated: 1 })
          expect(await listPending()).toEqual([
            expect.objectContaining({
              docId: 'p1',
              type: 'update',
              actor: 'import',
              source: 'agent',
              instruction: 'Imported',
            }),
          ])
          expect(await publicTitle()).toBe('Hello')
          expect(await drainDurable()).toEqual(['review.submitted by import'])
        })
      })

      describe('agent operations (MCP / runOp)', () => {
        it('every agent write stages with source agent, even for an admin session', async () => {
          setup()
          await seedLive()
          const admin = normalizeSession({
            isAuthenticated: true,
            isAdmin: true,
            role: 'admin',
            user: { id: 'ada', name: 'Ada' },
          })
          const agent = accessContext({ session: admin, mode: 'edit' })
          await runOp(
            'save_document',
            {
              collection: 'post',
              id: 'p2',
              create: true,
              doc: { title: 'New' },
            },
            'mcp',
            agent,
          )
          await runOp(
            'save_document',
            { collection: 'post', id: 'p1', doc: { title: 'Edited' } },
            'mcp',
            agent,
          )
          const pending = await listPending()
          expect(
            pending
              .map((p) => [p.docId, p.type, p.actor, p.source])
              .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
          ).toEqual([
            ['p1', 'update', 'mcp', 'agent'],
            ['p2', 'create', 'mcp', 'agent'],
          ])
          expect(await publicTitle()).toBe('Hello')
          expect(
            (
              await getAs(systemContext('test'), {
                collection: 'post',
                id: 'p2',
                staged: false,
                populate: false,
              })
            )?.doc ?? null,
          ).toBeNull()
        })

        it('unpublish_document, schedule_document and delete_document stage too (instruction defaults name the action)', async () => {
          setup()
          await seedLive()
          await runOp(
            'unpublish_document',
            { collection: 'post', id: 'p1' },
            'mcp',
            systemContext('test'),
          )
          const [unpublish] = await listPending()
          expect(unpublish).toMatchObject({
            type: 'update',
            instruction: 'Unpublish document',
            after: { published: false },
          })
          await reject(unpublish!.id)
          await runOp(
            'schedule_document',
            { collection: 'post', id: 'p1', publishAt: LATER },
            'mcp',
            systemContext('test'),
          )
          const [schedule] = await listPending()
          expect(schedule).toMatchObject({
            actor: 'mcp',
            instruction: `Schedule publish for ${LATER}`,
          })
          await reject(schedule!.id)
          await runOp(
            'delete_document',
            { collection: 'post', id: 'p1' },
            'mcp',
            systemContext('test'),
          )
          expect(await listPending()).toEqual([
            expect.objectContaining({
              type: 'delete',
              actor: 'mcp',
              instruction: 'Delete document',
            }),
          ])
          expect(await publicTitle()).toBe('Hello')
        })
      })
    },
  )
}
