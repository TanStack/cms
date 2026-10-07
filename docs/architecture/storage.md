---
title: Storage & Persistence
id: storage
order: 3
description: "How @tanstack/cms-core persists documents, pending review items, audit logs, and media files under .data/, and how to swap the JSON store for SQLite/libsql."
keywords:
  - tanstack cms
  - storage
  - persistence
  - dataDir
  - cms.json
  - uploads
  - sqlite
  - libsql
---

By default, `@tanstack/cms-core` stores all content and uploaded media on the local filesystem under `<dataDir>` (which defaults to `./.data` in the current working directory of the running app).

## Directory Layout

```text
<app-root>/
  .data/
    cms.json            # Committed documents, pending agent writes, and audit log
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

## The Store File (`.data/cms.json`)

`packages/core/src/server/store.ts` manages a single JSON structure with three top-level keys:

```typescript
interface Store {
  documents: Record<string, Record<string, Doc>>
  pending: Record<string, Pending>
  audit: Array<AuditEntry>
}
```

- **`documents`**: Keyed by collection name, then by document ID (`store.documents.page.home`, `store.documents.post['hello-world']`).
- **`pending`**: Keyed by `pending.id` (UUID). Holds agent-proposed creates and updates awaiting human review at `/review`.
- **`audit`**: Newest-first log of approved and rejected changes (`listAudit()` returns the most recent 50 entries).

### First-Run Seeding & Atomic Writes

1. **First run**: When `load()` is called and `<dataDir>/cms.json` does not exist yet, the store initializes `documents` from `getCmsConfig().seed?.documents ?? {}` and writes `<dataDir>/cms.json` immediately.
2. **Atomic write-through**: Every write (`stageWrite`, `approve`, `reject`, `commitDocument`) serializes the updated store to `<dataDir>/cms.json.tmp` and calls `renameSync(tmp, file)` so a crash or interrupted write never leaves a half-written JSON file.

> [!TIP]
> To reset an example app back to its initial `seed` state during development, delete `<app>/.data/cms.json` and refresh the page.

## Swapping the Store for SQLite / libSQL

The JSON file store in `packages/core/src/server/store.ts` is intentionally small (~270 lines) with a clean functional boundary so it can be replaced by SQLite / libSQL (or Turso) for multi-process or production deployments without changing any routes, UI components, or agent tools.

The functions exported by `packages/core/src/server/store.ts` form the complete storage contract:

| Function | Signature | Role |
|---|---|---|
| `listCollectionsMeta()` | `() => Array<{ name, label, fields }>` | Reads collection metadata from `getCmsConfig()` |
| `listDocuments(collectionName?)` | `(collectionName?: string) => Array<DocSummary>` | Lists committed docs + pending creates |
| `readDocument(collectionName, id)` | `(collectionName: string, id: string) => Doc \| null` | Reads one committed document |
| `getStore()` | `() => Store` | Returns `{ documents, pending, audit }` |
| `stageWrite(args)` | `(args) => Pending` | Validates with `schemaFor(collection)` and inserts into `pending` |
| `listPending()` | `() => Array<Pending>` | Lists pending changes sorted newest-first |
| `approve(pendingId)` | `(pendingId: string) => Pending` | Moves `pending.after` to `documents` and records `'approved'` in `audit` |
| `reject(pendingId)` | `(pendingId: string) => Pending` | Deletes `pending` and records `'rejected'` in `audit` |
| `commitDocument(collectionName, id, doc)` | `(collectionName: string, id: string, doc: Record<string, unknown>) => Doc` | Direct human save to `documents` |
| `listAudit()` | `() => Array<AuditEntry>` | Returns the 50 most recent audit entries |

Similarly, `packages/core/src/server/media.ts` exports only two functions — `saveImage(bytes, hintMime?)` and `readImage(urlOrId)` — making it straightforward to swap local `.data/uploads` disk storage for S3 or Cloudflare R2 while keeping `/api/media/<id>` URLs unchanged.

## Next Steps

- [Migration Overview](../migration/overview) - See how migrated content is written as a reproducible `seed-data.ts`
- [@tanstack/cms-core/server API](../api/cms-core-server) - Full server API reference
