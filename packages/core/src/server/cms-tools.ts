/**
 * The CMS operations wrapped as `@tanstack/ai` tools, so they can be handed to
 * both `chat()` (the in-app content agent) and `createMCPServer()` (the HTTP
 * MCP server). `cmsTools(actor)` bakes the actor into each handler so the
 * review queue can attribute staged writes to the surface that proposed them.
 *
 * `@tanstack/ai` is an optional peer, loaded on first call.
 *
 * Server-only.
 */
import type { CmsOpDefinition, CmsToolResult } from '../ops'
import {
  agentOps,
  listSkillsCatalog,
  proposeSkillInstallOp,
  runOp,
} from './cms-ops'
import type { CoreSkillSummary } from './cms-ops'
import { loadTanstackAi } from './optional'
import { currentSession } from './auth'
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
}

export async function cmsTools(
  actor: string,
  options?: CmsToolsOptions,
) {
  const { toolDefinition } = await loadTanstackAi()
  const buildSession = currentSession()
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
      }).server(async (input) => {
        const execSession = currentSession() ?? buildSession
        const resolvedActor = execSession?.agent
          ? `${actor}:${execSession.agent}`
          : actor
        try {
          const result = await runOp(op.name, input, resolvedActor)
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
