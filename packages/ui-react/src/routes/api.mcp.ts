/**
 * `/api/mcp` — Streamable HTTP MCP server.
 *
 * Thin TanStack Start route: all logic lives in `@tanstack/cms-api`
 * (`handleMcpApi`), which bare API servers mount directly.
 */
import { createFileRoute } from '@tanstack/react-router'
import { handleMcpApi } from '@tanstack/cms-api'
import { cmsMcp } from '@tanstack/cms-api/mcp'

// Including this route IS the opt-in to the HTTP MCP server: it imports `cmsMcp`
// (which pulls `@tanstack/ai-mcp`); apps that don't want MCP omit the route.
const handle = ({ request }: { request: Request }) =>
  handleMcpApi(request, cmsMcp)

export const Route = createFileRoute('/api/mcp')({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      DELETE: handle,
    },
  },
})
