---
title: "Storage & Media Adapters"
id: api-adapters
order: 7
description: "API reference for the TanStack CMS adapters: libSQL/Turso storage with @tanstack/cms-store-libsql, S3-compatible media with @tanstack/cms-media-s3 (AWS S3, Cloudflare R2, MinIO), and writing custom StorageAdapter and MediaAdapter implementations verified by the conformance suites."
keywords:
  - tanstack cms
  - storage adapter
  - media adapter
  - libsql
  - turso
  - s3
  - cloudflare r2
  - minio
  - conformance tests
---

TanStack CMS keeps content in a `StorageAdapter` and image bytes in a `MediaAdapter`, both set in `defineCms()` (or per collection via `collection.storage`). The defaults are SQLite (`createSqliteStorage()`) and the local filesystem (`createLocalMedia()`), from [`@tanstack/cms-core/storage`](./cms-core#tanstackcms-corestorage) and [`@tanstack/cms-core/media`](./cms-core#tanstackcms-coremedia). `@tanstack/cms-core/storage` also includes `createD1Storage()` for Cloudflare D1 and `createMarkdownStorage()` for read-only `.md` files with YAML frontmatter. For external serverless and multi-instance deployments, swap in the adapters below.

Adapters are safe to construct in an isomorphic `cms.config.ts`: clients and credentials are created lazily, on the server, on first use.

---

## Built-in `@tanstack/cms-core/storage` Adapters

In addition to `createSqliteStorage()` (default `node:sqlite`), `@tanstack/cms-core/storage` ships two specialized adapters with zero extra packages:

- **`createD1Storage(bindingOrOptions)` / `createD1Driver(bindingOrOptions)` (experimental)**: Storage on a [Cloudflare D1](https://developers.cloudflare.com/d1/) SQLite database binding (`env.DB` or `{ binding: () => env.DB }`). Uses `transactionMode: 'batch'`; callback-wide rollback and isolation across Workers are not guaranteed. Outside the 1.0 stability guarantee. See [`@tanstack/cms-core/storage`](./cms-core#cloudflare-d1-d1storage--d1driver).
- **`createMarkdownStorage(options?)`**: Read-only storage backed by `.md` files with YAML frontmatter on disk (`readOnly: true`). Ideal for git-backed collections or gradual migrations via per-collection `storage: createMarkdownStorage({ dir })`. See [`@tanstack/cms-core/storage`](./cms-core#read-only-markdown-files-markdownstorage).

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
  collections: {},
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
deleted-document history, while SQLite retains it. Existing SQLite workflow
archives must exclude deleted-document revisions when imported into Postgres.

`count(collection, filter)` and `groupBy(collection, field, filter)` provide
native facet counts using the same filters as document queries. Configured
unique field violations preserve core's `VALIDATION_FAILED` (422) error contract,
with `reason: 'unique_violation'` in the details.

See the [package README](https://github.com/TanStack/cms/tree/main/packages/store-postgres)
for options, transaction examples, import guidance, pool sizing, `pg_dump`/PITR,
and the 10,000-document benchmark. Back up database and external media separately;
use compatible additive migrations before deploying code that depends on them.

---

## `@tanstack/cms-store-libsql`

Storage on [libSQL](https://github.com/tursodatabase/libsql): a local file, an embedded replica, or a remote [Turso](https://turso.tech) database. It shares core's SQL schema and migrations, so it behaves exactly like `createSqliteStorage()` and passes the same conformance suite.

```bash
pnpm add @tanstack/cms-store-libsql @libsql/client
```

`@libsql/client` is a peer dependency, loaded with a dynamic import when the adapter first opens.

### `createLibsqlStorage(options)`

```ts
function createLibsqlStorage(options: LibsqlStorageOptions): StorageAdapter

interface LibsqlStorageOptions {
  url?: string | (() => string | undefined) // 'libsql://…' or 'https://…' (Turso), 'file:path/to/cms.db' (local); ignored with `client`
  authToken?: string | (() => string | undefined)
  syncUrl?: string | (() => string | undefined) // embedded replica: the remote database a local `url` file syncs with
  syncInterval?: number // seconds between replica syncs
  config?: Partial<Config> // extra @libsql/client createClient options
  client?: Client // bring your own client; the adapter won't close it
}
```

Either `url` or `client` is required. Local `file:` databases are opened in WAL mode with a 5-second busy timeout. Write transactions are serialized per process.

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import { createLibsqlStorage } from '@tanstack/cms-store-libsql'

export const cms = defineCms({
  collections: {},
  blockTypes: [],
  storage: createLibsqlStorage({
    url: process.env.TURSO_DATABASE_URL ?? 'file:.data/cms.db',
    authToken: process.env.TURSO_AUTH_TOKEN,
  }),
})
```

An embedded replica keeps a local copy for fast reads:

```ts validate=type
import { createLibsqlStorage } from '@tanstack/cms-store-libsql'

export const storage = createLibsqlStorage({
  url: 'file:.data/replica.db',
  syncUrl: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
  syncInterval: 60,
})
```

### `createLibsqlDriver(options)`

```ts
function createLibsqlDriver(options: LibsqlStorageOptions): SqlDriver
```

The underlying [`SqlDriver`](./cms-core#sql-adapter-kit). `createLibsqlStorage(options)` is `createSqlStorage(createLibsqlDriver(options))`; use the driver directly to run your own SQL or migrations against the same database.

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

- **SQLite-family databases** (other libSQL hosts, `bun:sqlite`): implement the small [`SqlDriver`](./cms-core#sql-adapter-kit) interface (`all`, `get`, `run`, `exec`, `transaction`, `close`) and wrap it with `createSqlStorage(driver)`. You get the schema, migrations, indexes, and search for free. `createD1Storage()` and `@tanstack/cms-store-libsql` are ~150 lines each built this way.
- **Other databases**: implement `StorageAdapter` directly. `transaction()` must be atomic and serialized; `init()` must be idempotent. `ensureIndexes`, `schemaStatus`, `migrate`, and `backup` are optional.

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
import { createSqliteStorage } from '@tanstack/cms-core/storage'
import { createLocalMedia } from '@tanstack/cms-core/media'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

runStorageConformance('sqlite (memory)', () => createSqliteStorage({ path: ':memory:' }), { describe, it, expect })

runMediaConformance('local', () => createLocalMedia({ dir: mkdtempSync(join(tmpdir(), 'media-')) }), {
  describe,
  it,
  expect,
})
```
