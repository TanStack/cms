/**
 * The document state strategy API the acceptance spec and the XState sketch
 * are written against.
 *
 * Phase 0 drafted it here; phase 4a promoted the types and effect constructors
 * into `@tanstack/cms-core` (`src/document-state.ts`), and `ctx` is the phase
 * 2a `AccessContext`. This module now re-exports the real API and keeps the
 * draft's context helpers, built from real contexts. It stays test-local
 * because the context builders are internal until phase 2b.
 */
import { agentContext as engineAgentContext } from '../../src/server/access-context'
import { accessContext, systemContext } from '../../src/server/access-context'
import type { AccessContext, ReadMode } from '../../src/server/access-context'
import type { CmsSession } from '../../src/lib/auth'

export {
  actorOf,
  commit,
  discard,
  emit,
  publish,
  schedule,
  stage,
  strategyKey,
  unpublish,
} from '../../src/document-state'
export type {
  Action,
  ActionDescriptor,
  ChangeSetView,
  DocView,
  DocumentStateStrategy,
  Effect,
  StateGraph,
  StrategyActor as Actor,
} from '../../src/document-state'
export type { AccessContext, ReadMode }
export { publicContext } from '../../src/server/access-context'
export { systemContext }

/** The scheduler, as core builds it for scheduled publishes. */
export const schedulerContext = (): AccessContext =>
  systemContext('scheduled publishing', { actor: 'scheduler' })

/**
 * A signed-in user. A session holds one role today, so only `roles[0]` is
 * used; the role is taken as declared (no `defineCms` role registry check),
 * so strategy-defined roles such as `legal` work.
 */
function session(id: string, roles: ReadonlyArray<string>): CmsSession {
  return {
    isAuthenticated: true,
    isAdmin: false,
    role: roles[0] ?? null,
    permissions: [],
    user: { id },
  }
}

export function userContext(
  id: string,
  roles: ReadonlyArray<string>,
  mode: ReadMode = 'edit',
): AccessContext {
  return accessContext({ session: session(id, roles), mode })
}

export function agentContext(
  name: string,
  roles: ReadonlyArray<string> = ['author'],
): AccessContext {
  const agent = `agent:${name}`
  return engineAgentContext({ agent, session: session(agent, roles) })
}
