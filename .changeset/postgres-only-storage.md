---
'@tanstack/cms-core': minor
'@tanstack/cms-store-postgres': minor
'@tanstack/cms-api': minor
'@tanstack/cms-cli': minor
---

Postgres is the only supported storage engine (D12). In development the default
is **embedded Postgres (PGlite)** — the same adapter and migration ladder as a
server, compiled to WebAssembly and run in-process, so no database server is
needed. `tanstack-cms init` scaffolds it; move to a Postgres server for
production.

- `@tanstack/cms-store-postgres` adds an embedded entry point:
  `import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'`.
  `createPgliteStorage({ dataDir })` persists to a directory; `createPgliteStorage()`
  is an ephemeral in-memory database (handy in tests).
- When no `storage` is configured, core now loads the embedded Postgres engine
  as the default (previously built-in SQLite).

Breaking: the following leave the supported set and are removed from
`@tanstack/cms-core/storage`:

- `createSqliteStorage` / `createNodeSqliteDriver` (the `node:sqlite` engine),
- `createD1Storage` / `createD1Driver` (Cloudflare D1),
- `createMarkdownStorage` / `markdownStorage` (the read-only Markdown adapter),
- `createSqlStorage` / `createMutex` and the `SqlDriver` / `SqlExecutor` /
  `SqlValue` SQL-driver kit,
- the SQLite migration ladder (`SQL_MIGRATIONS`, `LATEST_SCHEMA_VERSION`,
  `runSqlMigrations`, `currentSchemaVersion`, `SqlMigration`),
- the `@tanstack/cms-store-libsql` package (libSQL/Turso).

`@tanstack/cms-core/storage` now exports the `StorageAdapter` contract, the
`where` helpers, the shared query evaluator `evaluateStorageQuery`, the data
directory resolver `resolveDataDir`, and the frontmatter parsers
`parseFrontmatter` / `parseMarkdownFile`. Loading `.md` content files is
unchanged via `@tanstack/cms-api/markdown`'s `loadMarkdownDir`.

Migration: replace `createSqliteStorage(...)` (and the removed D1/libSQL/Markdown
adapters) with `createPgliteStorage({ dataDir })` for local development or
`createPostgresStorage({ connectionString })` for a Postgres server, both from
`@tanstack/cms-store-postgres`. Custom backends implement `StorageAdapter`
directly and are verified by `@tanstack/cms-core/storage/conformance`.
