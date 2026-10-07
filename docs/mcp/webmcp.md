---
title: In-Page WebMCP
id: webmcp
order: 3
description: "Expose TanStack CMS tools to in-browser AI agents with WebMcpBadge, @mcp-b/transports TabServerTransport, and the /api/cms JSON-RPC endpoint."
keywords:
  - tanstack cms
  - webmcp
  - WebMcpBadge
  - "@mcp-b/transports"
  - TabServerTransport
  - "/api/cms"
  - browser agents
---

While `/api/mcp` serves external desktop and server agents over HTTP, `WebMcpBadge` (`packages/core/src/lib/webmcp.tsx`) exposes the exact same `opSchemas` tools to **in-browser AI agents** (such as browser extensions or page assistants) over an in-page MCP server bridged via `postMessage` (`@mcp-b/transports`).

## How `WebMcpBadge` Works

`__root.tsx` mounts `<WebMcpBadge />` inside `<CmsAuthProvider>`:

1. **Admin-only activation**: `WebMcpBadge` reads `const { isAdmin } = useCmsAuth()`. When the visitor is unauthenticated or a non-admin customer (`isAdmin === false`), the effect does not run, no MCP libraries are loaded, and no badge is rendered.
2. **SSR-safe dynamic imports**: When `isAdmin` is `true`, a client-side `useEffect` dynamically imports `@modelcontextprotocol/sdk/server/mcp.js` (`McpServer`) and `@mcp-b/transports` (`TabServerTransport`) so they never enter the SSR execution path.
3. **Tool registration from `opSchemas`**: It iterates `opSchemas`, registers each tool on the `McpServer` instance, and wires the handler to `POST /api/cms`:

```typescript
for (const op of opSchemas) {
  const shape = (op.inputSchema as z.ZodObject).shape ?? {}
  server.registerTool(
    op.name,
    { description: op.description, inputSchema: shape },
    async (args: unknown) => {
      const { ok, body } = await callCms(op.name, args)
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(ok ? body.result : body.error),
          },
        ],
        isError: !ok,
      }
    },
  )
}
```

4. **Visual status pill**: Once connected, `WebMcpBadge` renders a floating status indicator in the bottom-right corner of the viewport:

```text
● WebMCP active · 12 tools
```

## The `/api/cms` JSON-RPC Endpoint

Because browser tool handlers cannot read or write `.data/cms.db` on the server filesystem directly, `WebMcpBadge` calls `/api/cms` (`packages/core/src/routes/api.cms.ts`).

### `GET /api/cms`

Returns the list of registered operations and their descriptions:

```json
{
  "ops": [
    {
      "name": "list_collections",
      "description": "List the content collections (e.g. page, post) and the fields each one has."
    },
    {
      "name": "list_documents",
      "description": "List documents. Optionally filter to one collection..."
    }
  ]
}
```

### `POST /api/cms`

Accepts `{ op: string, input?: unknown }`:

1. Looks up `op` in `opSchemas` (returns `400` if unknown).
2. If `op.name` is one of the 6 mutating operations (`'create_document'`, `'update_document'`, `'delete_document'`, `'unpublish_document'`, `'restore_revision'`, or `'schedule_document'`), enforces `await requireAdmin(request)` (returns `403` if unauthorized).
3. Validates `input` against `op.inputSchema` with `.safeParse()` (returns `400` on validation error).
4. Executes `runOp(op.name, parsed.data, 'webmcp')` and returns `{ result }` (or `{ error }` with status `400` if `runOp` throws a `CmsError`).

Every write executed through `/api/cms` stages into `/review` with `actor: 'webmcp'`.

> [!NOTE]
> `TabServerTransport` in `packages/core/src/lib/webmcp.tsx` uses `allowedOrigins: ['*']` for local development convenience. Pin `allowedOrigins` to your production origin before deploying to a public domain, and rely on `requireAdmin(request)` on `/api/cms` as the authoritative server-side security boundary.

## Next Steps

- [Shared Operation Registry](./operations-registry) - Add custom operations to `opSchemas`
- [Authentication & Authorization](../architecture/authentication) - See how `useCmsAuth()` and `requireAdmin()` guard WebMCP and `/api/cms`
