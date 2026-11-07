---
title: Custom Document State Strategies
id: custom-strategies
order: 4
description: "Write your own document state strategy for TanStack CMS: a legal and editorial sign-off that runs in parallel, built with XState, charted with Mermaid, and proven with the acceptance suite every storage adapter runs."
keywords:
  - tanstack cms
  - document state strategy
  - workflow
  - parallel approval
  - xstate
  - actOnDocument
  - availableDocumentActions
  - runDocumentStateAcceptance
---

The built-in [review strategy](./review-queue#choosing-the-flow-document-state-strategies) covers the common flow: publishers save, everyone else proposes, a reviewer approves. When a collection needs its own flow, write a **document state strategy**. This page builds one where a legal and an editorial reviewer sign off **in parallel**, in either order, before a change goes live.

## The Contract

A strategy is a plain object. Core asks it what an action does and runs the answer; it never interprets the strategy's state.

- `decide(ctx, doc, action)` returns a new `state` and the `effects` to run (`stage()`, `commit()`, `publish()`, `unpublish()`, `schedule({ publishAt })`, `discard()`, `emit(event, payload)`), or `{ reject: reason }`.
- `availableActions(ctx, doc)` lists what `ctx` may do now. The admin shows these as buttons.
- `label(state, doc)` is the status the admin shows.
- `describe()` returns the state graph for the chart below.
- `migrate({ version, state })` upgrades change sets an older `version` wrote.

Core stores `state` on the document's one open change set with the strategy's `id@version`, writes the audit entry for every decision, emits the `document.*` events, and refuses a decision that breaks its rules (see [Review Queue](./review-queue#choosing-the-flow-document-state-strategies)): a published document's content changes only with `publish`, an incoming change must be staged or committed, and `document.*` events are core's. Publish is actor-neutral: the strategy's decision and the caller's permissions govern it — there is no agent publish floor.

## Parallel Approval with XState

`legal-review` works like this:

- An **author's** `edit` stages the change set with both approvals pending. A new edit resets them.
- A user with the `legal` role sees **Approve (legal)** and **Reject (legal)**; an `editor` sees the editorial pair. The author sees neither.
- The last approval commits and publishes, or, if the author asked for a `publishAt`, schedules the change set; the scheduler then fires `publish` as actor `scheduler`.
- A rejection sends the change set back to the author (`changesRequested`) and emits `legal-review.rejected`.

XState is optional: core never imports it. The machine runs through XState's pure `transition()`, so `decide` keeps no actor alive between requests, and the stored state is the snapshot's plain JSON.

```ts validate=type
/**
 * `legal-review`: legal and editorial approval run in parallel on one change
 * set, as an XState machine behind the `DocumentStateStrategy` interface.
 * Core never imports XState; it stores what `decide` returns.
 *
 * The persisted state is the snapshot's `value` and `context` (plain JSON).
 * The machine runs through XState's pure `transition()`, so `decide` has no
 * running actor to keep alive between requests.
 */
import { assign, initialTransition, setup, transition } from 'xstate'
import {
  actorOf,
  commit,
  discard,
  emit,
  publish,
  schedule,
  stage,
} from '@tanstack/cms-core'
import type { AnyStateNode, StateValue } from 'xstate'
import type {
  AccessContext,
  Action,
  ActionDescriptor,
  DocView,
  DocumentStateStrategy,
  Effect,
  StateGraph,
  StrategyActor,
} from '@tanstack/cms-core'

export interface LegalReviewContext {
  /** A publish time the author asked for; approvals gate it. */
  publishAt: string | null
}

export interface LegalReviewState {
  value: StateValue
  context: LegalReviewContext
}

type Region = 'legal' | 'editorial'

type LegalReviewEvent =
  | { type: 'edit'; actor: StrategyActor; publishAt: string | null }
  | { type: 'discard'; actor: StrategyActor }
  | { type: 'publish'; actor: StrategyActor }
  | { type: `approve:${Region}`; actor: StrategyActor }
  | { type: `reject:${Region}`; actor: StrategyActor; reason: string }

const REVIEWER_ROLE: Record<Region, string> = {
  legal: 'legal',
  editorial: 'editor',
}

function hasRole(actor: StrategyActor, role: string): boolean {
  return actor.roles.includes(role)
}

interface MachineOptions {
  /**
   * v1 sends a rejected change set back to the author ("changes requested").
   * v2 drops that state: a rejection discards the change set.
   */
  onReject: 'changesRequested' | 'discard'
}

function createLegalReviewMachine({ onReject }: MachineOptions) {
  const rejected =
    onReject === 'changesRequested'
      ? '#legal-review.changesRequested'
      : '#legal-review.discarded'

  return setup({
    types: {
      context: {} as LegalReviewContext,
      events: {} as LegalReviewEvent,
    },
    guards: {
      isAuthor: ({ event }) => hasRole(event.actor, 'author'),
      isLegal: ({ event }) => hasRole(event.actor, REVIEWER_ROLE.legal),
      isEditor: ({ event }) => hasRole(event.actor, REVIEWER_ROLE.editorial),
      isScheduler: ({ event }) => event.actor.type === 'scheduler',
      hasPublishAt: ({ context }) => context.publishAt !== null,
    },
    actions: {
      rememberPublishAt: assign({
        publishAt: ({ event }) =>
          event.type === 'edit' ? event.publishAt : null,
      }),
      // Effect markers: `transition()` returns them and `decide` maps them
      // to effects. Nothing runs inside the machine.
      stage: () => {},
      commit: () => {},
      publish: () => {},
      discard: () => {},
      schedule: (_, _params: { publishAt: string }) => {},
      emit: (_, _params: { event: string; region: Region }) => {},
    },
  }).createMachine({
    id: 'legal-review',
    initial: 'idle',
    context: { publishAt: null },
    states: {
      idle: {
        on: {
          edit: {
            guard: 'isAuthor',
            target: 'review',
            actions: ['stage', 'rememberPublishAt'],
          },
        },
      },
      review: {
        type: 'parallel',
        on: {
          // Strategy choice for acceptance step 4: any edit resets both
          // approvals.
          edit: {
            guard: 'isAuthor',
            target: 'review',
            reenter: true,
            actions: ['stage', 'rememberPublishAt'],
          },
          discard: { guard: 'isAuthor', target: 'discarded' },
        },
        states: {
          legal: {
            initial: 'pending',
            states: {
              pending: {
                on: {
                  'approve:legal': { guard: 'isLegal', target: 'approved' },
                  'reject:legal': {
                    guard: 'isLegal',
                    target: rejected,
                    actions: {
                      type: 'emit',
                      params: {
                        event: 'legal-review.rejected',
                        region: 'legal',
                      },
                    },
                  },
                },
              },
              approved: { type: 'final' },
            },
          },
          editorial: {
            initial: 'pending',
            states: {
              pending: {
                on: {
                  'approve:editorial': {
                    guard: 'isEditor',
                    target: 'approved',
                  },
                  'reject:editorial': {
                    guard: 'isEditor',
                    target: rejected,
                    actions: {
                      type: 'emit',
                      params: {
                        event: 'legal-review.rejected',
                        region: 'editorial',
                      },
                    },
                  },
                },
              },
              approved: { type: 'final' },
            },
          },
        },
        // Both regions final: publish now, or at the time the author asked for.
        onDone: [
          {
            guard: 'hasPublishAt',
            target: 'scheduled',
            actions: {
              type: 'schedule',
              params: ({ context }) => ({ publishAt: context.publishAt ?? '' }),
            },
          },
          { target: 'published', actions: ['commit', 'publish'] },
        ],
      },
      ...(onReject === 'changesRequested'
        ? {
            changesRequested: {
              on: {
                edit: {
                  guard: 'isAuthor',
                  target: 'review',
                  actions: ['stage', 'rememberPublishAt'],
                },
                discard: { guard: 'isAuthor', target: 'discarded' },
              },
            },
          }
        : {}),
      scheduled: {
        on: {
          edit: {
            guard: 'isAuthor',
            target: 'review',
            actions: ['stage', 'rememberPublishAt'],
          },
          discard: { guard: 'isAuthor', target: 'discarded' },
          publish: {
            guard: 'isScheduler',
            target: 'published',
            actions: ['commit', 'publish'],
          },
        },
      },
      published: { type: 'final' },
      discarded: { type: 'final', entry: 'discard' },
    },
  })
}

type LegalReviewMachine = ReturnType<typeof createLegalReviewMachine>

const CANDIDATE_ACTIONS: ReadonlyArray<ActionDescriptor> = [
  { type: 'edit', label: 'Save changes', tone: 'primary' },
  { type: 'approve:legal', label: 'Approve (legal)', tone: 'primary' },
  { type: 'reject:legal', label: 'Reject (legal)', tone: 'danger' },
  { type: 'approve:editorial', label: 'Approve (editorial)', tone: 'primary' },
  { type: 'reject:editorial', label: 'Reject (editorial)', tone: 'danger' },
  { type: 'discard', label: 'Discard changes', tone: 'danger' },
  { type: 'publish', label: 'Publish' },
]

function toEvent(ctx: AccessContext, action: Action): LegalReviewEvent | null {
  const actor = actorOf(ctx)
  switch (action.type) {
    case 'edit': {
      const at = action.input?.publishAt
      return {
        type: 'edit',
        actor,
        publishAt: typeof at === 'string' ? at : null,
      }
    }
    case 'discard':
    case 'publish':
    case 'approve:legal':
    case 'approve:editorial':
      return { type: action.type, actor }
    case 'reject:legal':
    case 'reject:editorial': {
      const reason = action.input?.reason
      return {
        type: action.type,
        actor,
        reason: typeof reason === 'string' ? reason : '',
      }
    }
    default:
      return null
  }
}

function toEffects(
  actions: ReadonlyArray<{ type: string; params: unknown }>,
): Array<Effect> {
  const effects: Array<Effect> = []
  for (const action of actions) {
    const params = (action.params ?? {}) as Record<string, unknown>
    switch (action.type) {
      case 'stage':
        effects.push(stage())
        break
      case 'commit':
        effects.push(commit())
        break
      case 'publish':
        effects.push(publish())
        break
      case 'discard':
        effects.push(discard())
        break
      case 'schedule':
        effects.push(schedule({ publishAt: String(params.publishAt) }))
        break
      case 'emit':
        effects.push(emit(String(params.event), { region: params.region }))
        break
      // XState built-ins (assign) are already folded into the snapshot.
    }
  }
  return effects
}

function regionLabel(value: StateValue): string | null {
  if (typeof value === 'string') return null
  const review = value.review
  if (!review || typeof review === 'string') return null
  return `legal: ${String(review.legal)}, editorial: ${String(review.editorial)}`
}

function graphOf(root: AnyStateNode): StateGraph {
  const nodes: Array<StateGraph['nodes'][number]> = []
  const edges: Array<StateGraph['edges'][number]> = []
  const visit = (node: AnyStateNode, parent?: string) => {
    if (node !== root) {
      nodes.push({
        id: node.id,
        label: node.key,
        ...(parent && parent !== root.id ? { parent } : {}),
        ...(node.type === 'parallel' ? { parallel: true } : {}),
        ...(node.type === 'final' ? { final: true } : {}),
      })
    }
    for (const [eventType, transitions] of node.transitions) {
      for (const t of transitions) {
        for (const target of t.target ?? []) {
          const action = eventType.startsWith('xstate.done.state.')
            ? 'done'
            : eventType
          edges.push({ from: node.id, to: target.id, action })
        }
      }
    }
    for (const child of Object.values(node.states)) visit(child, node.id)
  }
  visit(root)
  return { nodes, edges }
}

export interface LegalReviewStrategyOptions {
  version: number
  onReject: MachineOptions['onReject']
  migrate?: DocumentStateStrategy<LegalReviewState>['migrate']
}

export function defineLegalReview(
  options: LegalReviewStrategyOptions,
): DocumentStateStrategy<LegalReviewState> & { machine: LegalReviewMachine } {
  const machine = createLegalReviewMachine({ onReject: options.onReject })

  const restore = (state: LegalReviewState | undefined) =>
    state
      ? machine.resolveState({ value: state.value, context: state.context })
      : initialTransition(machine)[0]

  const persist = (snapshot: ReturnType<typeof restore>): LegalReviewState => ({
    value: snapshot.value,
    context: { ...snapshot.context },
  })

  return {
    id: 'legal-review',
    version: options.version,
    machine,
    // This strategy's `decide` only ever stages an agent edit (never returns a
    // publish effect for it), so agents stage but never publish through it.
    decide(ctx, doc, action) {
      const snapshot = restore(doc.changeSet?.workflow?.state)
      const event = toEvent(ctx, action)
      if (!event || !snapshot.can(event)) {
        return {
          reject: `${action.type} is not available to ${actorOf(ctx).id} in ${JSON.stringify(snapshot.value)}`,
        }
      }
      const [next, actions] = transition(machine, snapshot, event)
      return { state: persist(next), effects: toEffects(actions) }
    },
    availableActions(ctx, doc) {
      const snapshot = restore(doc.changeSet?.workflow?.state)
      return CANDIDATE_ACTIONS.filter((candidate) => {
        const event = toEvent(ctx, { type: candidate.type })
        return event !== null && snapshot.can(event)
      })
    },
    label(state, doc: DocView<LegalReviewState>) {
      const live = doc.live?.published ? 'Published' : 'Unpublished'
      if (!state) return live
      const regions = regionLabel(state.value)
      if (regions) return `Pending Review (${regions})`
      switch (state.value) {
        case 'changesRequested':
          return 'Changes requested'
        case 'scheduled':
          return `Scheduled for ${state.context.publishAt ?? '?'}`
        default:
          return live
      }
    },
    describe: () => graphOf(machine.root),
    ...(options.migrate ? { migrate: options.migrate } : {}),
  }
}

export const legalReview = defineLegalReview({
  version: 1,
  onReject: 'changesRequested',
})

/** `@2` removes `changesRequested`; in-flight v1 change sets there resume review. */
export const legalReviewV2 = defineLegalReview({
  version: 2,
  onReject: 'discard',
  migrate: ({ state }) => {
    const prior = state as LegalReviewState
    if (prior.value === 'changesRequested') {
      return {
        state: {
          value: { review: { legal: 'pending', editorial: 'pending' } },
          context: prior.context,
        },
      }
    }
    return { state: prior }
  },
})

/** `@2` with no `migrate`: core must report v1 change sets as stranded. */
export const legalReviewV2WithoutMigrate = defineLegalReview({
  version: 2,
  onReject: 'discard',
})
```

Install `xstate` in your app, then set the strategy on the collection. The approver's session also needs the rights core checks before a decision writes live content (`content.write` and `content.publish`), so declare the `legal` role:

```ts
defineCms({
  roles: {
    legal: ['content.read', 'content.write', 'content.publish', 'review.decide'],
  },
  collections: [{ ...post, documentState: legalReview }],
})
```

## The Chart

`stateGraphToMermaid(strategy.describe())` turns a strategy's graph into a Mermaid state diagram. For `legal-review`:

```mermaid
stateDiagram-v2
  state "idle" as legal_review_idle
  state "review" as legal_review_review
  state legal_review_review {
    state "legal" as legal_review_review_legal
    state legal_review_review_legal {
      state "pending" as legal_review_review_legal_pending
      state "approved" as legal_review_review_legal_approved
      legal_review_review_legal_approved --> [*]
      legal_review_review_legal_pending --> legal_review_review_legal_approved: approve:legal
    }
    --
    state "editorial" as legal_review_review_editorial
    state legal_review_review_editorial {
      state "pending" as legal_review_review_editorial_pending
      state "approved" as legal_review_review_editorial_approved
      legal_review_review_editorial_approved --> [*]
      legal_review_review_editorial_pending --> legal_review_review_editorial_approved: approve:editorial
    }
  }
  state "changesRequested" as legal_review_changesRequested
  state "scheduled" as legal_review_scheduled
  state "published" as legal_review_published
  legal_review_published --> [*]
  state "discarded" as legal_review_discarded
  legal_review_discarded --> [*]
  legal_review_idle --> legal_review_review: edit
  legal_review_review --> legal_review_review: edit
  legal_review_review --> legal_review_discarded: discard
  legal_review_review --> legal_review_scheduled: done
  legal_review_review --> legal_review_published: done
  legal_review_review_legal_pending --> legal_review_changesRequested: reject:legal
  legal_review_review_editorial_pending --> legal_review_changesRequested: reject:editorial
  legal_review_changesRequested --> legal_review_review: edit
  legal_review_changesRequested --> legal_review_discarded: discard
  legal_review_scheduled --> legal_review_review: edit
  legal_review_scheduled --> legal_review_discarded: discard
  legal_review_scheduled --> legal_review_published: publish
```

## Acting on Documents

The admin and the HTTP API drive strategies through the same server calls you can use directly from `@tanstack/cms-core/server`:

```ts validate=type
import {
  actOnDocument,
  availableDocumentActions,
  documentStateLabel,
  readChangeSet,
} from '@tanstack/cms-core/server'
import type { AccessContext } from '@tanstack/cms-core'

export async function approveLegal(ctx: AccessContext, id: string) {
  const offered = await availableDocumentActions(ctx, 'post', id)
  if (!offered.some((a) => a.type === 'approve:legal')) return null
  await actOnDocument(ctx, {
    collection: 'post',
    id,
    action: { type: 'approve:legal' },
  })
  return {
    label: await documentStateLabel('post', id),
    changeSet: await readChangeSet('post', id),
  }
}
```

A refused decision throws `CmsError` `FORBIDDEN` with `details.rule` naming the rule, and lands in the audit trail as `refused`. The admin review page (`/review`) labels each change set with `label()`, shows the buttons `availableActions()` offers, and runs them with `actOnDocument`.

## Version Bumps and Stranded Change Sets

Bump `version` when you change the machine in a way old state can't follow, and give the new version a `migrate` that maps the old state forward. In the example, `legalReviewV2` drops `changesRequested`, and its `migrate` sends those change sets back to review with both approvals pending. `legalReviewV2WithoutMigrate` has no `migrate`, so the same change sets are stranded under it.

A change set the strategy can't read (another strategy wrote it, there is no `migrate`, or `migrate` returns `{ stranded: reason }`) is **stranded**. Core doesn't ask the strategy about it: it refuses every action except `discard` by a reviewer (`review.decide`), which core runs itself. `listStrandedChangeSets()` lists them, and the review page shows them with a **Discard** button.

## Proving It: the Acceptance Suite

`@tanstack/cms-core/document-state/acceptance` exports the suite this example passes: the eleven parallel-approval steps (staging, per-actor actions, either-order approval, resets, publishing, atomic refusals, audit, scheduling, restarts, version bumps) and core's rules. The test runner and the strategies are injected, so it runs under any framework, and every storage adapter runs it:

```ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runDocumentStateAcceptance } from '@tanstack/cms-core/document-state/acceptance'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { legalReview, legalReviewV2, legalReviewV2WithoutMigrate } from './legal-review'

runDocumentStateAcceptance(
  'pglite',
  {
    // A fresh database per test; the opener runs again on every restart.
    database: () => {
      const dataDir = tempDir()
      return () => createPgliteStorage({ dataDir })
    },
    strategies: { legalReview, legalReviewV2, legalReviewV2WithoutMigrate },
  },
  { describe, it, expect, beforeEach, afterEach },
)
```

## Next Steps

- [Review Queue & Drafts](./review-queue) - The built-in strategy and its chart
- [Events & Hooks](../architecture/events-and-hooks) - Reacting to `document.*` and your strategy's own events
- [Authentication & Access Control](../architecture/authentication) - Roles and permissions
