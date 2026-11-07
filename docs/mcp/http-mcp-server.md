---
title: HTTP MCP Server
id: http-mcp-server
order: 2
description: "Connect external agents such as Claude Desktop and Cursor to TanStack CMS over Streamable HTTP at /api/mcp, authenticated with a CMS API key or session, with every write staged for human review."
keywords:
  - tanstack cms
  - mcp server
  - "@tanstack/ai-mcp"
  - cmsMcp
  - "/api/mcp"
  - api keys
---

TanStack CMS includes a Model Context Protocol (MCP) server over Streamable HTTP at `/api/mcp`. External MCP hosts, such as Claude Desktop, Cursor, or a `@tanstack/ai-mcp` client, can connect to it, inspect your collections, read and search documents, and propose changes with the same tools as the in-app content agent.

Every write an MCP client makes is **staged** in the [review queue](../agents/review-queue) with `actor: 'mcp'`. Nothing is published until a person with `review.decide` approves it.

## How It Is Built

`cmsMcp` (exported from `@tanstack/cms-api`) is created with `createMCPServer` from `@tanstack/ai-mcp/server` and the CMS agent tools:

```ts
import { createMCPServer } from '@tanstack/ai-mcp/server'
import { cmsTools } from '@tanstack/cms-core/server'

export const cmsMcp = createMCPServer({
  name: 'tanstack-cms',
  version: '1.0.0',
  tools: await cmsTools('mcp'),
})
```

`handleMcpApi(request)` from `@tanstack/cms-api/http` authorizes the request, applies the `mcp` rate limit, builds the caller's access context, and forwards to `cmsMcp.fetch(request, access)`. In a TanStack Start app, the CMS route `/api/mcp` calls it for you; in any other server, `createCmsApiHandler()` serves `/api/mcp` along with the rest of the API.

- `POST /api/mcp` handles JSON-RPC messages (`initialize`, `tools/list`, `tools/call`).
- `GET /api/mcp` opens the server-to-client stream.
- `DELETE /api/mcp` ends a session.

The tools are the agent tools listed in the [Operations Registry](./operations-registry#the-agent-tool-registry-opschemas): the read tools (`list_collections`, `list_documents`, `get_document`, `read_document` (deprecated), `search_documents`, `list_revisions`, `list_translations`) and the write tools that stage changes (`save_document`, `delete_document`, `unpublish_document`, `restore_revision`, `schedule_document`).

## Who Can Connect

`/api/mcp` requires authentication by default, in production and in development. A request is allowed when any of these is true:

1. **A CMS API key whose role has `agent.use`** (`Authorization: Bearer tscms_…` or `x-cms-api-key`). This is the recommended option. Tools run with the key's role and collection scope, so a key scoped to `post` only sees and stages posts, and field `access` rules apply.
2. **A signed-in session with `agent.use`**, resolved by your `defineCms({ auth })` adapter (for example a same-origin browser client). Without an `auth` adapter in development, the local dev admin qualifies.
3. **The shared key** `defineCms({ mcp: { apiKey } })` or the `CMS_MCP_API_KEY` environment variable, or **role-scoped static keys** in `defineCms({ mcp: { keys } })`. A request presenting `apiKey` acts as `mcp.apiKeyRole` (default `author`: read, and stage writes for review); each `mcp.keys` entry specifies its own `{ key, role, label }` (for example a read-only key mapped to a custom role with `['content.read', 'agent.use']`).
4. **`mcp: { requireAuth: false }`**, which opens the endpoint to anyone. Anonymous clients can read and stage writes (as a restricted `author`-like session) but cannot publish. Not recommended outside local experiments.

Writes staged over MCP are attributed to `mcp:<agent>` in the review queue and audit trail, where `<agent>` is bound to the authenticated credential — the `label` of the matched `mcp.keys` entry (e.g. a key labelled `cursor` attributes to `mcp:cursor`). The identity is taken from the credential, never from a self-asserted request header, so attribution is trustworthy by construction. The MCP server's `tools/list` response is filtered to the operations the caller's role is permitted to run, so a read-only key lists no write tools.

Otherwise the request fails with `UNAUTHORIZED` (401) when no credentials were presented, or `FORBIDDEN` (403) when the session lacks `agent.use`, using the standard `{ error: { code, message } }` body.

Prefer per-client API keys over the shared key: they can be scoped to a role and collections, are revocable individually from the admin **Settings** page, and are rate limited separately.

```ts validate=type
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  mcp: {
    // Shared key, read on the server only. It acts as `apiKeyRole`.
    apiKey: process.env.CMS_MCP_API_KEY,
    apiKeyRole: 'author',
  },
})
```

Requests are also subject to the CSRF origin check (clients sending an `Authorization` or `x-cms-api-key` header are exempt) and the `mcp` rate limit (300 requests per minute per client by default; see [Rate Limits](../architecture/authentication#rate-limits)). Failed shared-key attempts count against the `auth` limit.

## Connecting a Client

1. In the admin **Settings** page, create an API key with a role that has `agent.use` (`author`, `editor`, or `admin`, or a custom role), optionally limited to some collections. Copy the key; it is shown once.
2. Point your MCP host at `https://<your-site>/api/mcp` and send the key as a bearer token.

For a host that supports remote Streamable HTTP servers with custom headers, the configuration typically looks like this:

```json
{
  "mcpServers": {
    "tanstack-cms": {
      "url": "https://cms.example.com/api/mcp",
      "headers": {
        "Authorization": "Bearer tscms_your_key_here"
      }
    }
  }
}
```

From TypeScript with `@tanstack/ai-mcp`:

```ts
import { createMCPClient } from '@tanstack/ai-mcp'

const client = await createMCPClient({
  transport: {
    type: 'http',
    url: 'https://cms.example.com/api/mcp',
    headers: { Authorization: `Bearer ${process.env.CMS_API_KEY}` },
  },
})

const result = await client.callTool('search_documents', {
  collection: 'post',
  query: 'release notes',
})
```

## What Agents Can and Cannot Do

- Agents read through the same access rules as people with the same role: collections they cannot read are hidden from `list_collections` and listings, and unreadable fields are redacted.
- Write tools return `{ staged: true, pendingId, status }` (create and update also return `resultingDocument`). An agent can read back and refine its own staged document before anyone approves it; repeated writes to the same document coalesce into one pending change.
- No MCP tool commits, publishes, or deletes directly, regardless of the key's role. A reviewer approves or rejects each change in `/review`.

## Next Steps

- [Operations Registry](./operations-registry) - How the agent tools and HTTP operations are defined
- [In-Page WebMCP](./webmcp) - Expose the same tools to in-browser agents
- [Review Queue & Drafts](../agents/review-queue) - Approve changes staged by MCP clients
- [Production Deployment](../deployment/production) - Secrets and rate limits in production
