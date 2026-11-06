/**
 * The CMS as an MCP server. External agents (Claude Desktop, etc.) can connect
 * over Streamable HTTP at /api/mcp and manage content with the same tools the
 * in-app agent uses. Writes stage into the review queue like every other agent.
 *
 * Access is enforced by `handleMcpApi`: callers need a CMS API key or a session
 * with `agent.use`, and every tool call runs as the agent's access context
 * (`cmsMcp.fetch(request, access)`).
 *
 * `@tanstack/ai-mcp` and `@tanstack/ai` are optional peers, loaded on the
 * first MCP request.
 *
 * Server-only.
 */
import { getCmsConfig, hasPermission } from '@tanstack/cms-core'
import {
  CMS_ACCESS_KEY,
  cmsTools,
  currentSession,
  isMissingModule,
  missingPeer,
} from '@tanstack/cms-core/server'
import type { CmsSession, ResolvedCmsConfig } from '@tanstack/cms-core'
import type { AccessContext } from '@tanstack/cms-core/server'
import type * as AiMcpServer from '@tanstack/ai-mcp/server'

type McpServer = ReturnType<typeof AiMcpServer.createMCPServer>

// One server per (config, role-signature), built on first use so app ops
// registered with `defineCms({ ops })` are part of its tool list and
// read-only keys only expose read operations in `tools/list`. A server is
// shared by every caller with that signature, so it never holds a caller's
// context: each request hands its own to the tool calls.
const servers = new WeakMap<
  ResolvedCmsConfig,
  Map<string, Promise<McpServer>>
>()

async function createServer(session?: CmsSession): Promise<McpServer> {
  let mod: typeof AiMcpServer
  try {
    mod = await import('@tanstack/ai-mcp/server')
  } catch (e) {
    if (isMissingModule(e, '@tanstack/ai-mcp')) {
      throw missingPeer('@tanstack/ai-mcp', 'The MCP server')
    }
    throw e
  }
  return mod.createMCPServer({
    name: 'tanstack-cms',
    version: '1.0.0',
    tools: await cmsTools('mcp', {
      ...(session && {
        include: (op) =>
          op.access === 'public' || hasPermission(session, op.access),
      }),
    }),
  })
}

function serverFor(
  config: ResolvedCmsConfig,
  session: CmsSession | undefined,
): Promise<McpServer> {
  let byRole = servers.get(config)
  if (!byRole) {
    byRole = new Map()
    servers.set(config, byRole)
  }
  const cacheKey = session
    ? `${session.role ?? 'none'}:${[...session.permissions].sort().join(',')}`
    : '__all__'
  let server = byRole.get(cacheKey)
  if (!server) {
    server = createServer(session)
    server.catch(() => byRole.delete(cacheKey))
    byRole.set(cacheKey, server)
  }
  return server
}

export const cmsMcp = {
  /**
   * Serve one MCP request. Tools are listed for, and every call reads and
   * writes as, `access` (e.g. `accessContext({ session, agent: 'mcp',
   * mode: 'edit' })`). Without it the session bound by `runWithSession` is
   * used; that fallback is deprecated.
   */
  fetch: async (request: Request, access?: AccessContext) => {
    if (!access) {
      return (await serverFor(getCmsConfig(), currentSession())).fetch(request)
    }
    const server = await serverFor(getCmsConfig(), access.session)
    return server.handle(request, { context: { [CMS_ACCESS_KEY]: access } })
  },
}
