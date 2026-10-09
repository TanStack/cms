/**
 * The CMS as an MCP server. External agents (Claude Desktop, etc.) can connect
 * over Streamable HTTP at /api/mcp and manage content with the same tools the
 * in-app agent uses. Writes stage into the review queue like every other agent.
 *
 * Access is enforced by `handleMcpApi`: callers need a CMS API key or a session
 * with `agent.use`, and tools run under that session's role and scope.
 *
 * Server-only.
 */
import { createMCPServer } from '@tanstack/ai-mcp/server'
import { cmsTools } from '@tanstack/cms-core/server'

export const cmsMcp = createMCPServer({
  name: 'tanstack-cms',
  version: '0.1.0',
  tools: cmsTools('mcp'),
})
