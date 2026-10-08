/**
 * `/api/mcp` — Streamable HTTP MCP server.
 *
 * Thin TanStack Start route: all logic lives in `@tanstack/cms-api`
 * (`handleMcpApi`), which bare API servers mount directly.
 */
import { createFileRoute } from '@tanstack/react-router'
import { handleMcpApi } from '@tanstack/cms-api'

const handle = ({ request }: { request: Request }) => handleMcpApi(request)

export const Route = createFileRoute('/api/mcp')({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      DELETE: handle,
    },
  },
})
