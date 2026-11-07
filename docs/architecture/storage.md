---
title: Storage & Media
id: storage
order: 3
description: "How TanStack CMS persists content through pluggable StorageAdapter and MediaAdapter backends: embedded Postgres (PGlite) by default, a Postgres server for production, S3/R2 media, versioned migrations, full-text search, indexes, benchmarks, and backups."
keywords:
  - tanstack cms
  - storage
  - StorageAdapter
  - createPgliteStorage
  - createPostgresStorage
  - postgres
  - MediaAdapter
  - createLocalMedia
  - createS3Media
  - cloudflare r2
  - migrations
  - backups
---

TanStack CMS separates the content engine from where bytes live:

- A **`StorageAdapter`** persists documents, the review queue, revisions, the audit log, media metadata, and API keys.
- A **`MediaAdapter`** stores uploaded image bytes.

The engine in `@tanstack/cms-core/server` owns all domain logic (validation, hooks, the review gate, scheduling, access control), so an adapter only implements plain reads and writes. Adapters share the engine and query contract; retention of deleted-document history can differ by backend. Documents always reference media by the portable URL `/api/media/<id>`.

For a diagram of the adapter boundary, see [Data Storage](./overview#data-storage) in the architecture overview.

## Defaults

With no `storage` or `media` configured, everything lives under one data directory:

```text
<dataDir>/
  pglite/         # embedded Postgres (PGlite) data directory
  uploads/
    <uuid>.png    # media bytes, served at /api/media/<uuid>
```

`dataDir` resolves to `defineCms({ dataDir })`, then the `CMS_DATA_DIR` environment variable, then `<cwd>/.data`. The default store is **embedded Postgres (PGlite)** — the same Postgres adapter and migration ladder as a server, compiled to WebAssembly and run in-process, so there is no Postgres server to run in development (D12). It needs `@tanstack/cms-store-postgres` and `@electric-sql/pglite` installed (the `tanstack-cms init` scaffold adds them); move to `createPostgresStorage()` against a server for production.

```ts validate=type
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  dataDir: '/var/lib/my-cms',
})
```

On first start, the store runs its migrations and writes `defineCms({ seed })` if the database has never been seeded.

> [!TIP]
> To reset a development app to its seed content, stop the server and delete `<dataDir>/pglite`, or run `tanstack-cms seed --force`.

## Storage Adapters

Pass an adapter as `defineCms({ storage })`. Adapters are safe to construct in `cms.config.ts` (which is also bundled for the browser): they open connections lazily, on the server, on first use.

### PostgreSQL

`createPostgresStorage()` from `@tanstack/cms-store-postgres` accepts a connection string
or an existing `pg.Pool`. It uses JSONB documents, generated hot columns from the
engine's normalized index values, GIN trigram search, and native transactions
with savepoints. All database objects use a configurable prefix (default `cms_`).

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import { createPostgresStorage } from '@tanstack/cms-store-postgres'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  storage: createPostgresStorage({
    connectionString: () => process.env.DATABASE_URL,
    migrationConnectionString: () => process.env.DIRECT_DATABASE_URL,
  }),
})
```

Application traffic can use PgBouncer transaction pooling; **migrations require
a direct connection or session pooling** for their session advisory lock.
Configure pool sizes across all replicas, connection acquisition deadlines,
and statement timeouts. Use `pg_dump` and your provider's PITR for backups.

Database foreign keys cascade revisions, attached pending changes, and
document-scoped outbox records on deletion. Audit records and explicit delete
events survive. Pending creates attach once their document is committed;
translations are unlinked and survive. Postgres deliberately removes deleted
history. See the [adapter reference](../api/adapters#tanstackcms-store-postgres)
for transactions, aggregation, migration, and import guidance.

#### PGlite (embedded, for development)

`createPgliteStorage()` from `@tanstack/cms-store-postgres/pglite` runs the same
Postgres adapter and migration ladder on an embedded [PGlite](https://pglite.dev)
instance (Postgres compiled to WASM, in-process) — no Postgres server to run.
It's the default `tanstack-cms init` scaffolds for local development; move to
`createPostgresStorage()` against a server (self-hosted or Neon) for production.
`@electric-sql/pglite` is an optional peer dependency.

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  storage: createPgliteStorage({ dataDir: '.data/pglite' }),
})
```

`pg_trgm` loads via PGlite's contrib extension, so trigram search works the same
as on a server. PGlite is a single in-process connection; the adapter serves one
transaction at a time, which is what embedded/dev use needs.

### Per-Collection Storage

A collection can override the global `defineCms({ storage })` with its own `collection.storage` adapter. When any collection sets `collection.storage`, the engine automatically routes document reads, queries, and writes for that collection to its adapter while keeping shared tables (media metadata, API keys, audit log) on the primary `defineCms({ storage })`. A collection whose adapter is marked `readOnly: true` rejects writes with `FORBIDDEN` and is marked read-only in the admin UI.

Transactions (publishing, approving a review item, `tanstack-cms import`) open transactions on each writable adapter in a consistent order. Each collection uses its own adapter's transaction, so failures inside the callback roll back its writes. Commits across separate databases are not coordinated: a failure while committing one database can leave another committed. Keep collections that must change together on the same adapter.

Markdown files in the repo are not a storage adapter: load them into plain objects with `loadMarkdownDir()` from [`@tanstack/cms-api/markdown`](../api/cms-api) (`parseFrontmatter` and `parseMarkdownFile` are re-exported from `@tanstack/cms-core/storage`).

### Writing a Custom Adapter

Any backend can implement the `StorageAdapter` interface (exported from `@tanstack/cms-core/storage`). It is fully async and covers documents, a single query shape (`queryDocuments` with collection, published, locale, search, equality filters, sort, and pagination), pending changes, revisions, audit entries, media metadata, API keys, and key/value metadata, plus `init`, `transaction`, and `close`. Optional members add features: `ensureIndexes`, `schemaStatus` and `migrate` (for `tanstack-cms migrate`), and `backup` (for `tanstack-cms backup`). `transaction()` must be atomic and serialized, and `init()` idempotent.

Every adapter should pass the shared conformance suite. It takes your test runner as an argument, so it works with Vitest, Jest, or anything with `describe` / `it` / `expect`:

```ts validate=type
import { describe, expect, it } from 'vitest'
import { runStorageConformance } from '@tanstack/cms-core/storage/conformance'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'

runStorageConformance('pglite (memory)', () => createPgliteStorage(), {
  describe,
  it,
  expect,
})
```

## Migrations

The Postgres adapter (`createPostgresStorage` and embedded `createPgliteStorage`) tracks a schema version in a `meta` table and applies versioned migrations automatically when the store opens. Each migration runs in its own transaction, so an interrupted upgrade resumes where it stopped. Later versions enforce one pending proposal per document and version proposals so stale decisions conflict. If existing duplicate proposals block the unique index, migration fails without deleting them: back up the database and resolve the duplicates before upgrading.

To migrate explicitly, for example in a deploy step before new instances start, use the CLI:

```bash
npx tanstack-cms migrate --status   # e.g. "postgres: schema v3 of v4 (1 pending)"
npx tanstack-cms migrate            # apply pending migrations and field indexes
```

That's the storage schema. Document data has its own versioned migrations, declared per collection with `migrations` and persisted by the same command; see [Content migrations](../schema/collections-and-fields#content-migrations).

The CLI finds `src/cms.config.ts` (also `.tsx`/`.js`, `cms.config.ts`, or `app/cms.config.ts`), loads `.env`, and accepts `--config <file>` and `--cwd <dir>`.

## Search and Indexes

The engine denormalizes `published`, `locale`, `slug`, `title`, `publishAt`, and `unpublishAt` into indexed columns on every write, so admin lists, public queries, and slug lookups don't parse JSON.

- **Full-text search** uses a `pg_trgm` GIN index over each document's title and body. It keeps substring semantics (searching `ack` finds `TanStack`) while staying indexed. Terms shorter than three characters fall back to a `LIKE` scan.
- **Field indexes**: mark a top-level field with `index: true` (or `unique: true`) and the adapter creates an expression index on it, which speeds up `where` filters and sorting on that field.
- **Unique indexes**: for `unique: true` fields the Postgres adapter also creates a partial `UNIQUE` index per collection (`ensureUniqueIndexes`), skipping empty values. A violating write fails with `VALIDATION_FAILED`, even from another process. Custom adapters may omit `ensureUniqueIndexes`; the engine still checks uniqueness inside each write transaction.

```ts validate=type
import { defineCollection } from '@tanstack/cms-core'

export const product = defineCollection({
  name: 'product',
  label: 'Products',
  titleField: 'name',
  fields: [
    { name: 'name', label: 'Name', type: 'text' },
    { name: 'sku', label: 'SKU', type: 'text', unique: true },
    { name: 'category', label: 'Category', type: 'text', index: true },
  ],
})
```

Indexes are created when the store opens and by `tanstack-cms migrate`.

### The Query Contract

`StorageQuery.where` is an array of `WhereClause`s, all ANDed together. Each clause is one of:

- a predicate: `{ field, op?, value, scalar? }`
- a group: `{ and: [...] }`, `{ or: [...] }`, or `{ not: clause }`

`field` is either a system column or a dotted path into the document, at most 8 segments of `[A-Za-z0-9_]`. The operators are `eq` (the default), `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `nin`, `contains`, `startsWith` and `exists`.

An adapter must evaluate every clause itself, or throw for clauses it can't evaluate. The engine never filters results in memory, so a silently ignored clause would return wrong results and a wrong `total`.

The Postgres adapter compiles clauses to SQL. `evaluateStorageQuery` implements the same semantics in memory for composite storage and custom adapters. The conformance suite and a SQL-versus-in-memory parity test pin those semantics down:

- **Comparisons are type-matched.** A missing value never matches, except for `ne` and `nin`.
- **Array fields** match `eq`/`in` when they contain the value. Set `scalar: true` to compare the raw value instead; the engine sets it for top-level scalar fields so expression indexes apply.
- **Case:** `contains` is case-insensitive; `startsWith` is case-sensitive.
- **Slugs:** an `eq` on `slug` ignores leading slashes.

## Benchmarks

Median (p50) timings for the Postgres adapter on an Apple Silicon laptop:

| Operation | 100k documents |
| --- | --- |
| Read by id | 0.01 ms |
| Commit (update) | 0.3 ms |
| Admin list, first page (sorted by updated) | 1.3 ms |
| Admin list sorted by title | 32 ms |
| Full-text search | 62 ms |
| Public published query | 1.2 ms |
| Slug lookup | 0.02 ms |
| Sitemap | 0.48 s |
| Full export | 0.78 s |

At 10k documents, every list, search, and query operation is under 4 ms.

Reproduce them, or measure a different document count, with:

```bash
pnpm --filter @tanstack/cms-core bench                       # 10k and 100k documents
pnpm --filter @tanstack/cms-core bench --docs 50000 --check  # fail if a p95 exceeds its budget
```

## Media Adapters

Media metadata (filename, MIME type, size, dimensions, alt text) is stored by the `StorageAdapter` in a `media` table. The `MediaAdapter` only stores bytes by key:

```ts
interface MediaAdapter {
  readonly name: string
  put(key: string, bytes: Uint8Array, options: { contentType: string }): Promise<void>
  get(key: string): Promise<{ bytes: Uint8Array; contentType?: string } | null>
  delete(key: string): Promise<void>
  list?(): AsyncIterable<{ key: string; size: number; lastModified?: Date }>
  publicUrl?(key: string): string | null
}
```

`list` lets the CMS index files that were copied in from elsewhere (for example a pre-1.0 `uploads` directory) and is used by backups. When `publicUrl` returns a URL, `/api/media/<id>` redirects there instead of proxying the bytes.

### Local Disk (default)

`createLocalMedia({ dir? })` from `@tanstack/cms-core/media` writes to `<dataDir>/uploads` unless you pass `dir`:

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import { createLocalMedia } from '@tanstack/cms-core/media'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  media: createLocalMedia({ dir: '/var/lib/my-cms/uploads' }),
})
```

### S3, Cloudflare R2, and Other S3-Compatible Stores

`@tanstack/cms-media-s3` works with AWS S3, Cloudflare R2, MinIO, Backblaze B2, and other S3-compatible stores. It signs requests with SigV4 over `fetch` (no AWS SDK), so it needs nothing beyond `fetch` and Web Crypto. CI tests it on Node.

```bash
pnpm add @tanstack/cms-media-s3
```

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import { createS3Media } from '@tanstack/cms-media-s3'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  media: createS3Media({
    bucket: 'cms-media',
    endpoint: () => process.env.R2_ENDPOINT, // https://<account>.r2.cloudflarestorage.com
    prefix: 'uploads/',
    // Serve images straight from a public bucket or CDN.
    publicUrl: 'https://media.example.com',
  }),
})
```

| Option | Description |
| --- | --- |
| `bucket` | Bucket name |
| `region` | Defaults to `S3_REGION`, then `AWS_REGION`, then `auto` (correct for R2) |
| `endpoint` | Custom endpoint for R2, MinIO, B2, and others; omit for AWS S3 |
| `accessKeyId`, `secretAccessKey`, `sessionToken` | Default to `S3_ACCESS_KEY_ID` / `AWS_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` / `AWS_SECRET_ACCESS_KEY` |
| `prefix` | Key prefix inside the bucket |
| `publicUrl` | Base URL, or `(key) => url`, for direct delivery; `/api/media/<id>` then answers with a redirect |
| `forcePathStyle` | Path-style URLs; defaults to `true` when `endpoint` is set |
| `fetch` | Custom `fetch` (tests, proxies) |

Every option except `prefix`, `publicUrl`, `forcePathStyle`, and `fetch` may be a function. Functions and environment fallbacks are read lazily on the server, so credentials never end up in the browser bundle even though `cms.config.ts` is bundled for the client.

With `publicUrl`, original files redirect to the CDN; resized or re-encoded variants are still produced and served by the CMS.

Custom media adapters can be checked with `runMediaConformance(name, create, { describe, it, expect })` from `@tanstack/cms-core/media/conformance`.

### Uploads, Transforms, and the Media Library

- **Uploads** go through `POST /api/media` (multipart `file` plus optional `alt`, or a raw image body) or the `uploadImage` server function, and require `media.upload`. The CMS sniffs the file's magic bytes (PNG, JPEG, GIF, WebP, AVIF, SVG), enforces `uploads.maxBytes` (default 10 MiB), sanitizes SVGs (scripts, event handlers, and external references are removed; disable SVG uploads with `uploads.allowSvg: false`), and applies the `upload` rate limit.
- **Serving**: `GET /api/media/<id>` returns the bytes with `Cache-Control: public, max-age=31536000, immutable` and an `ETag`. URLs never carry a file extension, so the request always reaches the CMS route instead of a static file handler.
- **Transforms**: `?w=<width>` resizes and `?format=webp|avif|jpeg|png` re-encodes; `format=auto` picks AVIF or WebP from the `Accept` header. Widths snap to `IMAGE_WIDTHS` (64 to 3840) so arbitrary widths can't fill the cache. Transforms use the optional `sharp` peer dependency; without it, the original image is served. `MediaImg` from `@tanstack/cms-ui-react` renders a responsive `srcSet` from these URLs.
- **Library**: the editor's image field has a media library for picking existing images. Deleting media that documents (or pending changes) still reference fails with `CONFLICT` unless forced; the library asks for confirmation first. The field also edits the selected image's alt text, which is stored on the media item. The server functions `listUploadedMedia`, `getUploadedMedia`, `updateUploadedMedia` (alt text, filename), `getMediaUsage`, and `deleteUploadedMedia` are exported from `@tanstack/cms-api` and `@tanstack/cms-api/start`.

See [Media & AI Images](../agents/ai-images) for AI image generation and editing.

## Backups, Export, and Import

The CLI (`@tanstack/cms-cli`, binary `tanstack-cms`) works against whatever storage and media adapters your config uses:

```bash
# Database snapshot + every media file, into backups/<timestamp>/ by default
npx tanstack-cms backup --out backups/nightly

# Portable JSON export (documents and media metadata; add revision history with --revisions)
npx tanstack-cms export --out content.json --collections post,page --revisions

# Import an export: merge (default), skip-existing, or replace
npx tanstack-cms import content.json --mode skip-existing
npx tanstack-cms import content.json --mode replace --yes
```

- **`backup`** writes `content.json` (a full export with revisions) when the adapter can't snapshot itself, and copies every media object into `media/` with a `manifest.json`. For Postgres, use `pg_dump` and your provider's point-in-time recovery for database-level snapshots.
- **`export`** writes a `tanstack-cms-export` JSON file to `--out`, or to stdout without it.
- **`import`** with `merge` creates or overwrites each document, `skip-existing` only creates missing ones, and `replace` also deletes documents of the imported collections that aren't in the file (it requires `--yes`).

The same functions are available in code from `@tanstack/cms-core/server`: `backupCms(dir)`, `exportContent(options)`, `importContent(data, options)`, `migrateStorage()`, and `storageStatus()`.

## Next Steps

- [Authentication & Access Control](./authentication) - Roles, API keys, and rate limits
- [Production Deployment](../deployment/production) - Choosing storage and media for your host
- [Data Layer with TanStack DB](./data-layer) - Reading and writing stored content from app components
- [@tanstack/cms-core/server API](../api/cms-core-server) - Full server API reference
