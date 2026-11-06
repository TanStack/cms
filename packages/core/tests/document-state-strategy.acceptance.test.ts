/**
 * Acceptance spec for the document state strategy interface: legal and
 * editorial approval in parallel on one change set (cms-refactor-plan.md,
 * item 7, "The parallel-approval acceptance test", steps 1–11).
 *
 * Skipped until phase 4c. Phase 4a promoted the draft types into `src`
 * (`./draft/document-state-strategy` re-exports them); 4b and 4c add what
 * `./draft/acceptance-harness` lists, implement `createAcceptanceHarness`
 * against the real engine, and remove the `.skip`. If a step can't pass
 * without reaching into core internals, the interface is wrong, not the spec.
 *
 * The decided model this encodes:
 * - Core owns live (`published`, schedule, revisions). The strategy owns the
 *   workflow state of the one coalesced pending change set per document.
 * - The strategy acts only through effects: `stage`, `commit`,
 *   `publish(revision?)`, `unpublish`, `schedule`, `discard`, `emit`.
 * - Core enforces: decisions are atomic; a live doc's content changes only
 *   through `publish`; audit is written by core, never an effect; core emits
 *   `document.published|unpublished` from the effects; agents can't cause a
 *   publish unless the strategy grants it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAcceptanceHarness } from './draft/acceptance-harness'
import {
  agentContext,
  commit,
  emit,
  publicContext,
  publish,
  schedule,
  schedulerContext,
  stage,
  strategyKey,
  systemContext,
  userContext,
} from './draft/document-state-strategy'
import {
  legalReview,
  legalReviewV2,
  legalReviewV2WithoutMigrate,
} from './draft/legal-review.xstate'
import type { AcceptanceHarness, DocRef } from './draft/acceptance-harness'
import type {
  AccessContext,
  DocumentStateStrategy,
} from './draft/document-state-strategy'
import type { LegalReviewState } from './draft/legal-review.xstate'

const p1: DocRef = { collection: 'post', id: 'p1' }
const p2: DocRef = { collection: 'post', id: 'p2' }

const author = userContext('user:ada', ['author'])
const lawyer = userContext('user:lee', ['legal'])
const editor = userContext('user:eve', ['editor'])
const reader = publicContext()

const bothPending = { review: { legal: 'pending', editorial: 'pending' } }
const legalApproved = { review: { legal: 'approved', editorial: 'pending' } }
const editorialApproved = {
  review: { legal: 'pending', editorial: 'approved' },
}

const PUBLISH_AT = '2026-12-01T09:00:00.000Z'

// Step 10: the whole scenario runs once per storage dialect.
describe.skip.each(['libsql', 'postgres'] as const)(
  'document state strategy acceptance: parallel approval (%s)',
  (storage) => {
    let cms: AcceptanceHarness<LegalReviewState>

    beforeEach(async () => {
      cms = await createAcceptanceHarness({
        storage,
        collection: 'post',
        strategy: legalReview,
      })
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

    it('1. an author edit stages a change set with both approvals pending; live is untouched', async () => {
      const result = await edit('Hello, world')

      expect(result).toMatchObject({ ok: true, effects: [stage()] })
      expect(result.ok && result.state?.value).toEqual(bothPending)

      const changeSet = await cms.changeSet(p1)
      expect(changeSet).toMatchObject({
        actor: 'user:ada',
        after: { title: 'Hello, world' },
        baseRevision: 3,
        workflow: {
          strategy: 'legal-review@1',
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
      expect(authorActions).not.toContain('approve:legal')
      expect(authorActions).not.toContain('reject:legal')
      expect(authorActions).not.toContain('approve:editorial')
      expect(authorActions).not.toContain('reject:editorial')
      // A system context is privileged for core, not a reviewer for the strategy.
      expect(await actionTypes(systemContext('acceptance-spec'))).toEqual([])

      // A verb the strategy didn't offer is refused, and nothing changes.
      expect(await act(author, 'approve:legal')).toMatchObject({ ok: false })
      expect((await cms.changeSet(p1))?.workflow?.state.value).toEqual(
        bothPending,
      )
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

    it('7. every decision writes an audit row (actor, action, from/to, effects); core emits document.published once', async () => {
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
      // Audit is core's job: no strategy effect asked for it.
      expect(
        (await cms.events()).filter((e) => e.type === 'document.published'),
      ).toEqual([
        expect.objectContaining({
          collection: 'post',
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
      // Only the scheduler can fire the scheduled publish.
      expect(await actionTypes(author)).not.toContain('publish')
      expect(await actionTypes(schedulerContext())).toEqual(['publish'])

      await cms.runScheduler('2026-11-30T09:00:00.000Z')
      expect(await liveTitle()).toBe('Hello')
      expect((await cms.changeSet(p1))?.workflow?.state.value).toBe('scheduled')

      await cms.runScheduler(PUBLISH_AT)
      expect(await liveTitle()).toBe('Hello, world')
      expect(await cms.changeSet(p1)).toBeNull()

      const audit = await cms.audit(p1)
      expect(audit.at(-1)).toMatchObject({
        actor: 'scheduler',
        action: 'publish',
        effects: [commit(), publish()],
      })
      expect(
        (await cms.events()).filter((e) => e.type === 'document.published'),
      ).toEqual([expect.objectContaining({ id: 'p1', actor: 'scheduler' })])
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
        expect((await cms.changeSet(p1))?.workflow?.state.value).toBe(
          'changesRequested',
        )
      })

      it('@2 without `migrate` reports the in-flight @1 change set as stranded; published docs are unaffected', async () => {
        cms = await cms.restart({ strategy: legalReviewV2WithoutMigrate })

        expect(await cms.strandedChangeSets()).toEqual([
          expect.objectContaining({
            collection: 'post',
            id: 'p1',
            strategy: 'legal-review@1',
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

        const granted = await floor.restart({
          strategy: directForEveryone({ publish: ['agent'] }),
        })
        expect(await granted.as(agent).act(agentEdit)).toMatchObject({
          ok: true,
        })
        expect(await granted.as(reader).get(p1)).toMatchObject({
          doc: { title: 'By agent' },
        })
        await granted.close()
      })

      it.todo(
        '(proposed, not in the plan) core rejects `emit` of reserved `document.*` events, so a strategy cannot forge document.published',
      )
      it.todo(
        '(proposed, not in the plan) core rejects an `edit` decision that neither stages, commits nor rejects, so an incoming patch is never dropped silently',
      )
    })
  },
)
