---
title: Storage & Persistence
id: storage
order: 3
description: "How @tanstack/cms-core persists documents, pending review items, audit logs, revisions, and media files under .data/ using Node's built-in node:sqlite."
keywords:
  - tanstack cms
  - storage
  - persistence
  - dataDir
  - cms.db
  - cms.json
  - uploads
  - sqlite
  - revisions
---

By default, `@tanstack/cms-core` stores all content, revision history, review queue items, audit logs, and uploaded media on the local filesystem under `<dataDir>` (which defaults to `./.data` in the current working directory of the running app).

## Directory Layout

```text
<app-root>/
  .data/
    cms.db              # SQLite database (WAL mode): documents, pending, audit, revisions
    uploads/
      <uuid>.png        # Uploaded and AI-generated images served at /api/media/<uuid>
      <uuid>.jpg
```

You can override the directory location in `defineCms()`:

```typescript
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections,
  blockTypes,
  dataDir: '/var/lib/my-cms/data',
})
```

## The SQLite Store (`.data/cms.db`)

`packages/core/src/server/store.ts` uses Node's built-in `node:sqlite` (`DatabaseSync`) with WAL (`PRAGMA journal_mode = WAL`) enabled, requiring zero native C++ addon dependencies:

- **`documents` table**: Keyed by `(collection, id)`, holding the JSON document alongside `updated_at` and system metadata (`_revision`, `_updatedAt`, `publishAt`, `locale`, `translationOf`, `translations`).
- **`pending` table**: Keyed by `id` (UUID). Holds agent-proposed creates, updates, deletes, revision restores, and schedule changes awaiting human review at `/review`. Sequential writes targeting the same `(collection, docId)` automatically coalesce into a single `pending` record while preserving the original `before` snapshot.
- **`audit` table**: Immutable, newest-first log of approved and rejected changes (`listAudit()` returns the most recent 50 entries).
- **`revisions` table**: Stores a full historical snapshot (`Revision`) for every committed document change (`commitDocument`, `approve`, `deleteDocument`, and scheduled auto-publishing), indexed by `(collection, doc_id, revision DESC)`.

### First-Run Seeding & Automatic Legacy JSON Import

1. **Legacy `.data/cms.json` auto-import**: When `<dataDir>/cms.db` is initialized for the first time, the store checks if `<dataDir>/cms.json` exists. If present, its `documents`, `pending`, and `audit` records are imported into SQLite in a single transaction.
2. **Seed fallback**: If no legacy `.data/cms.json` exists, `documents` and initial `v1` revisions are populated from `getCmsConfig().seed?.documents ?? {}` in a transaction.
3. **Scheduled auto-publishing (`json_extract`)**: Whenever the store is accessed (or when `runScheduledPublishing()` is called), a targeted SQLite query (`WHERE json_extract(doc, '$.publishAt') <= ? AND COALESCE(json_extract(doc, '$.published'), 0) = 0`) finds any draft document whose `publishAt` ISO timestamp has passed and automatically publishes it, incrementing its `_revision` and recording an audit entry (`actor: 'scheduler'`).

### Collection Lifecycle Hooks

Each `Collection` in `defineCms({ collections })` can declare optional `hooks` (`CollectionHooks`) invoked by `store.ts`:

- **`beforeChange({ doc, id, operation, actor })`** — Runs before `commitDocument()` or `approve()` writes a `'create'` or `'update'` to SQLite. May return a modified `Doc` to persist.
- **`afterChange({ doc, id, operation, actor })`** — Runs after a `'create'` or `'update'` transaction commits.
- **`afterRead({ doc, id })`** — Runs in `readDocument()` and `readDocumentWithPending()` before returning a document. May return a transformed `Doc`.
- **`beforeDelete({ id, actor })`** — Runs inside the transaction before `deleteDocument()` or `approve()` (for a `'delete'` proposal) removes a document row.

> [!TIP]
> To reset an example app back to its initial `seed` state during development, delete `<app>/.data/cms.db` (and `.data/cms.json` if present) and refresh the page.

## Storage API Reference

The functions exported by `packages/core/src/server/store.ts` form the complete server storage contract:

| Function | Signature | Role |
|---|---|---|
| `listCollectionsMeta()` | `() => Array<{ name, label, fields }>` | Reads collection metadata from `getCmsConfig()` |
| `listDocuments(collectionName?, options?)` | `(collectionName?: string, options?: { locale?: string }) => Array<DocSummary>` | Lists committed docs + pending creates (with optional locale filter) |
| `readDocument(collectionName, id)` | `(collectionName: string, id: string) => Doc \| null` | Reads one committed document (running `hooks.afterRead` if configured) |
| `readDocumentWithPending(collectionName, id)` | `(collectionName: string, id: string) => { doc: Doc \| null; isPending: boolean; pendingId?: string }` | Reads a document, overlaying any staged `'create'` or `'update'` in `pending` so agents and previews can inspect uncommitted drafts |
| `readDocumentBySlug(collectionName, slugOrId, options?)` | `(collectionName: string, slugOrId: string, options?: { publishedOnly?: boolean }) => { id: string; doc: Doc } \| null` | Resolves a document by direct ID or by matching its `slug` field (with or without leading `/`), optionally filtering to published documents |
| `listPublicDocuments(collectionName?)` | `(collectionName?: string) => Record<string, Record<string, Doc>>` | Returns only published documents (`Boolean(doc.published) === true`), grouped by collection and ID |
| `queryDocuments(options?)` | `(options?: QueryDocumentsOptions) => QueryDocumentsResult` | Queries, filters, searches (`query`), filters by `publishedOnly`, `locale`, and field-level `where`, sorts (`sort: { field, dir }`), and paginates (`limit`, `offset`) documents across one or all collections |
| `getStore()` | `() => Store` | Returns `{ documents, pending, audit }` snapshot |
| `stageWrite(args)` | `(args: { collection, docId, type: 'create' \| 'update' \| 'delete', doc, actor, instruction? }) => Pending` | Validates with `schemaFor(collection)` (for creates/updates) and inserts or coalesces into `pending` |
| `listPending()` | `() => Array<Pending>` | Lists pending changes sorted newest-first |
| `approve(pendingId)` | `(pendingId: string) => Pending` | Commits `pending.after` to `documents` (or deletes the row when `type === 'delete'`), creates a new `Revision`, and logs `'approved'` in `audit` |
| `reject(pendingId)` | `(pendingId: string) => Pending` | Deletes `pending` and records `'rejected'` in `audit` |
| `commitDocument(collectionName, id, doc, options?)` | `(collectionName: string, id: string, doc: Record<string, unknown>, options?) => Doc` | Direct human save to `documents` + records a new `Revision` |
| `deleteDocument(collectionName, id, options?)` | `(collectionName: string, id: string, options?: { actor?: string; stage?: boolean; instruction?: string }) => boolean \| Pending` | Stages a `'delete'` in the review queue when `options.stage` is `true`, or deletes immediately with a `_deleted: true` revision and audit entry |
| `unpublishDocument(collectionName, id, options?)` | `(collectionName: string, id: string, options?: { actor?: string; stage?: boolean; instruction?: string }) => Doc \| Pending` | Sets `published: false` and clears `publishAt` (staged in `pending` when `options.stage` is `true`, or committed immediately) |
| `listAudit()` | `() => Array<AuditEntry>` | Returns the 50 most recent audit entries |
| `listRevisions(collectionName, docId)` | `(collectionName: string, docId: string) => Array<Revision>` | Lists historical revisions for a document, newest first |
| `restoreRevision(collectionName, docId, rev, options?)` | `(collectionName: string, docId: string, rev: string \| number, options?) => Doc \| Pending` | Restores a prior revision (directly or staged in the review queue) |
| `scheduleDocument(collectionName, docId, publishAt, options?)` | `(collectionName: string, docId: string, publishAt: string \| null, options?) => Doc \| Pending` | Sets or clears a scheduled `publishAt` timestamp |
| `runScheduledPublishing(nowIso?)` | `(nowIso?: string) => Array<{ collection, id, publishedAt }>` | Publishes any scheduled drafts whose `publishAt <= nowIso` |
| `listTranslations(collectionName, docId)` | `(collectionName: string, docId: string) => Array<TranslationSummary>` | Lists canonical document and all linked locale variants |
| `closeStore()` | `() => void` | Closes all cached SQLite connections |

### Media Storage (`packages/core/src/server/media.ts`)

`packages/core/src/server/media.ts` manages binary uploads under `<dataDir>/uploads` and exports four functions:

- **`saveImage(bytes, hintMime?)`** — Sniffs magic bytes (`png`, `jpg`, `webp`, `gif`), writes `<uuid>.<ext>` to `<dataDir>/uploads`, and returns `/api/media/<uuid>`.
- **`readImage(urlOrId)`** — Reads `{ bytes, mime }` for a stored media URL or bare UUID (rejecting non-UUIDs to prevent path traversal).
- **`listMedia()`** — Lists all uploaded media items (`MediaItem[]` with `id`, `url`, `filename`, `ext`, `mime`, `sizeBytes`, `createdAt`), sorted newest-first.
- **`deleteMedia(urlOrId)`** — Safely deletes an uploaded media file by `/api/media/<id>` URL or bare UUID and returns a boolean.

Keeping media operations isolated in these four helpers makes it straightforward to swap local `.data/uploads` disk storage for S3 or Cloudflare R2 while keeping `/api/media/<id>` URLs unchanged.

## Next Steps

- [Migration Overview](../migration/overview) - See how migrated content is written as a reproducible `seed-data.ts`
- [@tanstack/cms-core/server API](../api/cms-core-server) - Full server API reference
