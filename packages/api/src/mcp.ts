/**
 * The CMS as an MCP server. External agents (Claude Desktop, etc.) can connect
 * over Streamable HTTP at /api/mcp and manage content with the same tools the
 * in-app agent uses. Writes stage into the review queue like every other agent.
 *
 * ponytail: no auth — local single-user demo. Add a bearer-token gate
 * (createMCPServer supports `auth`) before exposing beyond localhost.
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
