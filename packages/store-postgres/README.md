# @tanstack/cms-store-postgres

PostgreSQL storage for TanStack CMS, using `pg` pools, JSONB documents, indexed
filters, and literal substring search accelerated by `pg_trgm`. Requires Node
22.13+ and PostgreSQL 14+. No ORM is used.

```sh
pnpm add @tanstack/cms-store-postgres pg
```

```ts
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

Construction performs no I/O. Connection strings and Node dependencies resolve
on first server use. `init()` applies pending schema migrations. The database
role needs permission to create the prefixed tables and indexes; `pg_trgm` must
already exist or the role must be allowed to install it.

## Pools and PgBouncer

Use a pooled connection string for application traffic. **Migration connections
must be direct connections or use PgBouncer session pooling.** The migration
runner uses a session advisory lock, which transaction pooling cannot preserve.
Set `migrationConnectionString` or `migrationPool` separately when application
traffic uses transaction pooling. Document transactions use transaction-scoped
advisory locks, which are compatible with transaction pooling.

An existing host pool can be shared:

```ts
import { Pool } from 'pg'
import { createPostgresStorage } from '@tanstack/cms-store-postgres'

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5000,
  statement_timeout: 30_000,
})
const storage = createPostgresStorage({ pool, prefix: 'cms_' })
```

`close()` ends adapter-owned pools and leaves supplied pools open. Configure the
host pool's statement timeout and idle-error listener in the host application.
Adapter-owned pools default to `max: 10`, a 5-second connection timeout, and a
30-second statement timeout; override these with `poolOptions`. Independently,
`acquisitionTimeoutMs` bounds queue waits (default 5 seconds), even when a host
pool has no connection timeout. Clients arriving after that deadline are released.

Budget connections across **all replicas and workers**: replica count × pool
size must fit below the database's connection limit after reserving headroom
for migrations, maintenance, and other services. Pool timeout errors identify
pool sizing, leaked clients, and database limits as things to check. Each
transaction occupies one client until its callback settles.

All tables, indexes, functions, and migration metadata have a configurable
prefix. Prefixes start with a lowercase letter and contain at most 32 lowercase
letters, digits, or underscores. Separate prefixes can coexist with host tables
or another CMS in the same database. A prefix is a naming boundary, not tenant
authorization or a separate Postgres schema.

## Transactions and outbox primitives

```ts
await storage.transact(async (tx) => {
  const record = await tx.getDocument('post', 'hello')
  if (!record) throw new Error('Document missing')
  await tx.putDocument(
    { ...record, doc: { ...record.doc, published: true } },
    { ...record, published: true },
  )
  await tx.insertOutboxEvent({
    id: crypto.randomUUID(),
    event: 'document.published',
    collection: 'post',
    docId: 'hello',
    payload: { id: 'hello' },
    createdAt: new Date().toISOString(),
  })
})
```

The core `transaction()` API uses the same implementation. Throwing rolls back
all writes, including revisions and outbox events. Calls on the original adapter
inside a callback also use its active transaction. `tx.transact()` and nested
`storage.transact()` use savepoints. Await each nested transaction; overlapping
nested transactions are rejected. Transaction handles expire when their callback
finishes. Recover from an expected SQL error inside a savepoint: swallowing it
in an outer transaction cannot make an aborted Postgres transaction commit.

Read/modify/write operations on one document or metadata key serialize across
adapter instances with transaction-scoped advisory locks. Different records can
be written concurrently. Pending decisions and replacements claim the same
document slot before checking proposal versions. Relation validation holds its
targets until commit; writes referencing the same target can therefore contend.
Singleton writes use `lockCollection()` to claim the collection-wide slot.
Due cron rows use `FOR UPDATE SKIP LOCKED` within the firing transaction.
Deadlocks and serialization failures surface as
`CmsError('CONFLICT')`; retry the whole operation when appropriate. Callbacks are
not retried automatically, because they may have external effects.

These methods are **storage primitives**: they do not run CMS validation,
permissions, hooks, or revision creation. Use core's server operations for normal
content edits. Outbox insertion is available to the events system; this adapter
does not replace the current in-process event bus with a delivery worker.

`listOutboxEvents({ collection?, docId?, dueAt?, limit?, offset? })` lists queued
records; `deleteOutboxEvent(id)` acknowledges one. `availableAt` and `attempts`
are optional at insertion. Delivery claiming, retries, and dead-letter processing
belong to the events layer.

## Integrity and deletion

Revisions, committed-document pending changes, and document-scoped outbox events
have composite foreign keys with `ON DELETE CASCADE`. Deleting a document
removes its history and queued document events even when deletion comes from
direct SQL. Audit records survive deletion.

A pending create has no committed parent. It starts with a nullable FK reference
and is attached by a database trigger when the document is inserted; it then
cascades like other pending changes. Updates/deletes cannot reference missing
documents. Delete events default to `documentScoped: false`, so they can be
inserted after deletion and delivered later. Non-document events must explicitly
set `documentScoped: false`.

Translation self-references use `ON DELETE SET NULL`; a trigger clears the
child's `translationOf` JSON field. The CMS also unlinks translation maps and
records the surviving documents' revisions before deleting their parent.
Translations survive the canonical document's deletion.

This intentionally differs from SQLite's retained deleted-document revisions.
Deletion SSE authorizes against a private event snapshot, so cascading history
does not remove its document access checks. Live-document archives with revisions
and workflow state restore into a fresh Postgres store; parent documents are
written before their dependent history.
Importing workflow archives containing revisions for deleted documents requires
discarding those revisions first; retain your archive and audit records if that
history is needed.

## Queries, indexes, and facets

The adapter implements the full `StorageQuery` filter language: nested paths,
boolean groups, typed comparisons, array membership, literal substrings,
sorting with missing values last, and pagination. Default ordering preserves
collection order and document insertion order.

Hot columns are generated from the engine-supplied `DocumentIndex`, preserving
custom title/slug fields, locale defaults, and slug normalization. Scheduling
timestamps are ordinary `TIMESTAMPTZ` columns: Postgres does not permit the
non-immutable text-to-timestamp cast in a generated expression. Schedules live
on documents, matching the current engine, rather than a redundant schedules table.

Search indexes the normalized title and the original serialized document in
separate GIN trigram indexes. This matches the current SQLite search corpus,
including JSON metadata. It uses escaped literal `ILIKE` patterns and does not
add fuzzy similarity results or change default ordering. Short terms and patterns
without extractable trigrams can require scans. Case matching follows the
database's locale; configure and test the desired locale for multilingual content.

`ensureIndexes(fields)` indexes JSON field paths. `ensureUniqueIndexes(specs)`
creates partial unique indexes per collection, ignoring null/missing/empty-string
values, and atomically removes obsolete unique indexes. A configured field
violation becomes the existing core `CmsError` code `VALIDATION_FAILED` (422),
with `reason: 'unique_violation'` in field details. Other record uniqueness
conflicts use `CONFLICT` (409). This preserves the shared storage contract.

```ts
await storage.count('post', { publishedOnly: true })
await storage.groupBy('post', 'category', {
  publishedOnly: true,
  where: [{ field: 'locale', value: 'en' }],
})
// [{ value: 'guides', count: 12 }, ...]
```

Aggregations use the same filters as document queries. Buckets preserve JSON
types, merge null/missing values, and count an array as one whole value. They do
not expand multi-valued fields into individual element buckets. Core SQL and
Markdown adapters also implement these optional aggregation capabilities; custom
adapters can adopt them without breaking their existing contract.

## Migrations and importing existing content

`schemaStatus()` returns `{ current, latest }`. `migrate()` applies pending
migrations; `migrateTo(version)` explicitly moves up or down. **Down migrations
are destructive**: version 0 drops this adapter's content/workflow tables and
functions. The migration ledger and shared `pg_trgm` extension remain installed.
Use downward migrations only on disposable databases or after a verified backup.

The runner holds one session lock on one dedicated client for the version check,
DDL, ledger update, and commit. All pending changes run in a transaction; failed
DDL rolls back. Lock acquisition defaults to 10 seconds and is configurable with
`migrationLockTimeoutMs`. The runner rejects schemas newer than the adapter.
For deployments, write compatible additive migrations first, deploy code, then
remove obsolete columns in a later release (expand then contract).

Use the CMS export/import tools to move documents and workflow records from
SQLite into an initialized Postgres store; there is no automatic conversion of
SQLite tables. Supply the same collection configuration so normalized indexes
are rebuilt correctly. Import canonical documents before translations, or import
them in one transaction (translation FKs are deferred until commit).

Back up with `pg_dump` for portable logical archives and your provider's PITR
for point-in-time recovery. Retain backups for your recovery window, encrypt
them, and test restores into a separate database. Database backups do not contain
media objects stored in an external media backend; back those up separately.

## Development

Integration tests use a scratch database and random prefixes, and remove only
their own tables/functions. Without `POSTGRES_TEST_URL`, integration tests skip
and configuration tests still run. CI provisions Postgres for both tests and coverage.

```sh
POSTGRES_TEST_URL=postgres://cms_test:cms_test@localhost:5432/cms_test pnpm --filter @tanstack/cms-store-postgres test:lib
POSTGRES_TEST_URL=postgres://cms_test:cms_test@localhost:5432/cms_test pnpm --filter @tanstack/cms-store-postgres bench
```

The benchmark inserts 10,000 documents and reports filtered-list p50/p95 over
100 measured queries after warmup. Numbers depend on hardware, deployment,
pooling, and data shape; it is a smoke measurement, not a production latency SLA.
