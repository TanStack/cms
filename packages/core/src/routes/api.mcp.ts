import { createFileRoute } from '@tanstack/react-router'
import { getCmsConfig } from '../config'
import { resolveSession } from '../server/auth'
import { cmsMcp } from '../server/mcp'

const handle = async ({ request }: { request: Request }) => {
  const mcpConfig = (
    getCmsConfig() as {
      mcp?: { apiKey?: string; requireAuth?: boolean }
    }
  ).mcp
  const expectedKey = mcpConfig?.apiKey || process.env.CMS_MCP_API_KEY
  const requireAuth = Boolean(expectedKey || mcpConfig?.requireAuth)

  if (requireAuth) {
    const authHeader = request.headers.get('authorization') ?? ''
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : ''
    const apiKeyHeader = request.headers.get('x-cms-api-key')?.trim() ?? ''
    const providedKey = bearerToken || apiKeyHeader

    const keyMatched = Boolean(expectedKey && providedKey === expectedKey)
    if (!keyMatched) {
      const session = await resolveSession(request)
      if (!session.isAdmin) {
        return new Response(
          JSON.stringify({ error: 'Unauthorized MCP request' }),
          {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          },
        )
      }
    }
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
