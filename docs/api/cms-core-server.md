---
title: "@tanstack/cms-core/server"
id: api-cms-core-server
order: 2
description: "API reference for the server-only exports of @tanstack/cms-core/server: SQLite persistence store, review queue, operations dispatcher, MCP server, TanStack Start server functions, media storage, and auth guards."
keywords:
  - tanstack cms
  - api reference
  - "@tanstack/cms-core/server"
  - runOp
  - cmsMcp
  - cmsTools
  - stageWrite
---

Server-only exports from `@tanstack/cms-core/server`. These utilities access the SQLite database (`.data/cms.db`), uploaded media directory (`.data/uploads/`), environment variables (`ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `CMS_MCP_API_KEY`), and server-side request headers, and should only be imported in server routes, server functions, or backend scripts.

> **Package split (Oct 2026).** The server runtime is now layered:
> `@tanstack/cms-core/server` keeps the store, review queue, `runOp`, agent
> tools, and auth guards. The UI operations moved to `@tanstack/cms-api`
> (transport-agnostic `ops`, TanStack Start adapter at `@tanstack/cms-api/start`,
> mountable HTTP handler at `@tanstack/cms-api/http`); the MCP server, media
> handlers, and image uploads moved there too. The sections below marked
> *(moved to `@tanstack/cms-api`)* now live in that package with the same
> names.

---

## Store, Queries & Review Queue

### `listCollectionsMeta()`

Returns metadata for every registered collection (`name`, `label`, and `fields`).

```ts
import { listCollectionsMeta } from '@tanstack/cms-core/server'

const meta = listCollectionsMeta()
// [{ name: 'post', label: 'Blog posts', fields: [ ... ] }, ...]
```

#### Returns

`Array<{ name: string; label: string; fields: Array<Field> }>`

---

### `listDocuments(collectionName?, options?)`

Returns summaries (`DocSummary`) of committed documents (plus any pending `'create'` drafts), optionally filtered by `collectionName` and `options.locale`.

```ts
import { listDocuments } from '@tanstack/cms-core/server'

const posts = listDocuments('post', { locale: 'en' })
```

#### Parameters

- `collectionName?`: `string` — Optional collection key to filter by.
- `options?`: `{ locale?: string }` — Optional BCP-47 locale filter (e.g. `'en'`, `'es'`).

#### Returns

`Array<DocSummary>`

---

### `readDocument(collectionName, id)`

Reads a single committed document by collection name and document ID, invoking `collection.hooks?.afterRead` if configured, or returns `null` if not found.

```ts
import { readDocument } from '@tanstack/cms-core/server'

const doc = readDocument('page', 'home')
```

#### Parameters

- `collectionName`: `string`
- `id`: `string`

#### Returns

`Doc | null`

---

### `readDocumentWithPending(collectionName, id)`

Reads a document by collection name and ID, overlaying any staged `'create'` or `'update'` in the `pending` table so agents and previews can inspect uncommitted drafts.

```ts
import { readDocumentWithPending } from '@tanstack/cms-core/server'

const { doc, isPending, pendingId } = readDocumentWithPending('page', 'home')
```

#### Parameters

- `collectionName`: `string`
- `id`: `string`

#### Returns

`{ doc: Doc | null; isPending: boolean; pendingId?: string }`

---

### `readDocumentBySlug(collectionName, slugOrId, options?)`

Reads a document by direct ID or by matching its configured `slugField` (`getSlugField(collection)`, falling back to `'slug'`) with or without a leading slash.

```ts
import { readDocumentBySlug } from '@tanstack/cms-core/server'

const match = readDocumentBySlug('page', '/getting-started', {
  publishedOnly: true,
  populate: true,
})
// { id: 'getting-started', doc: { ... } }
```

#### Parameters

- `collectionName`: `string`
- `slugOrId`: `string`
- `options?`: `{ publishedOnly?: boolean; populate?: boolean }`
  - `publishedOnly?`: `boolean` — When `true`, returns `null` if the matched document is not published.
  - `populate?`: `boolean` — When `true`, resolves `'relation'` fields into target `Doc` objects on `doc._populated`.

#### Returns

`{ id: string; doc: Doc } | null`

---

### `readSingleton(collectionName, options?)`

Reads the single document for a singleton collection (`isSingleton: true`), or the first document in `collectionName`. Checks canonical IDs (`collectionName`, `'singleton'`, `'default'`, `'global'`) first before falling back to the first document in the collection.

```ts
import { readSingleton } from '@tanstack/cms-core/server'

const settings = readSingleton('settings', { populate: true })
// { id: 'settings', doc: { siteTitle: 'Acme', ... } }
```

#### Parameters

- `collectionName`: `string`
- `options?`: `{ publishedOnly?: boolean; populate?: boolean }`

#### Returns

`{ id: string; doc: Doc } | null`

---

### `populateRelations(collectionName, doc, options?)`

Resolves all `'relation'` fields (both single-ID strings and `many: true` ID arrays) on `doc` against their target collections and attaches the resolved documents under `doc._populated[fieldName]`.

```ts
import { populateRelations, readDocument } from '@tanstack/cms-core/server'

const raw = readDocument('post', 'hello-world')
const post = raw ? populateRelations('post', raw, { publishedOnly: true }) : null
// post?._populated?.author -> Doc | null
// post?._populated?.relatedPosts -> Array<Doc>
```

#### Parameters

- `collectionName`: `string`
- `doc`: `Doc`
- `options?`: `{ publishedOnly?: boolean }`

#### Returns

`Doc & { _populated?: Record<string, Doc | Array<Doc> | null> }`

---

### `listPublicDocuments(collectionName?)`

Returns only published documents (`Boolean(doc.published) === true`), grouped by collection and document ID.

```ts
import { listPublicDocuments } from '@tanstack/cms-core/server'

const publicDocs = listPublicDocuments('post')
```

#### Parameters

- `collectionName?`: `string` — Optional collection key to filter by.

#### Returns

`Record<string, Record<string, Doc>>`

---

### `queryDocuments(options?)`

Queries, filters, searches, sorts, paginates, and optionally populates relations across one or all collections.

```ts
import { queryDocuments } from '@tanstack/cms-core/server'

const { items, total } = queryDocuments({
  collection: 'post',
  query: 'tanstack',
  publishedOnly: true,
  where: { author: 'Jane' },
  sort: { field: 'title', dir: 'asc' },
  limit: 10,
  offset: 0,
  populate: true,
})
```

#### Parameters

- `options?`: `QueryDocumentsOptions`
  - `collection?`: `string` — Filter to a single collection.
  - `query?`: `string` — Case-insensitive search query matching ID, title, or serialized JSON fields.
  - `locale?`: `string` — Filter by BCP-47 locale tag.
  - `publishedOnly?`: `boolean` — When `true`, only includes published documents.
  - `where?`: `Record<string, unknown>` — Exact field-value equality filter (or array membership check when the document field is an array).
  - `sort?`: `{ field: string; dir?: 'asc' | 'desc' }` — Sort by `'id'`, `'title'`, or any document field name.
  - `limit?`: `number` — Maximum number of items to return.
  - `offset?`: `number` — Number of items to skip for pagination.
  - `populate?`: `boolean` — When `true`, populates `'relation'` fields on each returned `item.doc._populated`.

#### Returns

`QueryDocumentsResult` (`{ items: Array<{ id: string; collection: string; title: string; doc: Doc; published: boolean }>; total: number }`)

---

### `stageWrite(args)`

Validates a candidate document against `schemaFor(collection)` (enforcing single-document rules on `isSingleton: true` collections) and stages a `'create'`, `'update'`, or `'delete'` entry in the pending review queue without modifying committed content. If a pending write already exists for `(collection, docId)`, `stageWrite` coalesces the update into the existing pending entry rather than creating a conflicting duplicate.

```ts
import { stageWrite } from '@tanstack/cms-core/server'

const pending = stageWrite({
  collection: 'post',
  docId: 'launch-post',
  type: 'create',
  doc: {
    title: 'Launch Day',
    published: true,
    body: '# Launch Day\n\nWe are live!',
  },
  actor: 'content-agent',
  instruction: 'Draft announcement post for v1.0',
})
```

#### Parameters

- `args`:
  - `collection`: `string` — Target collection key.
  - `docId`: `string` — URL-safe document ID.
  - `type`: `'create' | 'update' | 'delete'` — Write operation type.
  - `doc`: `Record<string, unknown>` — Candidate document payload.
  - `actor`: `string` — Identifier recorded in the review queue and audit log (e.g. `'content-agent'`, `'mcp'`, `'webmcp'`).
  - `instruction?`: `string` — Optional natural-language summary of why the change was proposed.

#### Returns

`Pending` — The staged review item including `before` (the current committed `Doc | null`) and `after` (the validated candidate `Doc`).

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

### `approve(pendingId, options?)`

Applies a pending `'create'`, `'update'`, or `'delete'` change to the SQLite `documents` table in a transaction, runs `beforeChange`/`afterChange` or `beforeDelete` collection hooks, records a new revision in `revisions`, removes the item from `pending`, and records an `'approved'` entry in `audit`. When `options?.publish` is `true`, forces `published: true` on the committed document (powering the **Approve & Publish** button in `/review` when an agent stages a draft with `published: false`). Throws `CmsError` if `pendingId` does not exist.

```ts
import { approve } from '@tanstack/cms-core/server'

const approvedItem = approve(pendingId, { publish: true })
```

#### Parameters

- `pendingId`: `string` — UUID of the pending item.
- `options?`: `{ publish?: boolean }` — Optional flag to set `published: true` upon approval.

#### Returns

`Pending`

---

### `reject(pendingId)`

Discards a pending change from `pending` without modifying committed documents and records a `'rejected'` entry in the `audit` table.

```ts
import { reject } from '@tanstack/cms-core/server'

const rejectedItem = reject(pendingId)
```

#### Parameters

- `pendingId`: `string`

#### Returns

`Pending`

---

### `commitDocument(collectionName, id, doc, options?)`

Validates `doc` against `schemaFor(collection)`, runs `collection.hooks?.beforeChange` and `afterChange`, and commits it directly to the `documents` and `revisions` tables, bypassing the review queue.

```ts
import { commitDocument } from '@tanstack/cms-core/server'

const saved = commitDocument(
  'post',
  'hello-world',
  {
    title: 'Hello World',
    published: true,
    body: 'Welcome!',
  },
  { actor: 'human', summary: 'Initial publish' },
)
```

#### Parameters

- `collectionName`: `string`
- `id`: `string`
- `doc`: `Record<string, unknown>`
- `options?`: `{ actor?: string; summary?: string }`

#### Returns

`Doc` — The validated, saved document with incremented `_revision` and updated `_updatedAt` ISO timestamp.

---

### `deleteDocument(collectionName, id, options?)`

Deletes a document by collection and ID. When `options?.stage` is `true`, stages a `'delete'` entry in the review queue and returns the `Pending` record; otherwise deletes the document immediately, runs `collection.hooks?.beforeDelete`, records a tombstone revision (`_deleted: true`), and logs an `'approved'` delete in `audit`.

```ts
import { deleteDocument } from '@tanstack/cms-core/server'

// Direct deletion:
deleteDocument('post', 'old-post', { actor: 'human', stage: false })

// Staged deletion for review:
const pending = deleteDocument('post', 'old-post', {
  actor: 'content-agent',
  stage: true,
  instruction: 'Remove deprecated post',
})
```

#### Parameters

- `collectionName`: `string`
- `id`: `string`
- `options?`: `{ actor?: string; stage?: boolean; instruction?: string }`

#### Returns

`boolean | Pending`

---

### `unpublishDocument(collectionName, id, options?)`

Reverts a document to draft status (`published: false`, clearing any `publishAt` schedule). When `options?.stage` is `true`, stages the update in the review queue; otherwise commits immediately.

```ts
import { unpublishDocument } from '@tanstack/cms-core/server'

const result = unpublishDocument('post', 'hello-world', {
  actor: 'human',
  stage: false,
})
```

#### Parameters

- `collectionName`: `string`
- `id`: `string`
- `options?`: `{ actor?: string; stage?: boolean; instruction?: string }`

#### Returns

`Doc | Pending`

---

### `listAudit()`

Returns the 50 most recent `'approved'` and `'rejected'` entries from the `audit` table, ordered newest first.

```ts
import { listAudit } from '@tanstack/cms-core/server'

const events = listAudit()
```

#### Returns

`Array<AuditEntry>`

---

## Revisions, Scheduling, Localization & Lifecycle

### `listRevisions(collectionName, docId)`

Returns the full revision history for a document from the `revisions` table, ordered newest revision first (`revision DESC`).

```ts
import { listRevisions } from '@tanstack/cms-core/server'

const revisions = listRevisions('page', 'home')
```

#### Returns

`Array<Revision>`

---

### `restoreRevision(collectionName, docId, revisionIdOrNumber, options?)`

Restores a previous revision of a document by revision UUID or revision number (e.g. `1` or `'v1'`). When `options?.stage` is `true`, stages the restore in the review queue; otherwise commits immediately as a new revision.

```ts
import { restoreRevision } from '@tanstack/cms-core/server'

const restored = restoreRevision('page', 'home', 1, {
  actor: 'human',
  stage: false,
})
```

#### Parameters

- `collectionName`: `string`
- `docId`: `string`
- `revisionIdOrNumber`: `string | number`
- `options?`: `{ actor?: string; stage?: boolean }`

#### Returns

`Doc | Pending`

---

### `scheduleDocument(collectionName, docId, publishAt, options?)`

Schedules a document to automatically publish at an ISO 8601 datetime (`publishAt`), or clears an existing schedule when passed `null` or `""`. When `publishAt` is in the future, sets `published: false`. Supports `options?.stage` to stage through the review queue or commit immediately.

```ts
import { scheduleDocument } from '@tanstack/cms-core/server'

scheduleDocument('post', 'launch-post', '2026-12-01T09:00:00Z', {
  actor: 'human',
  stage: false,
})
```

#### Parameters

- `collectionName`: `string`
- `docId`: `string`
- `publishAt`: `string | null`
- `options?`: `{ actor?: string; stage?: boolean }`

#### Returns

`Doc | Pending`

---

### `runScheduledPublishing(nowIso?)`

Checks all documents with a `publishAt` timestamp `<= nowIso` (defaults to `new Date().toISOString()`) that are not yet `published: true`, and automatically publishes them with a new revision and `'scheduler'` audit entry. This check also runs automatically whenever the database is accessed.

#### Parameters

- `nowIso?`: `string` — Optional ISO timestamp override (useful in tests or cron jobs).

#### Returns

`Array<{ collection: string; id: string; publishedAt: string }>`

---

### `listTranslations(collectionName, docId)`

Lists all locale variants linked to a document (including its canonical source document via `translationOf` and any sibling translations via `translations`).

```ts
import { listTranslations } from '@tanstack/cms-core/server'

const variants = listTranslations('page', 'home')
```

#### Returns

`Array<TranslationSummary>`

---

### `getStore()`, `dbFile()` & `closeStore()`

- `getStore()`: `Store` — Returns a snapshot of `{ documents, pending, audit }` from the SQLite database.
- `dbFile()`: `string` — Returns the resolved SQLite database file path (`<dataDir>/cms.db`, defaulting to `.data/cms.db`).
- `closeStore()`: `void` — Closes all cached SQLite `DatabaseSync` connections (useful in test teardown).

---

## Operations, Tools & MCP

### `runOp(name, input, actor)`

Executes one of the 12 CMS operations against the store. Powers the Content Agent, the `/api/cms` endpoint (for WebMCP), and the `/api/mcp` server.

```ts
import { runOp } from '@tanstack/cms-core/server'

const docs = runOp('list_documents', { collection: 'post' }, 'custom-caller')
```

#### Parameters

- `name`: `string` — One of the 12 operation names:
  - `list_collections`
  - `list_documents`
  - `read_document`
  - `create_document`
  - `update_document`
  - `delete_document`
  - `unpublish_document`
  - `search_documents`
  - `list_revisions`
  - `restore_revision`
  - `schedule_document`
  - `list_translations`
- `input`: `any` — Operation arguments (validated by the caller against `opSchemas`).
- `actor`: `string` — Actor tag recorded on mutating operations in the review queue (`pending`).

#### Returns

`unknown` — The operation result.

---

### `cmsTools(actor)`

Wraps all 12 `opSchemas` into an array of `@tanstack/ai` `ServerTool` instances bound to `actor`. Pass directly to `@tanstack/ai`'s `chat({ tools })` or `@tanstack/ai-mcp-server`.

```ts
import { chat } from '@tanstack/ai'
import { anthropicText } from '@tanstack/ai-anthropic'
import { cmsTools } from '@tanstack/cms-core/server'

const reply = await chat({
  adapter: anthropicText('claude-sonnet-4-6'),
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

Pre-configured HTTP MCP handler (`{ fetch(request: Request): Promise<Response> }`) exposing all 12 `opSchemas` over JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call` with actor `'mcp'`).

---

## Authentication Guards

### `resolveSession(request?)`

Calls `getCmsConfig().auth.getUser({ request })` (falling back to the active TanStack Start request if `request` is omitted) and normalizes the result into a `CmsSession` (`{ isAuthenticated, isAdmin, user }`). When `auth` is omitted from `defineCms()`, returns `DEFAULT_UNCONFIGURED_SESSION` (admin session) so local development works zero-config.

```ts
import { resolveSession } from '@tanstack/cms-core/server'

const session = await resolveSession(request)
```

---

### `requireAuthenticated(request?)`

Verifies that the resolved session has `isAuthenticated: true`. Throws `Error('Unauthorized: authentication required.')` if unauthenticated.

---

### `requireEditor(request?)`

Verifies that the resolved session has `isAdmin: true` or `user.role` equal to `'editor'` or `'author'`. Throws `Error('Forbidden: editor or administrator access required.')` otherwise.

---

### `requireAdmin(request?)`

Verifies that the resolved session has `isAdmin: true`. Throws `Error('Forbidden: administrator access required.')` if the user is not an administrator.

---

### `verifyMcpAccess(request)`

Checks whether an incoming HTTP MCP request is authorized based on `defineCms({ mcp })` or the `CMS_MCP_API_KEY` environment variable:

- If `mcp.apiKey` or `CMS_MCP_API_KEY` is configured, checks `Authorization: Bearer <key>` or `x-cms-api-key: <key>` (or falls back to an authenticated admin session when `mcp.requireAuth` is also `true`).
- If `mcp.requireAuth` is `true`, verifies that `resolveSession(request)` has `isAdmin: true`.
- When neither is configured, returns `{ allowed: true }`.

```ts
import { verifyMcpAccess } from '@tanstack/cms-core/server'

const { allowed, reason } = await verifyMcpAccess(request)
```

---

## Media & AI Image Utilities

### `saveImage(bytes, hintMime?)`

Sniffs PNG, JPEG, WebP, GIF, AVIF, or SVG magic bytes from `bytes`, saves the image to `<dataDir>/uploads/<uuid>.<ext>`, and returns its extensionless public URL (`/api/media/<uuid>`).

```ts
import { saveImage } from '@tanstack/cms-core/server'

const url = saveImage(buffer)
// '/api/media/3f9d2a1b-...'
```

---

### `readImage(urlOrId)`

Reads an image file from `<dataDir>/uploads/` by either its `/api/media/<id>` URL or bare UUID. Returns `{ bytes: Buffer, mime: string }` or `null` if not found.

---

### `listMedia()` & `deleteMedia(urlOrId)`

- `listMedia()`: `Array<MediaItem>` — Lists all uploaded media files in `<dataDir>/uploads/`, sorted newest first (`{ id, url, filename, ext, mime, sizeBytes, createdAt }`).
- `deleteMedia(urlOrId)`: `boolean` — Safely deletes a media file by `/api/media/<id>` URL or bare UUID.

---

### `uploadImage`, `aiImage`, `listUploadedMedia` & `deleteUploadedMedia`

TanStack Start server functions for media management and AI image generation:

- `uploadImage({ data: { dataUrl } })` (`requireAdmin`) — Decodes a base64 `data:image/...` URL, stores it via `saveImage`, and returns `{ url }`.
- `aiImage({ data: { instruction, src? } })` (`requireAdmin`) — Generates a new image from a text prompt or edits an existing image (`src`) in place using `getCmsConfig().ai?.imageAdapter?.()` or Google Gemini (`geminiImage('gemini-3.1-flash-image')` with `GEMINI_API_KEY` / `GOOGLE_API_KEY`), returning `{ url }`.
- `listUploadedMedia()` (Public) — Server function wrapper around `listMedia()`.
- `deleteUploadedMedia({ data: { urlOrId } })` (`requireAdmin`) — Server function wrapper around `deleteMedia(urlOrId)`, returning `{ ok: boolean }`.

---

## TanStack Start Server Functions

All server functions below are exported from `@tanstack/cms-core/server` and can be called directly from React components:

| Server Function | Auth Guard | Description |
| :--- | :--- | :--- |
| `getAuthSession()` | Public | Resolves the current `CmsSession` for the root route loader. |
| `listDocs()` | Public | Returns `store.getStore().documents` across all collections. |
| `listPublicDocs()` | Public | Returns all documents when `session.isAdmin` is true, or only `published: true` documents for non-admin visitors. |
| `getDoc({ data: { collection, id } })` | Public | Resolves a single document by ID or configured `slugField`, enforcing `publishedOnly: true` for non-admin visitors. |
| `getDocEditorMeta({ data: { collection, id } })` | Public | Returns `{ revisions, translations }` for the document editor (`/edit/$collection/$id`). |
| `restoreDocRevision({ data: { collection, id, revisionId } })` | `requireAdmin` | Restores a specific revision immediately (`stage: false`) and returns `{ ok: true, doc }`. |
| `saveDoc({ data: { collection, id, doc } })` | `requireAdmin` | Directly commits a document from the human form editor (`/edit/$collection/$id`). |
| `createDoc({ data: { collection, id, doc? } })` | `requireAdmin` | Creates a new document initialized with `emptyDoc(collection)` merged with `doc`. |
| `deleteDoc({ data: { collection, id } })` | `requireAdmin` | Directly deletes a document (`stage: false`). |
| `proposeEdit({ data: { collection, id, instruction, current } })` | `requireAdmin` | Uses `@tanstack/ai` structured output (`scalarSchemaFor`) to propose updated scalar fields for a document. |
| `reviewSnapshot()` | Public | Returns `{ pending, audit }` for the `/review` dashboard. |
| `approveChange({ data: { id, publish? } })` | `requireAdmin` | Approves a pending item in the review queue (optionally forcing `published: true`). |
| `rejectChange({ data: { id } })` | `requireAdmin` | Rejects a pending item in the review queue. |
| `agentChat({ data: { messages } })` | `requireAdmin` | Runs the multi-step Content Agent with `cmsTools('content-agent')`. |
| `editPageBlocks({ data: { id, collection?, blocksField?, instruction } })` | `requireAdmin` | Rewrites a document's blocks array (`collection` defaults to `'page'`, `blocksField` defaults to the collection's blocks field) using `aiBlocksSchema()`. |
| `editBlockWithAi({ data: { block, instruction, pageTitle? } })` | `requireAdmin` | Rewrites a single selected block's fields in place via structured output. |
| `editFieldWithAi({ data: { fieldName, fieldLabel, fieldType, currentValue, instruction, contextTitle? } })` | `requireAdmin` | Rewrites a single `'text' | 'textarea' | 'markdown'` field value in place via structured output. |
| `savePageBlocks({ data: { id, collection?, blocksField?, blocks } })` | `requireAdmin` | Directly commits an updated blocks array to `collection` (defaults to `'page'`) under `blocksField`. |

---

## Errors & Types

### `CmsError`

```ts
class CmsError extends Error {}
```

### `Pending`, `AuditEntry`, `Revision` & `TranslationSummary`

```ts
type WriteType = 'create' | 'update' | 'delete'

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
  collection: string
  docId: string
  type: WriteType
  actor: string
  decision: 'approved' | 'rejected'
  at: string
}

interface Revision {
  id: string
  collection: string
  docId: string
  revision: number
  doc: Doc
  actor: string
  summary?: string
  createdAt: string
}

interface TranslationSummary {
  locale: string
  id: string
  title: string
  published: boolean
  isCanonical: boolean
}
```
