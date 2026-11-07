---
title: "Storage & Media Adapters"
id: api-adapters
order: 7
description: "API reference for the TanStack CMS adapters: Postgres storage with @tanstack/cms-store-postgres (embedded PGlite for development, a Postgres server for production), S3-compatible media with @tanstack/cms-media-s3 (AWS S3, Cloudflare R2, MinIO), and writing custom StorageAdapter and MediaAdapter implementations verified by the conformance suites."
keywords:
  - tanstack cms
  - storage adapter
  - media adapter
  - postgres
  - pglite
  - s3
  - cloudflare r2
  - minio
  - conformance tests
---

TanStack CMS keeps content in a `StorageAdapter` and image bytes in a `MediaAdapter`, both set in `defineCms()` (or per collection via `collection.storage`). The defaults are embedded Postgres via PGlite (`createPgliteStorage()` from `@tanstack/cms-store-postgres/pglite`) and the local filesystem (`createLocalMedia()` from [`@tanstack/cms-core/media`](./cms-core#tanstackcms-coremedia)). For production, swap in a Postgres server with `createPostgresStorage()`, and the media adapter below for serverless and multi-instance deployments.

Adapters are safe to construct in an isomorphic `cms.config.ts`: clients and credentials are created lazily, on the server, on first use.

---

## `@tanstack/cms-store-postgres`

PostgreSQL storage with `pg` pooling, JSONB documents, indexed filters, literal
substring search via `pg_trgm`, and native transactions with nested savepoints.
Requires Node 22.13+ and Postgres 14+.

```bash
pnpm add @tanstack/cms-store-postgres pg
```

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import { createPostgresStorage } from '@tanstack/cms-store-postgres'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  storage: createPostgresStorage({
    connectionString: () => process.env.DATABASE_URL,
    migrationConnectionString: () => process.env.DIRECT_DATABASE_URL,
    prefix: 'cms_',
  }),
})
```

`createPostgresStorage({ pool })` accepts an existing `pg.Pool` and leaves it open on
`close()`. All CMS objects use a configurable prefix. Adapter-owned pools default
to 10 clients, a 5-second connection timeout, and a 30-second statement timeout.
Pool acquisition is bounded to 5 seconds even with a host-owned pool; configure
`acquisitionTimeoutMs` and budget pool sizes across all app replicas.

**Use a direct connection or PgBouncer session pooling for migrations.**
`migrationConnectionString` or `migrationPool` separates migration traffic from
application transaction pooling. Migration session advisory locks cannot run
through PgBouncer transaction pooling. `schemaStatus()`, `migrate()`, and the
explicit, destructive `migrateTo(version)` manage versioned transactional DDL.

`transaction()` and `transact()` atomically commit or roll back documents,
revisions, and explicitly inserted outbox events. Nested `transact()` calls use
savepoints. The outbox methods provide persistence primitives for the events
layer; they do not install an event delivery worker.

Document deletion cascades revisions, attached pending changes, and
document-scoped outbox rows through database foreign keys. Audit and delete
event records survive. Pending creates attach to a parent once committed;
translations survive parent deletion with their links cleared. Postgres removes
deleted-document history.

`count(collection, filter)` and `groupBy(collection, field, filter)` provide
native facet counts using the same filters as document queries. Configured
unique field violations preserve core's `VALIDATION_FAILED` (422) error contract,
with `reason: 'unique_violation'` in the details.

See the [package README](https://github.com/TanStack/cms/tree/main/packages/store-postgres)
for options, transaction examples, import guidance, pool sizing, `pg_dump`/PITR,
and the 10,000-document benchmark. Back up database and external media separately;
use compatible additive migrations before deploying code that depends on them.

---

## `@tanstack/cms-store-postgres/pglite`

The same Postgres adapter and migration ladder running on an embedded [PGlite](https://pglite.dev) instance (Postgres compiled to WebAssembly, in-process), so there is no Postgres server to run in development. This is the **default** when no `storage` is configured, and what `tanstack-cms init` scaffolds for local development; move to `createPostgresStorage()` against a server (self-hosted or Neon) for production.

```bash
pnpm add @tanstack/cms-store-postgres @electric-sql/pglite
```

`@electric-sql/pglite` is an optional peer dependency, loaded with a dynamic import when the adapter first opens.

### `createPgliteStorage(options?)`

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'

export const cms = defineCms({
  collections: [],
  blockTypes: [],
  storage: createPgliteStorage({ dataDir: '.data/pglite' }),
})
```

`createPgliteStorage({ dataDir })` persists to the given directory. Called with no arguments, `createPgliteStorage()` is an ephemeral in-memory database — useful for tests. `pg_trgm` loads via PGlite's contrib extension, so trigram search works exactly as on a server. PGlite is a single in-process connection, so the adapter serves one transaction at a time, which is what embedded/development use needs.

---

## `@tanstack/cms-media-s3`

Media on any S3-compatible object store: AWS S3, Cloudflare R2, MinIO, Backblaze B2, Tigris. Requests are signed with SigV4 via [`aws4fetch`](https://github.com/mhart/aws4fetch), with no AWS SDK. It needs only `fetch` and Web Crypto, so it should run on Workers, Bun, and Deno as well as Node; CI tests it on Node.

```bash
pnpm add @tanstack/cms-media-s3
```

### `createS3Media(options)`

```ts
function createS3Media(options: S3MediaOptions): MediaAdapter

type Lazy<T> = T | (() => T)

interface S3MediaOptions {
  bucket: Lazy<string>
  region?: Lazy<string>
  endpoint?: Lazy<string | undefined> // R2, MinIO, B2…; omit for AWS S3
  accessKeyId?: Lazy<string | undefined>
  secretAccessKey?: Lazy<string | undefined>
  sessionToken?: Lazy<string | undefined>
  prefix?: string // key prefix inside the bucket, e.g. 'cms/'
  publicUrl?: string | ((key: string) => string) // CDN or public bucket base URL
  forcePathStyle?: boolean // default true when `endpoint` is set
  fetch?: typeof fetch // custom fetch (tests, proxies)
}
```

| Option | Default |
| --- | --- |
| `accessKeyId` | `S3_ACCESS_KEY_ID`, then `AWS_ACCESS_KEY_ID` |
| `secretAccessKey` | `S3_SECRET_ACCESS_KEY`, then `AWS_SECRET_ACCESS_KEY` |
| `sessionToken` | `S3_SESSION_TOKEN`, then `AWS_SESSION_TOKEN` |
| `region` | `S3_REGION`, then `AWS_REGION`, then `auto` for signing. Without an `endpoint`, the AWS bucket URL uses `us-east-1` when no region is set. |
| `forcePathStyle` | `true` with an `endpoint` (`<endpoint>/<bucket>/<key>`); `false` uses `<bucket>.<endpoint host>`. |
| `publicUrl` | None: bytes are proxied through `/api/media/<id>`. |

Credentials are read once, when the first request is signed. Missing credentials throw on first use. Uploaded objects get `Cache-Control: public, max-age=31536000, immutable`.

**`publicUrl`**: without it, the app serves every image itself, so the bucket stays private and `/api/media/<id>?w=…` transforms work. With it, untransformed requests `302` to `<publicUrl>/<prefix><key>` and the CDN serves the bytes; transformed requests are still served by the app. Pass a function to build the URL yourself; it receives the full key, prefix included.

### Examples

**AWS S3** (credentials and region from the `AWS_*` environment):

```ts validate=type
import { createS3Media } from '@tanstack/cms-media-s3'

export const media = createS3Media({ bucket: 'acme-cms-media', prefix: 'uploads/' })
```

**Cloudflare R2**, served from a public custom domain:

```ts validate=type
import { createS3Media } from '@tanstack/cms-media-s3'

export const media = createS3Media({
  bucket: 'cms-media',
  endpoint: () => `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  accessKeyId: () => process.env.R2_ACCESS_KEY_ID,
  secretAccessKey: () => process.env.R2_SECRET_ACCESS_KEY,
  publicUrl: 'https://media.example.com',
})
```

**MinIO** (local development):

```ts validate=type
import { createS3Media } from '@tanstack/cms-media-s3'

export const media = createS3Media({
  bucket: 'cms',
  endpoint: 'http://localhost:9000',
  region: 'us-east-1',
  accessKeyId: 'minioadmin',
  secretAccessKey: 'minioadmin',
})
```

Then pass it to `defineCms({ media })`.

### `S3MediaError`

```ts
class S3MediaError extends Error {
  readonly name: 'S3MediaError'
  readonly status: number // HTTP status from the object store
}
```

Thrown when the object store rejects a request. The message includes the operation, status, and S3 error code, for example `createS3Media PUT 3f2a….png failed: 403 AccessDenied`. A missing object on `get` returns `null`, and deleting a missing object succeeds.

---

## Writing a custom adapter

### Storage

A `StorageAdapter` persists records; validation, hooks, the review queue, and access control stay in the engine. The full interface is in the [`@tanstack/cms-core/storage` reference](./cms-core#storageadapter).

Implement `StorageAdapter` directly against your backend. `transaction()` must be atomic and serialized; `init()` must be idempotent. `ensureIndexes`, `schemaStatus`, `migrate`, and `backup` are optional. Every adapter must pass the shared [conformance suite](#conformance-suites) from `@tanstack/cms-core/storage/conformance`.

### Media

A `MediaAdapter` stores bytes by key. Metadata (filename, type, dimensions, alt text) lives in the storage adapter, and documents store the portable `/api/media/<id>` URL, so switching media adapters never rewrites content.

```ts validate=type
import { isSafeMediaKey } from '@tanstack/cms-core/media'
import type { MediaAdapter, MediaObject } from '@tanstack/cms-core/media'

export function memoryMedia(): MediaAdapter {
  const objects = new Map<string, MediaObject>()
  return {
    version: 1,
    name: 'memory',
    async put(key, bytes, { contentType }) {
      if (!isSafeMediaKey(key)) throw new Error(`Invalid media key: ${key}`)
      objects.set(key, { bytes: bytes.slice(), contentType })
    },
    async get(key) {
      return objects.get(key) ?? null
    },
    async delete(key) {
      objects.delete(key)
    },
    async *list() {
      for (const [key, { bytes }] of objects) yield { key, size: bytes.byteLength }
    },
  }
}
```

`get` returns `null` for unknown keys and `delete` ignores them. Implement `list` so backups and media indexing can enumerate objects, and `publicUrl(key)` when objects can be served directly.

### Conformance suites

Both contracts ship test suites that every built-in adapter runs. They take your test runner's `describe`, `it`, and `expect` (Vitest, Jest, or anything shaped like them):

```ts
interface ConformanceRunner {
  describe: (name: string, fn: () => void) => void
  it: (name: string, fn: () => Promise<void>) => void
  expect: (value: unknown) => any
}

// @tanstack/cms-core/storage/conformance
function runStorageConformance(
  name: string,
  create: () => StorageAdapter | Promise<StorageAdapter>,
  runner: ConformanceRunner,
): void

// @tanstack/cms-core/media/conformance
function runMediaConformance(
  name: string,
  create: () => MediaAdapter | Promise<MediaAdapter>,
  runner: ConformanceRunner,
): void
```

`create` is called for each test and should return a fresh, empty adapter. The storage suite calls `init()` and `close()` itself.

```ts validate=type
import { describe, expect, it } from 'vitest'
import { runStorageConformance } from '@tanstack/cms-core/storage/conformance'
import { runMediaConformance } from '@tanstack/cms-core/media/conformance'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { createLocalMedia } from '@tanstack/cms-core/media'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

runStorageConformance('pglite (memory)', () => createPgliteStorage(), { describe, it, expect })

runMediaConformance('local', () => createLocalMedia({ dir: mkdtempSync(join(tmpdir(), 'media-')) }), {
  describe,
  it,
  expect,
})
```
