/**
 * Access contexts for running a strategy without an engine (the sketch test).
 * Roles are taken as declared, with no `defineCms` role registry, so
 * strategy-defined roles such as `legal` work.
 */
import { accessContext, systemContext } from '../../src/server'
import type { AccessContext } from '../../src/server'
import type { CmsSession } from '../../src/lib/auth'

export const schedulerContext = (): AccessContext =>
  systemContext('scheduled publishing', { actor: 'scheduler' })

function session(id: string, role: string): CmsSession {
  return {
    isAuthenticated: true,
    isAdmin: false,
    role,
    permissions: [],
    user: { id },
  }
}

export function userContext(id: string, role: string): AccessContext {
  return accessContext({ session: session(id, role), mode: 'edit' })
}

export function agentContext(name: string, role = 'author'): AccessContext {
  const agent = `agent:${name}`
  return accessContext({ session: session(agent, role), agent, mode: 'edit' })
}
