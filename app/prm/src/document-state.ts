/**
 * The PRM's document state strategy: owner direct, agent review.
 *
 * The PRM is personal, so a signed-in person who may publish (owner, member,
 * editor) commits their own saves at once; nobody approves their own notes.
 * Agent writes (the `enrich` agent, MCP keys, `import_people`) go through the
 * review flow: they stage in `/review` unless the instance's
 * `approvalRequired` setting is off, in which case they are approved at once
 * as `auto-approve`. Either way they stay attributed and audited.
 */
import { actorOf, directStrategy, reviewStrategy } from '@tanstack/cms-core'
import type {
  AccessContext,
  DocumentStateStrategy,
  ReviewState,
  ReviewStrategyOptions,
} from '@tanstack/cms-core'

const SAVES = new Set(['edit', 'submit', 'import'])

function ownsTheirSaves(ctx: AccessContext): boolean {
  return (
    actorOf(ctx).type === 'user' &&
    ctx.permissions.some((p) => p === 'content.publish')
  )
}

export function ownerDirectAgentReview(
  options: Pick<ReviewStrategyOptions, 'autoApprove'> = {},
): DocumentStateStrategy<ReviewState> {
  const review = reviewStrategy(options)
  const direct = directStrategy()
  return {
    ...review,
    id: 'prm-owner-direct',
    version: 1,
    decide(ctx, doc, action) {
      return SAVES.has(action.type) && ownsTheirSaves(ctx)
        ? direct.decide(ctx, doc, action)
        : review.decide(ctx, doc, action)
    },
  }
}
