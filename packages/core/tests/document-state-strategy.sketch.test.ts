/**
 * Runs the `legal-review@1` XState sketch on its own, with no core: proves the
 * strategy half of the acceptance spec is expressible through the strategy
 * interface (`src/document-state.ts`). Core carrying state between calls is simulated by passing
 * the returned state back in.
 */
import { createActor } from 'xstate'
import { describe, expect, it } from 'vitest'
import {
  commit,
  discard,
  emit,
  publish,
  schedule,
  stage,
  strategyKey,
  unpublish,
} from '../src/index'
import {
  agentContext,
  schedulerContext,
  userContext,
} from './document-state/contexts'
import {
  legalReview,
  legalReviewV2,
} from './document-state/legal-review.xstate'
import type { AccessContext, Action, DocView, Effect } from '../src/index'
import type { LegalReviewState } from './document-state/legal-review.xstate'

const author = userContext('user:ada', 'author')
const lawyer = userContext('user:lee', 'legal')
const editor = userContext('user:eve', 'editor')

function view(state?: LegalReviewState): DocView<LegalReviewState> {
  return {
    collection: 'post',
    id: 'p1',
    live: {
      doc: { title: 'Hello' },
      revision: 3,
      published: true,
      publishAt: null,
      unpublishAt: null,
    },
    changeSet: state
      ? {
          id: 'chg_9',
          version: 1,
          type: 'update',
          source: 'review',
          actor: 'user:ada',
          after: { title: 'Hello, world' },
          baseRevision: 3,
          publishAt: null,
          workflow: { strategy: strategyKey(legalReview), state },
        }
      : null,
  }
}

async function decide(
  ctx: AccessContext,
  action: Action,
  state?: LegalReviewState,
): Promise<{ state: LegalReviewState; effects: ReadonlyArray<Effect> }> {
  const decision = await legalReview.decide(ctx, view(state), action)
  if ('reject' in decision) throw new Error(decision.reject)
  if (!decision.state) throw new Error('legal-review always returns a state')
  return { state: decision.state, effects: decision.effects ?? [] }
}

const actionTypes = (ctx: AccessContext, state?: LegalReviewState) =>
  legalReview.availableActions(ctx, view(state)).map((a) => a.type)

const edit: Action = { type: 'edit', patch: { title: 'Hello, world' } }

describe('draft effect constructors', () => {
  it('build the plain JSON objects core stores in audit rows', () => {
    const effects = [
      stage(),
      commit(),
      publish(),
      publish(2),
      unpublish(),
      schedule({ publishAt: '2026-12-01T09:00:00.000Z' }),
      discard(),
      emit('legal-review.rejected', { region: 'legal' }),
    ]
    expect(JSON.parse(JSON.stringify(effects))).toEqual([
      { type: 'stage' },
      { type: 'commit' },
      { type: 'publish' },
      { type: 'publish', revision: 2 },
      { type: 'unpublish' },
      { type: 'schedule', publishAt: '2026-12-01T09:00:00.000Z' },
      { type: 'discard' },
      {
        type: 'emit',
        event: 'legal-review.rejected',
        payload: { region: 'legal' },
      },
    ])
  })
})

describe('legal-review@1 XState sketch against the draft strategy interface', () => {
  it('stages an author edit with both regions pending', async () => {
    const { state, effects } = await decide(author, edit)
    expect(effects).toEqual([stage()])
    expect(state.value).toEqual({
      review: { legal: 'pending', editorial: 'pending' },
    })
    expect(legalReview.label(state, view(state))).toBe(
      'Pending review (legal: pending, editorial: pending)',
    )
  })

  it('offers each reviewer only their own region', async () => {
    const { state } = await decide(author, edit)
    expect(actionTypes(lawyer, state)).toEqual([
      'approve:legal',
      'reject:legal',
    ])
    expect(actionTypes(editor, state)).toEqual([
      'approve:editorial',
      'reject:editorial',
    ])
    expect(actionTypes(author, state)).toEqual(['edit', 'discard'])
  })

  it('reaches commit + publish in either approval order', async () => {
    for (const [first, second] of [
      [lawyer, editor],
      [editor, lawyer],
    ] as const) {
      const verb = (ctx: AccessContext) =>
        ctx === lawyer ? 'approve:legal' : 'approve:editorial'
      const staged = await decide(author, edit)
      const half = await decide(first, { type: verb(first) }, staged.state)
      expect(half.effects).toEqual([])
      const done = await decide(second, { type: verb(second) }, half.state)
      expect(done.effects).toEqual([commit(), publish()])
      expect(done.state.value).toBe('published')
    }
  })

  it('rejects a reviewer acting outside their region', async () => {
    const { state } = await decide(author, edit)
    const decision = await legalReview.decide(editor, view(state), {
      type: 'approve:legal',
    })
    expect(decision).toHaveProperty('reject')
  })

  it('sends a rejection back to the author, then lets them discard', async () => {
    const staged = await decide(author, edit)
    const rejected = await decide(
      lawyer,
      { type: 'reject:legal' },
      staged.state,
    )
    expect(rejected.state.value).toBe('changesRequested')
    expect(rejected.effects).toEqual([
      emit('legal-review.rejected', { region: 'legal' }),
    ])
    const dropped = await decide(author, { type: 'discard' }, rejected.state)
    expect(dropped.effects).toEqual([discard()])
  })

  it('resets both approvals on an edit during partial approval', async () => {
    const staged = await decide(author, edit)
    const half = await decide(lawyer, { type: 'approve:legal' }, staged.state)
    const again = await decide(author, edit, half.state)
    expect(again.effects).toEqual([stage()])
    expect(again.state.value).toEqual({
      review: { legal: 'pending', editorial: 'pending' },
    })
  })

  it('schedules instead of publishing when the author asked for a time, and lets only the scheduler fire it', async () => {
    const publishAt = '2026-12-01T09:00:00.000Z'
    const staged = await decide(author, { ...edit, input: { publishAt } })
    const half = await decide(lawyer, { type: 'approve:legal' }, staged.state)
    const done = await decide(editor, { type: 'approve:editorial' }, half.state)
    expect(done.effects).toEqual([schedule({ publishAt })])
    expect(done.state.value).toBe('scheduled')
    expect(actionTypes(author, done.state)).not.toContain('publish')
    expect(actionTypes(schedulerContext(), done.state)).toEqual(['publish'])

    const fired = await decide(
      schedulerContext(),
      { type: 'publish' },
      done.state,
    )
    expect(fired.effects).toEqual([commit(), publish()])
  })

  it('lets an agent stage but never approve or publish', async () => {
    const agent = agentContext('enrich')
    const { effects } = await decide(agent, edit)
    expect(effects).toEqual([stage()])
    expect(legalReview.grants).toBeUndefined()
  })

  it('survives a JSON round trip and restores into a live XState actor', async () => {
    const staged = await decide(author, edit)
    const half = await decide(lawyer, { type: 'approve:legal' }, staged.state)
    const stored = JSON.parse(JSON.stringify(half.state)) as LegalReviewState

    const done = await decide(editor, { type: 'approve:editorial' }, stored)
    expect(done.effects).toEqual([commit(), publish()])

    const actor = createActor(legalReview.machine, {
      snapshot: legalReview.machine.resolveState(stored),
    })
    expect(actor.getSnapshot().value).toEqual(half.state.value)
  })

  it('@2 migrates the removed changesRequested state back into review', async () => {
    const staged = await decide(author, edit)
    const rejected = await decide(
      lawyer,
      { type: 'reject:legal' },
      staged.state,
    )
    expect(
      legalReviewV2.migrate?.({ version: 1, state: rejected.state }),
    ).toEqual({
      state: {
        value: { review: { legal: 'pending', editorial: 'pending' } },
        context: { publishAt: null },
      },
    })
    expect(() =>
      legalReviewV2.machine.resolveState({
        value: 'changesRequested',
        context: { publishAt: null },
      }),
    ).toThrow()
  })

  it('describes its graph for the generated Mermaid chart', () => {
    const graph = legalReview.describe?.()
    expect(graph?.nodes).toEqual(
      expect.arrayContaining([
        { id: 'legal-review.review', label: 'review', parallel: true },
        {
          id: 'legal-review.review.legal',
          label: 'legal',
          parent: 'legal-review.review',
        },
        {
          id: 'legal-review.published',
          label: 'published',
          final: true,
        },
      ]),
    )
    expect(graph?.edges).toEqual(
      expect.arrayContaining([
        {
          from: 'legal-review.review.legal.pending',
          to: 'legal-review.review.legal.approved',
          action: 'approve:legal',
        },
        {
          from: 'legal-review.review',
          to: 'legal-review.published',
          action: 'done',
        },
      ]),
    )
  })
})
