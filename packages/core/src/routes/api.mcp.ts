import { createFileRoute } from '@tanstack/react-router'
import { verifyMcpAccess } from '../server/auth'
import { cmsMcp } from '../server/mcp'

const handle = async ({ request }: { request: Request }) => {
  const access = await verifyMcpAccess(request)
  if (!access.allowed) {
    return new Response(
      JSON.stringify({ error: access.reason ?? 'Unauthorized MCP request' }),
      {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      },
    )
  }

  return cmsMcp.fetch(request)
}

export const Route = createFileRoute('/api/mcp')({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      DELETE: handle,
    },
  },
})
