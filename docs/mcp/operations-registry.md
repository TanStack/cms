---
title: Shared Operation Registry
id: operations-registry
order: 1
description: "Define CMS operations once in opSchemas and expose them to the in-app content agent, the HTTP MCP server, and in-page WebMCP via runOp and cmsTools."
keywords:
  - tanstack cms
  - opSchemas
  - runOp
  - cmsTools
  - toolDefinition
  - isomorphic tools
  - mcp
  - webmcp
---

`@tanstack/cms-core` follows a single rule for agent integration: **define the operation once, expose it to every agent surface, and funnel every write through the same review gate.**

Three modules implement this architecture:

1. **`packages/core/src/ops.ts` (`opSchemas`)** — Client-safe array of `OpSchema` objects (`{ name, description, inputSchema }`). Contains no server imports, so both the browser bundle (for WebMCP) and the server runtime read the exact same tool definitions.
2. **`packages/core/src/server/cms-ops.ts` (`runOp`)** — Server-only dispatcher `runOp(name, input, actor)` that executes the operation against `server/store.ts` and tags staged writes with `actor`.
3. **`packages/core/src/server/cms-tools.ts` (`cmsTools`)** — Wraps `opSchemas` in `@tanstack/ai` `toolDefinition().server()` tools bound to a specific `actor` string.

## The Twelve Built-In Operations (`opSchemas`)

| Operation Name | Input Schema | Behavior (`runOp`) |
|---|---|---|
| `list_collections` | `z.object({})` | Returns `listCollectionsMeta()` — every collection's `name`, `label`, and `fields` |
| `list_documents` | `z.object({ collection: z.string().optional(), locale: z.string().optional() })` | Returns `listDocuments(collection, { locale })` — `{ id, collection, title, published, pending, revision, locale, publishAt }[]` |
| `read_document` | `z.object({ collection: z.string(), id: z.string() })` | Returns `readDocument(collection, id)` or falls back to `readDocumentWithPending(collection, id).doc` so agents can read staged creates/updates; throws `CmsError` if not found |
| `create_document` | `z.object({ collection: z.string(), id: z.string(), doc: z.record(z.string(), z.unknown()), instruction: z.string().optional() })` | Calls `stageWrite({ ..., type: 'create', actor })` and returns `{ staged: true, pendingId, status, resultingDocument }` |
| `update_document` | `z.object({ collection: z.string(), id: z.string(), doc: z.record(z.string(), z.unknown()), instruction: z.string().optional() })` | Resolves the existing document via `readDocument(collection, id) ?? readDocumentWithPending(collection, id).doc`, merges `input.doc`, calls `stageWrite({ ..., type: 'update', actor })`, and returns `{ staged: true, pendingId, status, resultingDocument }` |
| `delete_document` | `z.object({ collection: z.string(), id: z.string(), instruction: z.string().optional() })` | Stages a deletion via `deleteDocument(collection, id, { actor, stage: true, instruction })` and returns `{ staged: true, pendingId, status }` |
| `unpublish_document` | `z.object({ collection: z.string(), id: z.string(), instruction: z.string().optional() })` | Stages unpublishing (`published: false`, clearing `publishAt`) via `unpublishDocument(collection, id, { actor, stage: true, instruction })` and returns `{ staged: true, pendingId, status }` |
| `search_documents` | `z.object({ collection: z.string().optional(), query: z.string().optional(), locale: z.string().optional(), publishedOnly: z.boolean().optional(), limit: z.number().optional(), offset: z.number().optional() })` | Calls `queryDocuments(...)` to search and filter documents by text query, collection, locale, and published status with pagination |
| `list_revisions` | `z.object({ collection: z.string(), id: z.string() })` | Returns `listRevisions(collection, id)` — historical revisions ordered newest first |
| `restore_revision` | `z.object({ collection: z.string(), id: z.string(), revision: z.string() })` | Stages restoring a historical revision (`restoreRevision(..., { actor, stage: true })`) |
| `schedule_document` | `z.object({ collection: z.string(), id: z.string(), publishAt: z.string() })` | Stages setting or clearing `publishAt` (`scheduleDocument(..., { actor, stage: true })`) |
| `list_translations` | `z.object({ collection: z.string(), id: z.string() })` | Returns `listTranslations(collection, id)` — canonical document and all linked locale variants |

## Wrapping Operations as TanStack AI Tools (`cmsTools`)

`cmsTools(actor)` maps over `opSchemas` and creates server tools with `toolDefinition()` from `@tanstack/ai`:

```typescript
import { toolDefinition } from '@tanstack/ai'
import { opSchemas } from '@tanstack/cms-core'
import { runOp } from '@tanstack/cms-core/server'

export function cmsTools(actor: string) {
  return opSchemas.map((op) =>
    toolDefinition({
      name: op.name,
      description: op.description,
      inputSchema: op.inputSchema,
    }).server((input) => runOp(op.name, input, actor)),
  )
}
```

Because both `chat()` in `@tanstack/ai` and `createMCPServer()` in `@tanstack/ai-mcp/server` accept `toolDefinition().server()` tools directly:

- `agentChat` passes `tools: cmsTools('content-agent')` to `chat()`.
- `cmsMcp` passes `tools: cmsTools('mcp')` to `createMCPServer()`.
- `WebMcpBadge` iterates `opSchemas` in the browser and forwards tool execution to `POST /api/cms`, which calls `runOp(op.name, parsed.data, 'webmcp')`.

## Adding a New Operation

To add a new operation to every agent surface at once:

1. Append its `{ name, description, inputSchema }` descriptor to `opSchemas` in `packages/core/src/ops.ts`.
2. Add a `case` for `name` in `runOp()` inside `packages/core/src/server/cms-ops.ts`.
3. If the operation mutates data, guard it with `requireAdmin(request)` in `packages/core/src/routes/api.cms.ts` and stage the write via `stageWrite()`.

The new tool immediately appears in `/agent`, `/api/mcp`, and `<WebMcpBadge />`.

## Next Steps

- [HTTP MCP Server](./http-mcp-server) - Expose `cmsTools('mcp')` over Streamable HTTP at `/api/mcp`
- [In-Page WebMCP](./webmcp) - Expose `opSchemas` to browser agents with `WebMcpBadge` and `/api/cms`
