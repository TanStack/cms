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

the tool handler calls `runOp()`, which funnels `create_document`, `update_document`, `delete_document`, `unpublish_document`, `restore_revision`, and `schedule_document` through `stageWrite()` in `packages/core/src/server/store.ts`.

## The Write Lifecycle

```text
Agent Tool Call (create / update / delete / unpublish / restore / schedule)
  │
  ▼
runOp(name, input, actor)
  │
  ▼
stageWrite({ collection, docId, type, doc, actor, instruction })
  ├─ Validates `doc` against `schemaFor(collection)` (Zod) for create/update
  ├─ Captures `before` snapshot from `documents` (or preserves initial `before` when coalescing)
  └─ Inserts or coalesces a `Pending` record in the `pending` table
  │
  ▼
Human Administrator opens `/review`
  ├─ Clicks "Approve & publish" (or "Approve & delete") → `approve(pendingId)`
  │    ├─ Writes `pending.after` to `documents` (or deletes row when `type === 'delete'`)
  │    ├─ Records a new `Revision` in `revisions` (with `_deleted: true` on delete)
  │    ├─ Deletes the `pending` entry
  │    └─ Inserts `{ decision: 'approved', ... }` into `audit`
  │
  └─ Clicks "Reject" → `reject(pendingId)`
       ├─ Deletes the `pending` entry
       └─ Inserts `{ decision: 'rejected', ... }` into `audit`
```

## Staging Writes (`stageWrite`)

`stageWrite()` merges the proposed document over `emptyDoc(collection)` and validates it against `schemaFor(collection)` before anything enters `pending`:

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

### Staging Deletions (`delete_document`) and Unpublishes (`unpublish_document`)

- **`delete_document`** calls `deleteDocument(collection, id, { actor, stage: true, instruction })`, which delegates to `stageWrite({ collection, docId: id, type: 'delete', ... })`. When approved in `/review`, `approve(pendingId)` runs `collection.hooks?.beforeDelete`, deletes the row from `documents`, writes a tombstone `Revision` (`_deleted: true`), and logs an `'approved'` `'delete'` entry in `audit`.
- **`unpublish_document`** calls `unpublishDocument(collection, id, { actor, stage: true, instruction })`, which stages an `'update'` setting `published: false` and clearing any `publishAt` schedule.

### Pending Write Coalescing & Multi-Step Agent Refinement

When an agent proposes multiple sequential edits to the same `(collection, docId)` before a human reviews the queue:

1. **Coalescing in `stageWrite()`**: Instead of inserting duplicate conflicting rows in `pending`, `stageWrite()` updates the existing `pending` row for `(collection, docId)` in place. It preserves the original `before` snapshot (`existingPending.before_doc ?? before`) and replaces `after` with the latest proposed state, so the human reviewer sees one clean net diff.
2. **Reading staged drafts via `readDocumentWithPending()`**: Both `read_document` and `update_document` in `runOp()` resolve documents using `readDocument(collection, id) ?? readDocumentWithPending(collection, id).doc`. This allows an agent to stage a new document with `create_document`, immediately read it back with `read_document`, and refine it with `update_document` or `unpublish_document`—all before a human approves the initial create.
3. **Surfacing pending creates in `listDocuments()`**: When `listDocuments()` runs, it returns all committed documents (`pending: false`) **plus** any `create` entries in `pending` whose `docId` does not yet exist in `documents` (`pending: true`).

## Data Shapes (`Pending` & `AuditEntry`)

```typescript
export type WriteType = 'create' | 'update' | 'delete'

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

// Approve and commit to documents (or delete if type === 'delete')
const committed = approve(queue[0].id)

// Or reject and discard
const discarded = reject(queue[0].id)

// Last 50 audit entries (newest-first)
const history = listAudit()
```

### How `/review` Renders `'delete'` Proposals

In `/review` (`packages/core/src/routes/review.tsx`), staged `'delete'` entries are visually distinguished from `'create'` and `'update'` proposals:

- The card is highlighted with a red border (`border-red-200`) and a red `DELETE` badge.
- A warning banner states: *"Approving this change will permanently delete `<Collection>/<docId>`. The fields below will be removed:"*
- `<PendingDiff />` lists every non-empty field from `pending.before` with red strikethrough text (`text-red-700 line-through`), and the primary action button reads **Approve & delete** (`bg-red-600`).

### Actor Labels in `/review`

The `/review` UI maps built-in actor identifiers to human-readable labels and displays custom actor strings verbatim:

| `actor` Value | Displayed Label in `/review` |
|---|---|
| `'content-agent'` | `Content agent` |
| `'mcp'` | `MCP (external agent)` |
| `'webmcp'` | `WebMCP (browser agent)` |

## Direct Human Commits (`commitDocument`)

When a human administrator creates or edits a document directly in `/content` or `/edit/$collection/$id`, or approves a live visual edit on `/p/$id` or `/post/$id`, `createDoc`, `saveDoc`, and `savePageBlocks` call `commitDocument(collectionName, id, doc)`.

`commitDocument` validates the document with `schemaFor(collection).parse(doc)`, runs `collection.hooks?.beforeChange` / `afterChange`, and writes directly to `documents` and `revisions`, bypassing `pending`. Similarly, clicking **Delete** in `/edit/$collection/$id` calls `deleteDoc`, which invokes `deleteDocument(collection, id, { actor: 'human', stage: false })` to delete immediately.

## Next Steps

- [Shared Operation Registry](../mcp/operations-registry) - See how `runOp` tags every staged write with its `actor`
- [Authentication & Authorization](../architecture/authentication) - Configure `requireAdmin()` to control who can approve changes
