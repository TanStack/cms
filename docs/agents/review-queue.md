---
title: Review Queue & Governance
id: review-queue
order: 3
description: "Govern every AI agent write in @tanstack/cms-core through a single review queue (/review) with Zod validation, before/after diffs, actor attribution, and an audit trail."
keywords:
  - tanstack cms
  - review queue
  - governance
  - stageWrite
  - approve
  - reject
  - listPending
  - listAudit
  - audit trail
---

In TanStack CMS, **no autonomous or tool-calling agent can publish directly to production**.

Whether a write is proposed by:

- the in-app **Content agent** (`/agent`, `actor: 'content-agent'`),
- an external **HTTP MCP client** (`/api/mcp`, `actor: 'mcp'`), or
- an in-browser **WebMCP agent** (`WebMcpBadge` → `/api/cms`, `actor: 'webmcp'`),

the tool handler calls `runOp()`, which funnels `create_document` and `update_document` through `stageWrite()` in `packages/core/src/server/store.ts`.

## The Write Lifecycle

```text
Agent Tool Call (create_document / update_document)
  │
  ▼
runOp(name, input, actor)
  │
  ▼
stageWrite({ collection, docId, type, doc, actor, instruction })
  ├─ Validates `doc` against `schemaFor(collection)` (Zod)
  ├─ Captures `before` snapshot from `store.documents[collection][docId]`
  └─ Writes a `Pending` record to `store.pending[pendingId]`
  │
  ▼
Human Administrator opens `/review`
  ├─ Clicks "Approve & publish" → `approve(pendingId)`
  │    ├─ Writes `pending.after` to `store.documents[collection][docId]`
  │    ├─ Deletes `store.pending[pendingId]`
  │    └─ Prepends `{ decision: 'approved', ... }` to `store.audit`
  │
  └─ Clicks "Reject" → `reject(pendingId)`
       ├─ Deletes `store.pending[pendingId]`
       └─ Prepends `{ decision: 'rejected', ... }` to `store.audit`
```

## Staging Writes (`stageWrite`)

`stageWrite()` merges the proposed document over `emptyDoc(collection)` and validates it against `schemaFor(collection)` before anything enters `store.pending`:

```typescript
import { stageWrite } from '@tanstack/cms-core/server'

const pending = stageWrite({
  collection: 'post',
  docId: 'launch-notes',
  type: 'create',
  doc: {
    title: 'Launch Notes',
    author: 'Jane',
    excerpt: 'What shipped in 0.1.',
    body: 'Full release notes in Markdown.',
    published: true,
  },
  actor: 'mcp',
  instruction: 'Create launch notes post',
})
```

If validation fails, `stageWrite` throws a `CmsError` listing the exact field path and Zod issue message, which the calling agent receives as a tool error so it can self-correct and retry.

### How Pending Creates Appear in `listDocuments()`

When `listDocuments()` runs, it returns all committed documents (`pending: false`) **plus** any `create` entries in `store.pending` whose `docId` does not yet exist in `store.documents` (`pending: true`). This lets agents see drafts they already staged in the current session without mistaking them for published documents.

## Data Shapes (`Pending` & `AuditEntry`)

```typescript
export type WriteType = 'create' | 'update'

export interface Pending {
  id: string
  collection: string
  docId: string
  type: WriteType
  before: Doc | null
  after: Doc
  actor: string
  instruction?: string
  createdAt: string
}

export interface AuditEntry {
  id: string
  collection: string
  docId: string
  type: WriteType
  actor: string
  decision: 'approved' | 'rejected'
  at: string
}
```

## Approving, Rejecting, and Auditing

The `/review` route loads `reviewSnapshot()` (`{ pending: listPending(), audit: listAudit() }`) and calls `approveChange` or `rejectChange` (both guarded by `requireAdmin()`):

```typescript
import {
  approve,
  listAudit,
  listPending,
  reject,
} from '@tanstack/cms-core/server'

// Pending changes sorted newest-first
const queue = listPending()

// Approve and commit to store.documents
const committed = approve(queue[0].id)

// Or reject and discard
const discarded = reject(queue[0].id)

// Last 50 audit entries (newest-first)
const history = listAudit()
```

### Actor Labels in `/review`

The `/review` UI maps built-in actor identifiers to human-readable labels and displays custom actor strings verbatim:

| `actor` Value | Displayed Label in `/review` |
|---|---|
| `'content-agent'` | `Content agent` |
| `'mcp'` | `MCP (external agent)` |
| `'webmcp'` | `WebMCP (browser agent)` |

## Direct Human Commits (`commitDocument`)

When a human administrator edits a document directly in `/edit/$collection/$id` or approves a live visual edit on `/p/$id` or `/post/$id`, `saveDoc` and `savePageBlocks` call `commitDocument(collectionName, id, doc)`.

`commitDocument` validates the document with `schemaFor(collection).parse(doc)` and writes directly to `store.documents[collectionName][id]`, bypassing `store.pending`.

## Next Steps

- [Shared Operation Registry](../mcp/operations-registry) - See how `runOp` tags every staged write with its `actor`
- [Authentication & Authorization](../architecture/authentication) - Configure `requireAdmin()` to control who can approve changes
