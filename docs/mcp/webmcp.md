---
title: In-Page WebMCP
id: webmcp
order: 3
description: "Experimental: expose TanStack CMS agent tools to in-browser AI agents with unstable_WebMcpBadge, an in-page MCP server bridged over postMessage, and the /api/cms dispatcher."
keywords:
  - tanstack cms
  - webmcp
  - unstable_WebMcpBadge
  - "@mcp-b/transports"
  - TabServerTransport
  - "/api/cms"
  - browser agents
---

> [!WARNING]
> WebMCP support is **experimental**. It builds on WebMCP, a draft browser API, and is exported with an `unstable_` prefix. Its behavior and exports may change in a minor release.

While [`/api/mcp`](./http-mcp-server) serves desktop and server-side agents over HTTP, WebMCP exposes the same agent tools to **in-browser AI agents**, such as a browser extension or page assistant, through an MCP server that runs inside the page and talks to the agent over `postMessage` (MCP-B, via `@mcp-b/transports`).

The agent acts as the signed-in user, inside that user's browser tab, and every write it makes is staged in the [review queue](../agents/review-queue) with `actor: 'webmcp'`.

## How It Works

The CMS root route renders the WebMCP badge inside `<CmsAuthProvider>`, so apps using the default root get WebMCP without extra setup. The component is exported from `@tanstack/cms-ui-react` as `unstable_WebMcpBadge`:

1. **Only for users who may use agents.** It checks `useCan('agent.use')`. For visitors without that permission (anonymous users, viewers, users with no CMS role), nothing loads and nothing renders.
2. **Client-only loading.** In a client effect it dynamically imports `McpServer` from `@modelcontextprotocol/sdk` and `TabServerTransport` from `@mcp-b/transports`, so neither enters the server render.
3. **Tool registration.** It registers every entry of `opSchemas` (the twelve [agent tools](./operations-registry#the-agent-tool-registry-opschemas)) on the in-page server. Each tool handler sends `POST /api/cms` with `{ op, input }` and returns the result, or the error object with `isError: true`.
4. **Status badge.** Once connected it shows a small "WebMCP · 12 tools" pill in the bottom-right corner.

If you replace the root route (`createRoutes(definition, { rootFile })`), render the badge yourself inside your `CmsAuthProvider`:

```tsx validate=type
import type { ReactNode } from 'react'
import {
  CmsAuthProvider,
  unstable_WebMcpBadge as McpBadge,
} from '@tanstack/cms-ui-react'
import type { CmsSession } from '@tanstack/cms-ui-react'

// Rendered by your root route with the session from getAuthSession().
export function CmsProviders({
  session,
  children,
}: {
  session: CmsSession
  children: ReactNode
}) {
  return (
    <CmsAuthProvider initialSession={session}>
      {children}
      <McpBadge />
    </CmsAuthProvider>
  )
}
```

## The `/api/cms` Dispatcher

Browser tool handlers cannot reach the store directly, so they call `/api/cms` (`handleCmsApi` in `@tanstack/cms-api/http`).

### `GET /api/cms`

Lists the available tools:

```json
{
  "ops": [
    {
      "name": "list_collections",
      "description": "List the content collections (e.g. page, post) and the fields each one has."
    }
  ]
}
```

### `POST /api/cms`

Accepts `{ op: string, input?: unknown }` and:

1. Looks `op` up in `opSchemas`; an unknown name fails with `BAD_REQUEST`.
2. Validates `input` against the tool's schema; invalid input fails with `BAD_REQUEST` and the validation issues in `details`.
3. Checks the request origin (CSRF), since the call rides on the user's cookies.
4. Resolves the session and requires **`agent.use`** for every tool, read or write (`UNAUTHORIZED` or `FORBIDDEN` otherwise).
5. Applies the `mcp` rate limit.
6. Runs `runOp(op, input, 'webmcp', access)` with the caller's agent context, so collection rules and field redaction apply exactly as they do for that user elsewhere.

Success returns `{ result }`; failures return `{ error: { code, message, details? } }` with the matching HTTP status. Write tools return `{ staged: true, pendingId, status }`.

## Security Notes

- The server is the security boundary. `/api/cms` enforces the session, `agent.use`, the origin check, and rate limits on every call, and write tools can only stage changes for review.
- The in-page transport only accepts messages from the page's own origin, but any agent or browser extension running in the tab can call the tools with the signed-in user's permissions. Grant `agent.use` only to roles that should have it (see [custom roles](../architecture/authentication#custom-roles)).

## Next Steps

- [Operations Registry](./operations-registry) - The agent tools WebMCP registers
- [HTTP MCP Server](./http-mcp-server) - Serve the same tools to external agents
- [Authentication & Access Control](../architecture/authentication) - How `useCan()` and `agent.use` gate WebMCP
