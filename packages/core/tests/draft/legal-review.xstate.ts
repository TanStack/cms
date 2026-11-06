/**
 * XState sketch of `legal-review@1`: legal and editorial approval run in
 * parallel on one change set, written against the
 * `DocumentStateStrategy` interface. XState is the documented power path,
 * not the engine: core never imports it, it only stores what `decide`
 * returns.
 *
 * The persisted state is the snapshot's `value` and `context` (plain JSON).
 * The machine runs through XState's pure `transition()`, so `decide` has no
 * running actor to keep alive between requests.
 *
 * Phase 4c turns this into the docs example that passes
 * `document-state-strategy.acceptance.test.ts`.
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
} from './document-state-strategy'
import type { AnyStateNode, StateValue } from 'xstate'
import type {
  AccessContext,
  Action,
  ActionDescriptor,
  Actor,
  DocView,
  DocumentStateStrategy,
  Effect,
  StateGraph,
} from './document-state-strategy'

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
  | { type: 'edit'; actor: Actor; publishAt: string | null }
  | { type: 'discard'; actor: Actor }
  | { type: 'publish'; actor: Actor }
  | { type: `approve:${Region}`; actor: Actor }
  | { type: `reject:${Region}`; actor: Actor; reason: string }

const REVIEWER_ROLE: Record<Region, string> = {
  legal: 'legal',
  editorial: 'editor',
}

function hasRole(actor: Actor, role: string): boolean {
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
    // No `grants`: agents may edit (and so stage), never publish.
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
      if (regions) return `Pending review (${regions})`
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
