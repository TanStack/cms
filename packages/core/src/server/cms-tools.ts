/**
 * The CMS operations wrapped as `@tanstack/ai` tools, so they can be handed to
 * both `chat()` (the in-app content agent) and `createMCPServer()` (the HTTP
 * MCP server). `cmsTools(actor, { access })` bakes the actor and the agent's
 * access context into each handler, so the review queue can attribute staged
 * writes to the surface that proposed them and every read is scoped to the
 * agent.
 *
 * The `@tanstack/ai` runtime is injected via `defineCms({ ai: { runtime } })`
 * (`aiRuntime()` from `@tanstack/cms-core/ai`), so core never imports it.
 *
 * Server-only.
 */
/* oxlint-disable typescript/consistent-type-imports -- the `@tanstack/ai` tool
   type is only reachable via a type-only `import()`; a top-level value import
   would pull `@tanstack/ai` into core's bundle (see the bundle-seams test). */
import { getCmsConfig } from '../config'
import type { CmsOpDefinition, CmsToolResult } from '../ops'
import {
  agentOps,
  listSkillsCatalog,
  proposeSkillInstallOp,
  runOp,
} from './cms-ops'
import type { CoreSkillSummary } from './cms-ops'
import { isAccessContext } from './access-context'
import type { AccessContext } from './access-context'
import { hasPermission } from '../lib/access'
import { CmsError } from '../errors'

export {
  listSkillsCatalog as listSkills,
  proposeSkillInstallOp as proposeSkillInstall,
}
export type { CoreSkillSummary }

export interface CmsToolsOptions {
  authorizedOnly?: boolean
  /** Keep only read operations (`op.agent?.kind !== 'write'`). */
  readOnly?: boolean
  /** Custom operation filter. */
  include?: (op: CmsOpDefinition) => boolean
  onResult?: (result: CmsToolResult) => void
  /**
   * The agent's access context, e.g.
   * `accessContext({ session, agent: 'content-agent', mode: 'edit' })`. It
   * decides `authorizedOnly`, and every tool call reads and writes as it. A
   * call's own runtime context (`ctx.context[CMS_ACCESS_KEY]`, which the MCP
   * server sets per request) takes precedence. A call with neither is
   * refused with `UNAUTHORIZED`.
   */
  access?: AccessContext
}

/**
 * The key a tool call's runtime context (`ctx.context`) carries its access
 * context under, for hosts that serve one set of tools to many callers.
 */
export const CMS_ACCESS_KEY = 'cmsAccess'

function callAccess(toolCtx: unknown): AccessContext | undefined {
  const runtime = (toolCtx as { context?: Record<string, unknown> } | undefined)
    ?.context
  const value = runtime?.[CMS_ACCESS_KEY]
  return isAccessContext(value) ? value : undefined
}

export async function cmsTools(actor: string, options?: CmsToolsOptions) {
  const provided = getCmsConfig().ai?.runtime
  if (!provided) {
    throw new CmsError(
      'Agent tools need an AI runtime. Add: ' +
        "import { aiRuntime } from '@tanstack/cms-core/ai'" +
        ' then `defineCms({ ai: { runtime: aiRuntime(), ... } })`.',
      'NOT_CONFIGURED',
    )
  }
  // The provider form (server-only) keeps `@tanstack/ai` out of a client bundle.
  const runtime = typeof provided === 'function' ? await provided() : provided
  // A type-only `import()` keeps the precise `@tanstack/ai` type without a
  // value import (which would pull it into core's bundle).
  const toolDefinition =
    runtime.toolDefinition as typeof import('@tanstack/ai').toolDefinition
  const buildSession = options?.access?.session
  const observe = (
    result: Omit<CmsToolResult, 'result'> & { result: unknown },
  ) => {
    try {
      options?.onResult?.({
        ...result,
        result: JSON.parse(JSON.stringify(result.result ?? null)),
      })
    } catch {
      /* Observers never break a tool write. */
    }
  }
  return agentOps()
    .filter((op) => {
      if (options?.readOnly && (op.agent?.kind ?? 'read') !== 'read') {
        return false
      }
      if (options?.include && !options.include(op)) {
        return false
      }
      if (options?.authorizedOnly && buildSession) {
        if (op.access !== 'public' && !hasPermission(buildSession, op.access)) {
          return false
        }
      }
      return true
    })
    .map((op) =>
      toolDefinition({
        name: op.name,
        description: op.description,
        inputSchema: op.input,
      }).server(async (input, toolCtx?: unknown) => {
        const access = callAccess(toolCtx) ?? options?.access
        const resolvedActor = access?.session?.agent
          ? `${actor}:${access.session.agent}`
          : actor
        try {
          if (!access) {
            throw new CmsError(
              'Unauthorized: the tool call has no access context.',
              'UNAUTHORIZED',
            )
          }
          const result = await runOp(op.name, input, resolvedActor, access)
          observe({
            name: op.name,
            kind: op.agent?.kind ?? 'read',
            status: 'success',
            result,
          })
          return result
        } catch (error) {
          if (!options?.onResult) throw error
          const result = {
            error: {
              code: error instanceof CmsError ? error.code : 'INTERNAL',
              message:
                error instanceof CmsError
                  ? error.message
                  : 'The tool could not complete this request.',
              ...(error instanceof CmsError && error.details !== undefined
                ? { details: error.details }
                : {}),
            },
          }
          observe({
            name: op.name,
            kind: op.agent?.kind ?? 'read',
            status: 'error',
            result,
          })
          return result
        }
      }),
    )
}
