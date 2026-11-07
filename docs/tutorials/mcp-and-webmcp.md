---
title: Connect MCP & WebMCP Agents
id: mcp-and-webmcp
order: 3
description: "Connect Claude Desktop, Cursor, or an in-browser WebMCP agent to TanStack CMS and govern every proposed write through the review queue."
keywords:
  - tanstack cms
  - tutorial
  - mcp
  - webmcp
  - claude desktop
  - review queue
  - cmsMcp
  - unstable_WebMcpBadge
---

Every TanStack CMS app exposes the same content tools (`list_collections`, `list_documents`, `get_document`, `save_document`, `delete_document`, `unpublish_document`, `search_documents`, `list_revisions`, `restore_revision`, `schedule_document`, `list_translations`) across three agent surfaces:

1. **In-app content agent** at `/agent` (actor `content-agent`; needs a text adapter in `defineCms({ ai })`)
2. **HTTP MCP server** at `/api/mcp` (actor `mcp`)
3. **In-page WebMCP** via `unstable_WebMcpBadge` and the `/api/cms` endpoint (actor `webmcp`)

The tools are defined once in `opSchemas` (`@tanstack/cms-core`) and executed by `runOp()` on the server. Every tool that writes — create, update, delete, unpublish, restore, schedule — is staged in `/review` for a human to approve, whatever the agent's role.

## 1. Start the CMS

Run the [blog example](./blog-cms) (or your own TanStack CMS app):

```bash
pnpm dev
```

The app listens on `http://localhost:3003`.

## 2. Understand MCP access

`/api/mcp` is a Streamable HTTP MCP server built with `createMCPServer()` from `@tanstack/ai-mcp/server` (exported as `cmsMcp` from `@tanstack/cms-api`). A caller is allowed in when it presents one of:

- **A CMS API key** whose role has the `agent.use` permission (`author`, `editor`, and `admin` by default), sent as `Authorization: Bearer tscms_...` or `x-cms-api-key: tscms_...`. Tools run with that key's role and optional collection scope.
- **A signed-in session** whose role has `agent.use`.
- **The shared MCP key** from `defineCms({ mcp: { apiKey } })` or the `CMS_MCP_API_KEY` environment variable. It acts as `mcp.apiKeyRole` (default `author`). It can't be revoked or scoped per client, so prefer per-agent API keys.

In development, the blog example's `createMockAuth()` treats a request with no cookie as the Administrator persona, and an app with no `auth` treats every request as a local admin, so local clients connect without a key. In production neither applies: create an API key.

### Create an API key

1. Open `http://localhost:3003/settings` as an Administrator.
2. Under **API keys**, enter a name, pick a role (for example `author`), and optionally limit the key to some collections.
3. Copy the `tscms_...` key. It is shown once and stored hashed; revoke it from the same page.

## 3. Connect an external MCP client

Point any MCP client that supports Streamable HTTP and custom headers at `/api/mcp`. For example, in Cursor's `mcp.json`:

```json
{
  "mcpServers": {
    "tanstack-cms": {
      "url": "http://localhost:3003/api/mcp",
      "headers": { "Authorization": "Bearer tscms_your_key_here" }
    }
  }
}
```

Or connect from code with `@tanstack/ai-mcp`:

```typescript
import { createMCPClient } from '@tanstack/ai-mcp'

const client = await createMCPClient({
  transport: {
    type: 'http',
    url: 'http://localhost:3003/api/mcp',
    headers: { Authorization: `Bearer ${process.env.CMS_API_KEY}` },
  },
})

const collections = await client.callTool('list_collections', {})
const docs = await client.callTool('list_documents', { collection: 'post' })
```

### Propose a new post over MCP

When an external agent calls `save_document` with `create: true`:

```typescript
await client.callTool('save_document', {
  collection: 'post',
  id: 'postgres-self-hosting',
  create: true,
  doc: {
    title: 'Zero-Burnout Self-Hosting with Postgres',
    author: 'Jane',
    excerpt: 'One container, embedded Postgres, zero maintenance.',
    body: 'Self-hosting a CMS should not require managing three databases and a queue worker.',
    published: true,
  },
  instruction: 'Draft a post on Postgres self-hosting via MCP',
})
```

The tool returns the document as the agent now sees it, its state, and `availableActions` (the actions the caller's role may take next, omitted below). `state.changeSet` is the staged change, with `source: "agent"`:

```json
{
  "id": "postgres-self-hosting",
  "collection": "post",
  "doc": {
    "title": "Zero-Burnout Self-Hosting with Postgres",
    "author": "Jane",
    "excerpt": "One container, embedded Postgres, zero maintenance.",
    "body": "Self-hosting a CMS should not require managing three databases and a queue worker.",
    "published": true
  },
  "state": {
    "label": "Pending Review",
    "published": false,
    "revision": 0,
    "changeSet": { "id": "9f8c2b10-...", "version": 1, "source": "agent", "publishAt": null }
  }
}
```

Nothing is committed until a human approves the pending change.

## 4. Use in-page WebMCP

[WebMCP](https://github.com/webmachinelearning/webmcp) is a draft browser API, so the component is exported as `unstable_WebMcpBadge` from `@tanstack/cms-ui-react` and may change in a minor release. The CMS root route renders it on every page. When the current user's role has `agent.use`, it shows a badge in the bottom-right corner:

```text
WebMCP · 12 tools
```

The badge dynamically imports `@modelcontextprotocol/sdk` and `@mcp-b/transports`, registers every tool in `opSchemas` on a `TabServerTransport`, and forwards tool calls to `/api/cms` with the user's session. Any browser extension or in-page agent that speaks MCP-B (`postMessage` transport) can discover those tools on the active tab, read content, and propose edits. Users without `agent.use` get no badge and no tools.

You can call the `/api/cms` dispatcher directly. It requires `agent.use`, which the local admin has in development:

```bash
# List available tools
curl http://localhost:3003/api/cms

# Read a document
curl -X POST http://localhost:3003/api/cms \
  -H "Content-Type: application/json" \
  -d '{"op":"get_document","input":{"collection":"page","id":"home"}}'
```

For integrations that are not agents, use the versioned HTTP API instead: `GET /api/cms/v1` lists its operations, `GET /api/cms/v1/openapi.json` describes them, and `POST /api/cms/v1/ops/:name` runs one (for example `/api/cms/v1/ops/getDocument` with `{"collection":"page","id":"home"}`). `@tanstack/cms-client` wraps it with types.

## 5. Approve or reject in `/review`

1. Open `http://localhost:3003/review`.
2. Every staged write appears with:
   - The operation (create, update, delete, and so on)
   - The collection label and document ID (`Blog posts / postgres-self-hosting`)
   - Actor attribution (`Content agent`, `MCP (external agent)`, or `WebMCP (browser agent)`)
   - The agent's `instruction` note
   - A field-by-field diff of old and new values
3. A user with the `review.decide` permission (`editor` or `admin` by default) clicks **Approve & publish** to commit and publish the change, **Approve as draft** (offered when the proposal is unpublished) to commit it without publishing, or **Reject** to discard it. Each decision is recorded in the **Audit trail**.

## Next Steps

- [Shared Operation Registry](../mcp/operations-registry) - How `opSchemas`, `runOp`, and `cmsTools` fit together
- [HTTP MCP Server](../mcp/http-mcp-server) - Securing `/api/mcp` before exposing it beyond localhost
- [Review Queue & Governance](../agents/review-queue) - The full lifecycle of staged writes
- [Production Deployment](../deployment/production.md) - Auth, API keys, rate limits, and allowed origins in production
