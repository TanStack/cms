---
title: HTTP MCP Server
id: http-mcp-server
order: 2
description: "Serve TanStack CMS content operations over Streamable HTTP at /api/mcp using @tanstack/ai-mcp/server so external agents like Claude Desktop and Cursor can read and stage content."
keywords:
  - tanstack cms
  - mcp server
  - "@tanstack/ai-mcp"
  - createMCPServer
  - cmsMcp
  - "/api/mcp"
---

`@tanstack/cms-core` exposes a built-in Model Context Protocol (MCP) server over Streamable HTTP at `/api/mcp`.

External MCP hosts — such as Claude Desktop, Cursor, or custom `@tanstack/ai-mcp` clients — can connect to `/api/mcp`, inspect your collections, read documents, and propose new or updated content using the exact same tools as the in-app content agent.

Every write proposed over `/api/mcp` is tagged with `actor: 'mcp'` and staged in `/review` for human approval.

## How `cmsMcp` Is Built

In `packages/core/src/server/mcp.ts`, `cmsMcp` is created with `createMCPServer` from `@tanstack/ai-mcp/server` and `cmsTools('mcp')`:

```typescript
import { createMCPServer } from '@tanstack/ai-mcp/server'
import { cmsTools } from './cms-tools'

export const cmsMcp = createMCPServer({
  name: 'tanstack-cms',
  version: '0.1.0',
  tools: cmsTools('mcp'),
})
```

The route `packages/core/src/routes/api.mcp.ts` mounts `cmsMcp.fetch` on `GET`, `POST`, and `DELETE`, enforcing optional API-key or admin-session authentication before forwarding the request:

```typescript
import { createFileRoute } from '@tanstack/react-router'
import { getCmsConfig } from '../config'
import { resolveSession } from '../server/auth'
import { cmsMcp } from '../server/mcp'

const handle = async ({ request }: { request: Request }) => {
  const mcpConfig = getCmsConfig().mcp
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
```

- `POST /api/mcp` handles JSON-RPC messages (`initialize`, `tools/list`, `tools/call`).
- `GET /api/mcp` opens the Streamable HTTP server-to-client SSE stream.
- `DELETE /api/mcp` terminates an active session.

## Calling `/api/mcp` from a TanStack AI Client

You can connect to a running TanStack CMS instance over HTTP or pass `cmsMcp` directly in-process to `createMCPClient`:

```typescript
import { createMCPClient } from '@tanstack/ai-mcp'

// Over HTTP from an external process
const remoteClient = await createMCPClient({
  transport: {
    type: 'http',
    url: 'http://localhost:3003/api/mcp',
  },
})

const collections = await remoteClient.callTool('list_collections', {})
```

Or in the same server process with zero network overhead:

```typescript
import { createMCPClient } from '@tanstack/ai-mcp'
import { cmsMcp } from '@tanstack/cms-core/server'

const localClient = await createMCPClient({ server: cmsMcp })
const docs = await localClient.callTool('list_documents', { collection: 'page' })
```

## Securing `/api/mcp` in Production

`/api/mcp` has built-in authentication controlled via `defineCms({ mcp })` or the `CMS_MCP_API_KEY` environment variable (and exposed programmatically via `verifyMcpAccess(request)` in `@tanstack/cms-core/server`):

```typescript
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections,
  blockTypes,
  mcp: {
    // Require a Bearer token (`Authorization: Bearer <key>`) or `x-cms-api-key: <key>`
    // (falls back to process.env.CMS_MCP_API_KEY if omitted):
    apiKey: process.env.CMS_MCP_API_KEY,
    // Or require an authenticated administrator session (via `defineCms({ auth })`)
    // when no API key is provided:
    requireAuth: true,
  },
})
```

When neither `mcp.apiKey`, `mcp.requireAuth`, nor `CMS_MCP_API_KEY` is set, `/api/mcp` defaults to open access so local MCP clients can connect out of the box during development. In production, set `CMS_MCP_API_KEY` (or `mcp: { requireAuth: true }`) so unauthorized requests receive `401 Unauthorized`.

You can also call `verifyMcpAccess(request)` directly in custom server routes or middleware:

```typescript
import { verifyMcpAccess } from '@tanstack/cms-core/server'

const { allowed, reason } = await verifyMcpAccess(request)
if (!allowed) {
  return new Response(JSON.stringify({ error: reason }), { status: 401 })
}
```

## Next Steps

- [In-Page WebMCP](./webmcp) - Expose the same tools to in-browser agents over `postMessage`
- [Review Queue & Governance](../agents/review-queue) - Approve changes staged by MCP clients
