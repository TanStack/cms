---
title: "CLI (tanstack-cms)"
id: api-cli
order: 8
description: "Reference for the tanstack-cms command from @tanstack/cms-cli: init, migrate, seed, export, import, and backup, with every option, config discovery, .env loading, exit codes, and programmatic use."
keywords:
  - tanstack cms
  - cli
  - "@tanstack/cms-cli"
  - tanstack-cms init
  - migrate
  - seed
  - export
  - import
  - backup
---

`@tanstack/cms-cli` provides the `tanstack-cms` command. It adds the CMS to a TanStack Start app and runs maintenance against your configured storage and media adapters: migrations, seeding, export, import, and backups. It loads your `cms.config.ts` the way the app does, so it works with embedded PGlite, a Postgres server, S3, or any custom adapter.

```bash
pnpm add -D @tanstack/cms-cli
pnpm tanstack-cms --help
```

It requires Node.js 22.13 or later.

```
tanstack-cms <command> [options]
```

---

## Global options

| Option | Description |
| --- | --- |
| `--config <path>` | CMS config file, relative to the working directory. Default: discovered (see [Config discovery](#config-discovery)). |
| `--cwd <dir>` | Run as if started in `<dir>`. |
| `-h`, `--help` | Show help. |
| `-v`, `--version` | Print the CLI version. |

---

## Commands

### `init`

```bash
tanstack-cms init [--dir <dir>] [--force]
```

Adds TanStack CMS to an existing TanStack Start app:

- **Config**: writes `src/cms.definition.ts` (a `post` collection, importing only `@tanstack/cms-core/definition`) and `src/cms.config.ts` (`defineCms(definition, { … })` with a seed post and the `Register` augmentation for end-to-end types), or both in the app root when there is no `src` directory. If either file exists, both are kept unless `--force` is passed.
- **Vite**: in `vite.config.ts`, `.mts`, or `.js`, replaces a plain `tanstackStart()` call with `tanstackCms()` plus `tanstackStart({ router: { virtualRouteConfig: createRoutes(definition) } })` and adds the imports (`definition` from `./src/cms.definition`). A config that already passes options to `tanstackStart` is left alone and the snippet is printed instead.
- **Router**: adds `import './cms.config'` to `router.tsx` / `router.ts`, so the content model is registered before any loader or server function runs.
- **`.gitignore`**: adds `.data/` (the default embedded Postgres data directory and uploads).

It then prints the install command for `@tanstack/cms-core`, `@tanstack/cms-api`, and `@tanstack/cms-ui-react`.

| Option | Description |
| --- | --- |
| `--dir <dir>` | App directory. Default: the working directory. |
| `--force` | Overwrite an existing `cms.definition.ts` and `cms.config.ts`. |

### `migrate`

```bash
tanstack-cms migrate [--status] [--dry-run] [--collections post,page]
```

Applies pending storage schema migrations and field indexes, then persists [content migrations](../schema/collections-and-fields#content-migrations), without seeding. Storage also migrates automatically on first use, and older documents are upgraded on read; run this in a deploy step to migrate ahead of traffic.

| Option | Description |
| --- | --- |
| `--status` | Print the storage schema version and each collection's content version without changing anything. |
| `--dry-run` | Run content migrations and validate the results without writing (storage schema migrations are skipped). |
| `--collections <list>` | Comma-separated collections to content-migrate. Default: all with `migrations`. |

```
postgres: schema v3 of v4 (1 pending)
post: content v0 of v2 (12 document(s) to migrate)
  v1 Rename headline to title
  v2
```

A content migration that produces a document failing validation rolls back that collection and names the documents. Back up first (`tanstack-cms backup`).

### `seed`

```bash
tanstack-cms seed [--force]
```

Writes the `defineCms({ seed })` documents. Without `--force` nothing is written once the store has been seeded and has content.

| Option | Description |
| --- | --- |
| `--force` | Re-apply the seed: seed documents overwrite their stored versions. Other documents are untouched. |

### `export`

```bash
tanstack-cms export [--out <file>] [--collections <a,b>] [--revisions]
```

Exports committed documents and media metadata as a portable JSON file (`format: "tanstack-cms-export"`, `version: 1`). Media bytes are not included; use `backup` for those.

| Option | Description |
| --- | --- |
| `-o`, `--out <file>` | Output file (parent directories are created). Default, or `-`: standard output. |
| `--collections <list>` | Comma-separated collection names. Default: all. |
| `--revisions` | Include revision history. |

### `import`

```bash
tanstack-cms import <file> [--mode merge|skip-existing|replace] [--yes]
```

Imports an export file. Documents are written as-is: no hooks, validation, reference checks, or review queue, so relations in the file may point at documents that don't exist. `unique` fields are still enforced by the SQL stores' indexes, and a violation aborts the whole import. Each document is an `import` action of its collection's document state strategy, as actor `import`: it is audited and emits `import.document`, and the import emits `import.completed` (not `document.*`, so a restore doesn't refire publication side effects). A strategy that refuses one document aborts the whole import.

| Option | Description |
| --- | --- |
| `--mode merge` | Default. Create or overwrite each document in the file. |
| `--mode skip-existing` | Only create documents that don't exist. |
| `--mode replace` | Also delete documents of the imported collections that aren't in the file. Requires `--yes`. |
| `-y`, `--yes` | Confirm `--mode replace`. |

```
Imported: 12 created, 3 updated, 0 skipped, 0 deleted, 0 revision(s), 4 media record(s).
```

### `backup`

```bash
tanstack-cms backup [--out <dir>]
```

Writes a restorable snapshot: `content.json` (a full export with revisions) when the storage adapter cannot snapshot itself; every media file under `media/`; and a manifest. For Postgres, use `pg_dump` and your provider's point-in-time recovery for database-level backups.

| Option | Description |
| --- | --- |
| `-o`, `--out <dir>` | Backup directory. Default: `backups/<ISO timestamp>`. |

### `atproto`

```bash
tanstack-cms atproto connect
tanstack-cms atproto pull (--handle <h> | --did <did>) [--collection <name>] [--mode repo|feed] [--max <n>] [--out <dir>]
tanstack-cms atproto publish <collection> <id>
tanstack-cms atproto sync (--handle <h> | --did <did>) [--since <iso>] [--max <n>] [--out <dir>]
```

Drives the [Bluesky (AT Protocol) connector](../connectors/bluesky) from the command line. Needs `@tanstack/cms-connect-atproto` and `@atproto/api` installed. Reading public data works anonymously; publishing needs `ATP_IDENTIFIER` and `ATP_APP_PASSWORD`.

| Subcommand | What it does |
| --- | --- |
| `connect` | Verifies credentials and prints the connected handle, or reports anonymous read-only. |
| `pull` | Backfills an actor's posts, writes `atp-ir.jsonl` and `atp-documents.json`, and prints the `import` command to load them. |
| `publish <collection> <id>` | Posts one published document to Bluesky now (threading on, link base from `ATP_LINK_BASE`) and prints the `at://` URI. |
| `sync` | Runs one incremental pull since `--since`, writing the same files as `pull`. |

| Option | Description |
| --- | --- |
| `--handle <h>` | Actor handle, for example `alice.bsky.social`. |
| `--did <did>` | Actor DID (wins over `--handle`). |
| `--collection <name>` | Target collection name for the written documents. Default: `atproto_posts`. |
| `--mode repo\|feed` | `pull` source: the actor's own records (`repo`, default) or their profile feed (`feed`). |
| `--since <iso>` | `sync` lower bound, an ISO timestamp. |
| `--max <n>` | Cap the number of records fetched. |
| `-o`, `--out <dir>` | Directory for the written files. Default: the working directory. |

```bash
tanstack-cms atproto pull --handle alice.bsky.social --collection atproto_posts
tanstack-cms import atp-documents.json
```

---

## Config discovery

Without `--config`, the CLI uses the first file that exists in the working directory:

1. `src/cms.config.ts`
2. `src/cms.config.tsx`
3. `src/cms.config.js`
4. `cms.config.ts`
5. `cms.config.js`
6. `app/cms.config.ts`

The file is loaded with [jiti](https://github.com/unjs/jiti) (TypeScript and JSX, no build step) for its `defineCms()` side effect, and the commands then run through the app's own installed `@tanstack/cms-core/server`. The config should only import what it needs to define the CMS; avoid importing browser-only code from it.

### Environment

Before loading the config, `migrate`, `seed`, `export`, `import`, and `backup` load `.env` from the working directory, if present. Variables already set in the environment win. `init` doesn't load `.env`.

```bash
DATABASE_URL=postgres://user:pass@host/db tanstack-cms backup --out backups/prod
```

---

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success, `--help`, or `--version`. |
| `1` | The config couldn't be loaded or the command failed (the error is printed). |
| `2` | Usage error: unknown option, no command, unknown command, `import` without a file, or an invalid `--mode`. |

The storage connection is closed when a command finishes, whether it succeeded or failed.

---

## Programmatic use

```ts
function main(argv: Array<string>, io?: Io): Promise<number> // returns the exit code

interface Io {
  log: (message: string) => void
  error: (message: string) => void
}
```

`main` runs the CLI with an argument list (without the `node` and script entries) and resolves to the exit code instead of exiting. Pass an `Io` to capture output; `export` without `--out` still writes the JSON to standard output.

```ts validate=type
import { main } from '@tanstack/cms-cli'

const lines: Array<string> = []
const code = await main(['migrate', '--status', '--cwd', 'apps/site'], {
  log: (m) => lines.push(m),
  error: (m) => lines.push(`error: ${m}`),
})
if (code !== 0) throw new Error(lines.join('\n'))
```

The building blocks are exported too:

| Export | Description |
| --- | --- |
| `init(options: { dir: string; force?: boolean }, io: Io)` | The `init` command. Returns `{ created, patched, manual }` file lists. |
| `patchViteConfig(source: string)` | The Vite config rewrite: the patched source, unchanged source when already set up, or `null` when it can't patch safely. |
| `patchRouter(source: string, importPath: string)` | Adds the side-effect config import to a router module. |
| `findConfig(cwd: string, explicit?: string)` | Resolves the config file path, or throws listing the candidates. |
| `loadCms(cwd: string, configPath?: string)` | Loads `.env` and the config, then returns `{ core, configFile }`, where `core` is the app's `@tanstack/cms-core/server` module. Call `core.closeStore()` when done. |
| `Io` | The output interface. |

```ts validate=type
import { loadCms } from '@tanstack/cms-cli'

const { core } = await loadCms(process.cwd())
try {
  const { total } = await core.listAs(core.publicContext(), { collection: 'post', limit: 1, populate: false })
  console.log(`${total} published posts`)
} finally {
  await core.closeStore()
}
```
