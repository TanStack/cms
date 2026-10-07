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
  - WebMcpBadge
---

Every TanStack CMS app exposes its 12 content operations (`list_collections`, `list_documents`, `read_document`, `create_document`, `update_document`, `delete_document`, `unpublish_document`, `search_documents`, `list_revisions`, `restore_revision`, `schedule_document`, `list_translations`) across three agent surfaces:

1. **In-app content agent** at `/agent` (`actor: 'content-agent'`)
2. **HTTP MCP server** at `/api/mcp` (`actor: 'mcp'`)
3. **In-page WebMCP** via `WebMcpBadge` + `/api/cms` (`actor: 'webmcp'`)

All three funnel through `runOp(name, input, actor)` on the server, and every mutating write stages into `/review` for human approval.

## 1. Start the CMS

Run the `blog` example (or your own `@tanstack/cms-core` app):

```bash
pnpm dev
```

The app listens on `http://localhost:3003`.

## 2. Connect an external MCP client (`/api/mcp`)

`@tanstack/cms-core` mounts a Streamable HTTP MCP server at `/api/mcp` powered by `@tanstack/ai-mcp/server`.

### Test with `curl` or an MCP Inspector

Send a JSON-RPC `tools/list` or `tools/call` request to `http://localhost:3003/api/mcp`, or connect with `@tanstack/ai-mcp`:

```typescript
import { createMCPClient } from '@tanstack/ai-mcp'

const client = await createMCPClient({
  transport: {
    type: 'http',
    url: 'http://localhost:3003/api/mcp',
  },
})

const collections = await client.callTool('list_collections', {})
const docs = await client.callTool('list_documents', { collection: 'post' })
```

### Propose a new post over MCP

When an external agent calls `create_document`:

```typescript
await client.callTool('create_document', {
  collection: 'post',
  id: 'sqlite-self-hosting',
  doc: {
    title: 'Zero-Burnout Self-Hosting with SQLite',
    author: 'Jane',
    excerpt: 'One container, one file, zero maintenance.',
    body: 'Self-hosting a CMS should not require managing three databases and a queue worker.',
    published: true,
  },
  instruction: 'Draft a post on SQLite self-hosting via MCP',
})
```

The tool returns:

```json
{
  "staged": true,
  "pendingId": "9f8c2b10-...",
  "status": "Staged for human approval in the review queue.",
  "resultingDocument": {
    "title": "Zero-Burnout Self-Hosting with SQLite",
    "author": "Jane",
    "excerpt": "One container, one file, zero maintenance.",
    "body": "Self-hosting a CMS should not require managing three databases and a queue worker.",
    "published": true
  }
}
```

The live `documents` store is untouched until a human approves the pending change.

## 3. Use in-page WebMCP (`WebMcpBadge`)

When signed in as an administrator (`isAdmin: true`), the root route (`__root.tsx`) renders `<WebMcpBadge />` in the bottom-right corner:

```text
● WebMCP active · 12 tools
```

`WebMcpBadge` dynamically imports `@modelcontextprotocol/sdk` and `@mcp-b/transports`, registers every operation in `opSchemas` on a `TabServerTransport`, and forwards tool calls to `/api/cms`.

Any browser extension or in-page agent that speaks MCP-B (`postMessage` transport) can discover those 12 tools on the active tab, read the current page, and propose edits.

You can also call the underlying `/api/cms` JSON-RPC endpoint directly:

```bash
# List available operations
curl http://localhost:3003/api/cms

# Read a document
curl -X POST http://localhost:3003/api/cms \
  -H "Content-Type: application/json" \
  -d '{"op":"read_document","input":{"collection":"page","id":"home"}}'
```

## 4. Approve or reject in `/review`

1. Open `http://localhost:3003/review`.
2. Every staged write appears with:
   - Operation badge (`CREATE` or `UPDATE`)
   - Collection label and document ID (`Blog posts / sqlite-self-hosting`)
   - Actor attribution (`Content agent`, `MCP (external agent)`, or `WebMCP (browser agent)`)
   - The agent's `instruction` note
   - A field-by-field diff showing old values (struck through in red) and new values (in green)
3. Click **Approve & publish** to commit the change to `store.documents` and append an `'approved'` entry to the **Audit trail**, or click **Reject** to discard the draft and record `'rejected'` in the audit log.

## Next Steps

- [Shared Operation Registry](../mcp/operations-registry) - How `opSchemas`, `runOp`, and `cmsTools` fit together
- [HTTP MCP Server](../mcp/http-mcp-server) - Securing `/api/mcp` before exposing beyond localhost
- [Review Queue & Governance](../agents/review-queue) - Full lifecycle of `stageWrite`, `approve`, and `reject`
