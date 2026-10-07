---
title: "@tanstack/cms-core/server"
id: api-cms-core-server
order: 2
description: "API reference for the server-only exports of @tanstack/cms-core/server: persistence store, review queue, operations dispatcher, MCP server, TanStack Start server functions, media storage, and auth guards."
keywords:
  - tanstack cms
  - api reference
  - "@tanstack/cms-core/server"
  - runOp
  - cmsMcp
  - cmsTools
  - stageWrite
---

Server-only exports from `@tanstack/cms-core/server`. These utilities access the filesystem (`.cms-data/`), environment variables (`OPENAI_API_KEY`), and server-side request headers, and should only be imported in server routes, server functions, or backend scripts.

---

## Store & Review Queue

### `listCollectionsMeta()`

Returns metadata for every registered collection, including its scalar/block field specs and the current count of published documents.

```ts
import { listCollectionsMeta } from '@tanstack/cms-core/server'

const meta = listCollectionsMeta()
// [{ name: 'posts', label: 'Blog Posts', count: 3, fields: { ... }, ... }]
```

#### Returns

`Array<{ name: string; label: string; slugField: string; titleField: string; fields: Record<string, Field>; count: number }>`

---

### `listDocuments(collectionName?)`

Returns summaries (`DocSummary`) of published documents, sorted by `updatedAt` descending. Pass `collectionName` to filter to a single collection.

```ts
import { listDocuments } from '@tanstack/cms-core/server'

const posts = listDocuments('posts')
```

#### Parameters

- `collectionName?`: `string` — Optional collection key to filter by.

#### Returns

`Array<DocSummary>`

---

### `readDocument(collectionName, id)`

Reads a single published document by collection name and document ID, or returns `null` if not found.

```ts
import { readDocument } from '@tanstack/cms-core/server'

const doc = readDocument('pages', 'home')
```

#### Parameters

- `collectionName`: `string`
- `id`: `string`

#### Returns

`Doc | null`

---

### `commitDocument(collectionName, id, doc)`

Validates `doc` against `schemaFor(collection)` and writes it directly to the published collection store, bypassing the review queue. Appends an `'approved'` entry to the audit log with `actor: 'human:editor'`.

```ts
import { commitDocument } from '@tanstack/cms-core/server'

const saved = commitDocument('posts', 'hello-world', {
  title: 'Hello World',
  status: 'published',
  tags: ['intro'],
  body: 'Welcome!',
})
```

#### Parameters

- `collectionName`: `string`
- `id`: `string`
- `doc`: `Record<string, unknown>`

#### Returns

`Doc` — The validated, saved document with an updated `updatedAt` ISO timestamp.

---

### `stageWrite(args)`

Validates a candidate document against its collection schema and stages a `'create'` or `'update'` entry in the pending review queue without modifying published content.

```ts
import { stageWrite } from '@tanstack/cms-core/server'

const pending = stageWrite({
  collection: 'posts',
  docId: 'launch-post',
  type: 'create',
  doc: {
    title: 'Launch Day',
    status: 'draft',
    tags: ['announcement'],
    body: '# Launch Day\n\nWe are live!',
  },
  actor: 'agent:nightly-writer',
  instruction: 'Draft announcement post for v1.0',
})
```

#### Parameters

- `args`:
  - `collection`: `string` — Target collection key.
  - `docId`: `string` — Slug-safe document ID (`/^[a-z0-9][a-z0-9-_]{1,62}$/`).
  - `type`: `'create' | 'update'` — Whether the document is new or updating an existing ID.
  - `doc`: `Record<string, unknown>` — Candidate document payload.
  - `actor`: `string` — Identifier recorded in the review queue and audit log (e.g. `'agent'`, `'mcp'`, `'webmcp'`).
  - `instruction?`: `string` — Optional natural-language summary of why the change was proposed.

#### Returns

`Pending` — The staged review item including `before` (the current published `Doc | null`) and `after` (the validated candidate `Doc`).

---

### `listPending()`

Returns all pending changes in the review queue, sorted newest first.

```ts
import { listPending } from '@tanstack/cms-core/server'

const queue = listPending()
```

#### Returns

`Array<Pending>`

---

### `approve(pendingId)`

Applies a pending change to the published collection store, removes it from `pending`, and records an `'approved'` entry in the audit log. Throws `CmsError('NOT_FOUND', ...)` if `pendingId` does not exist.

```ts
import { approve } from '@tanstack/cms-core/server'

const approvedItem = approve('p_m8x9a1_3f9k2a')
```

#### Parameters

- `pendingId`: `string` — ID of the pending item (`p_<timestamp>_<random>`).

#### Returns

`Pending`

---

### `reject(pendingId)`

Discards a pending change from `pending` without modifying published documents and records a `'rejected'` entry in the audit log.

```ts
import { reject } from '@tanstack/cms-core/server'

const rejectedItem = reject('p_m8x9a1_3f9k2a')
```

#### Parameters

- `pendingId`: `string`

#### Returns

`Pending`

---

### `listAudit()`

Returns the chronological audit log (up to the 100 most recent `'proposed'`, `'approved'`, and `'rejected'` events).

```ts
import { listAudit } from '@tanstack/cms-core/server'

const events = listAudit()
```

#### Returns

`Array<AuditEntry>`

---

### `getStore()`

Returns the raw in-memory/persisted `Store` object (`{ collections, pending, audit }`).

---

## Operations, Tools & MCP

### `runOp(name, input, actor)`

Validates `input` against the named operation's Zod schema and executes it against the store. Powers the Content Agent, the `/api/cms` endpoint (for WebMCP), and the `/api/mcp` server.

```ts
import { runOp } from '@tanstack/cms-core/server'

const docs = runOp('list_documents', { collection: 'posts' }, 'custom-caller')
```

#### Parameters

- `name`: `string` — One of the 8 operation names (`list_collections`, `list_documents`, `get_document`, `propose_create`, `propose_update`, `list_pending`, `approve_change`, `reject_change`).
- `input`: `unknown` — Operation arguments (validated by Zod).
- `actor`: `string` — Actor tag recorded on mutating operations.

#### Returns

`unknown` — The operation result.

---

### `cmsTools(actor)`

Wraps all `opSchemas` into an array of `@tanstack/ai` `toolDefinition` instances bound to `actor`. Pass directly to `@tanstack/ai`'s `chat({ tools })` or `@tanstack/ai-mcp-server`'s `createMCPServer({ tools })`.

```ts
import { chat } from '@tanstack/ai'
import { openaiText } from '@tanstack/ai-openai'
import { cmsTools } from '@tanstack/cms-core/server'

const stream = chat({
  adapter: openaiText('gpt-5'),
  tools: cmsTools('custom-agent'),
  messages,
})
```

#### Parameters

- `actor`: `string` — Actor tag passed to `runOp()` whenever the model invokes a tool.

#### Returns

`Array<ServerTool>`

---

### `cmsMcp`

Pre-configured `@tanstack/ai-mcp-server` instance (`createMCPServer({ name: 'tanstack-cms', version: '0.1.0', tools: cmsTools('mcp') })`). Supports `handlePost(request)`, `handleGet(request)`, and `handleDelete(request)`.

---

## Authentication Guards

### `resolveSession(request?)`

Calls `getCmsConfig().auth.getSession(request)` (falling back to the active TanStack Start request if `request` is omitted) and normalizes the result into a `CmsSession`. When `auth` is omitted from `defineCms()`, returns an admin session so local development works zero-config.

```ts
import { resolveSession } from '@tanstack/cms-core/server'

const session = await resolveSession(request)
```

---

### `requireAuthenticated(request?)`

Verifies that the resolved session has `canEdit: true` (and a non-null `user`). Throws `CmsError('UNAUTHORIZED', ...)` (`401`) if unauthenticated or `CmsError('FORBIDDEN', ...)` (`403`) if the user lacks edit permissions.

---

### `requireAdmin(request?)`

Verifies that the resolved session has `canApprove: true`. Throws `CmsError('UNAUTHORIZED', ...)` (`401`) if unauthenticated or `CmsError('FORBIDDEN', ...)` (`403`) if the user lacks approval permissions.

---

## Media & AI Image Utilities

### `saveImage(bytes, hintMime?)`

Saves a binary image `Buffer` to `.cms-data/media/<sha256-prefix>.<ext>` (deduplicated by content hash) and returns its public URL (`/api/media/<filename>`). Automatically sniffs PNG, JPEG, WebP, and GIF magic bytes.

```ts
import { saveImage } from '@tanstack/cms-core/server'

const url = saveImage(buffer, 'image/png')
// '/api/media/7fa92bc18e01f2d3.png'
```

---

### `readImage(urlOrId)`

Reads an image file from `.cms-data/media/` by either its `/api/media/<name>` URL or bare filename. Returns `{ bytes: Buffer, mime: string }` or `null` if not found.

---

### `uploadImage` / `aiImage`

TanStack Start server functions for uploading a `data:` URL image (`uploadImage({ data: { dataUrl } })`) or generating/editing an image with `gpt-image-1` (`aiImage({ data: { instruction, src? } })`). Both require `requireAuthenticated()` and return `{ url: string }`.

---

## TanStack Start Server Functions

All server functions below are exported from `@tanstack/cms-core/server` and can be called directly from React components:

| Server Function | Auth Guard | Description |
| :--- | :--- | :--- |
| `getAuthSession()` | Public | Resolves the current `CmsSession` for the root route loader. |
| `listDocs()` | Public | Returns `{ collections, docs, pendingCount, siteTitle }` for `/content` and `/`. |
| `saveDoc({ data: { collection, id, doc } })` | `requireAuthenticated` | Directly saves a document from the human form editor (`/edit/$collection/$id`). |
| `proposeEdit({ data: { collection, id, instruction, current } })` | `requireAuthenticated` | Uses `gpt-5` structured output to rewrite a document and stage it in the review queue. |
| `reviewSnapshot()` | Public | Returns `{ pending, audit }` for the `/review` dashboard. |
| `approveChange({ data: { id } })` | `requireAdmin` | Approves a pending item in the review queue. |
| `rejectChange({ data: { id } })` | `requireAdmin` | Rejects a pending item in the review queue. |
| `agentChat({ data: { messages } })` | `requireAuthenticated` | Runs the multi-step Content Agent with `cmsTools('agent')`. |
| `editPageBlocks({ data: { id, instruction } })` | `requireAuthenticated` | Rewrites an entire page's `blocks` array via `gpt-5` structured output. |
| `editBlockWithAi({ data: { block, instruction, pageTitle? } })` | `requireAuthenticated` | Rewrites a single block's fields in place via `gpt-5` structured output. |
| `editFieldWithAi({ data: { fieldName, fieldLabel, fieldType, currentValue, instruction, contextTitle? } })` | `requireAuthenticated` | Rewrites a single field value in place via `gpt-5` structured output. |
| `savePageBlocks({ data: { id, blocks } })` | `requireAuthenticated` | Directly commits an updated `blocks` array to `pages/<id>`. |

---

## Errors & Types

### `CmsError`

```ts
class CmsError extends Error {
  constructor(
    public code: 'NOT_FOUND' | 'INVALID' | 'CONFLICT' | 'UNAUTHORIZED' | 'FORBIDDEN',
    message: string,
  )
}
```

### `Pending` & `AuditEntry`

```ts
type WriteType = 'create' | 'update'

interface Pending {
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

interface AuditEntry {
  id: string
  pendingId: string
  action: 'proposed' | 'approved' | 'rejected'
  collection: string
  docId: string
  actor: string
  at: string
  note?: string
}
```
