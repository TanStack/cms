/**
 * The CMS as an MCP server. External agents (Claude Desktop, etc.) can connect
 * over Streamable HTTP at /api/mcp and manage content with the same tools the
 * in-app agent uses. Writes stage into the review queue like every other agent.
 *
 * Access is enforced by `handleMcpApi`: callers need a CMS API key or a session
 * with `agent.use`, and tools run under that session's role and scope.
 *
 * `@tanstack/ai-mcp` and `@tanstack/ai` are optional peers, loaded on the
 * first MCP request.
 *
 * Server-only.
 */
import { getCmsConfig } from '@tanstack/cms-core'
import {
  cmsTools,
  isMissingModule,
  missingPeer,
} from '@tanstack/cms-core/server'
import type { CmsConfig } from '@tanstack/cms-core'
import type * as AiMcpServer from '@tanstack/ai-mcp/server'

type McpServer = ReturnType<typeof AiMcpServer.createMCPServer>

// One server per config, built on first use so app ops registered with
// `defineCms({ ops })` are part of its tool list.
const servers = new WeakMap<CmsConfig, Promise<McpServer>>()

async function createServer(): Promise<McpServer> {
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
    tools: await cmsTools('mcp'),
  })
}

function serverFor(config: CmsConfig): Promise<McpServer> {
  let server = servers.get(config)
  if (!server) {
    server = createServer()
    server.catch(() => servers.delete(config))
    servers.set(config, server)
  }
  return server
}

export const cmsMcp = {
  fetch: async (request: Request) =>
    (await serverFor(getCmsConfig())).fetch(request),
}
