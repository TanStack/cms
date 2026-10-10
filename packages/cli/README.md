# @tanstack/cms-cli

The `tanstack-cms` command: set up TanStack CMS in a TanStack Start app and
manage its content store.

```bash
pnpm add -D @tanstack/cms-cli
```

The CLI loads your app's `src/cms.config.ts` (or `--config <path>`) and the
app's `.env`, so it uses the same storage and media adapters as the app:
local SQLite, libsql/Turso, local disk, or S3/R2.

## Commands

| Command                                                              | What it does                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tanstack-cms init [--dir app] [--force]`                            | Creates `src/cms.config.ts`, adds `tanstackCms()` and `cmsVirtualRoutes()` to `vite.config.ts`, imports the config from `src/router.tsx`, and ignores `.data/`. Prints instructions for files it can't patch. `--dir` targets another app directory; `--force` overwrites an existing `cms.config.ts`.                                                                    |
| `tanstack-cms migrate [--status] [--dry-run] [--collections a,b]`    | Applies pending storage schema migrations, field indexes, and per-collection content migrations (`collection.migrations`). `--status` reports storage and content migration versions; `--dry-run` previews content migrations without writing; `--collections` restricts content migrations to the named collections. Run in deploy pipelines before starting the server. |
| `tanstack-cms seed [--force]`                                        | Writes the `defineCms({ seed })` documents. Without `--force` it does nothing once the store has content.                                                                                                                                                                                                                                                                 |
| `tanstack-cms export [--out file] [--collections a,b] [--revisions]` | Writes committed documents (and media metadata, plus revision history with `--revisions`) as JSON, to stdout by default.                                                                                                                                                                                                                                                  |
| `tanstack-cms import <file> [--mode …] [--yes]`                      | Restores an export. `merge` (default) creates or overwrites, `skip-existing` only creates, `replace` also deletes documents of the imported collections missing from the file (requires `--yes`).                                                                                                                                                                         |
| `tanstack-cms backup [--out dir]`                                    | Writes `database.sqlite` (a consistent `VACUUM INTO` snapshot; a JSON export for remote databases), every media file, and a `manifest.json` to `backups/<timestamp>/`.                                                                                                                                                                                                    |

Imports are a restore path: documents are written as-is, without hooks,
validation, reference checks, or the review queue. A file can therefore leave
relations pointing at documents that don't exist; `unique` fields are still
enforced by the SQL stores' indexes.

Global options: `--config <path>`, `--cwd <dir>`, `--help`, `--version`.

## Programmatic use

The same operations are exported from `@tanstack/cms-core/server`:
`migrateStorage`, `storageStatus`, `migrateContent`, `contentMigrationStatus`,
`seedContent`, `exportContent`, `importContent`, `parseCmsExport`, and
`backupCms`.

## License

MIT
