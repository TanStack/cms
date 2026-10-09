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
import { agentOpSchemas } from '../ops'
import { runOp } from './cms-ops'
import { loadTanstackAi } from './optional'

export async function cmsTools(actor: string) {
  const { toolDefinition } = await loadTanstackAi()
  return agentOpSchemas().map((op) =>
    toolDefinition({
      name: op.name,
      description: op.description,
      inputSchema: op.inputSchema,
    }).server((input) => runOp(op.name, input, actor)),
  )
}
