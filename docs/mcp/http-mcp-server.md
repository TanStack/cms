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

The route `packages/core/src/routes/api.mcp.ts` mounts `cmsMcp.fetch` on `GET`, `POST`, and `DELETE`:

```typescript
import { createFileRoute } from '@tanstack/react-router'
import { cmsMcp } from '../server/mcp'

const handle = ({ request }: { request: Request }) => cmsMcp.fetch(request)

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

> [!WARNING]
> In the default local demo, `/api/mcp` has no authentication gate so local MCP clients can connect out of the box. Before exposing a deployment beyond `localhost`, add bearer-token authentication or a `requireAdmin(request)` check in your `/api/mcp` route handler or via `createMCPServer({ auth })`.

Example bearer-token gate on `/api/mcp`:

```typescript
import { createMCPServer } from '@tanstack/ai-mcp/server'
import { cmsTools } from '@tanstack/cms-core/server'

export const protectedCmsMcp = createMCPServer({
  name: 'tanstack-cms',
  version: '0.1.0',
  tools: cmsTools('mcp'),
  auth: {
    verifyToken: async (token) => {
      if (token !== process.env.CMS_MCP_TOKEN) return null
      return { token, clientId: 'mcp-admin', scopes: ['cms:write'] }
    },
  },
})
```

## Next Steps

- [In-Page WebMCP](./webmcp) - Expose the same tools to in-browser agents over `postMessage`
- [Review Queue & Governance](../agents/review-queue) - Approve changes staged by MCP clients
