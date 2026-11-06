# CMS integration: Runtime Tables (`runtime-tables`)

Catalog row #12 (class) · [README](./README.md) · [`starters/catalog.json`](../catalog.json) · banner app: [Data](../../docs/starters/data.md)

## Summary

Tables defined at runtime. A proposed table is stored as a `schemaDefinition` document and staged for review. Once it's approved, the starter re-registers the CMS with that table as a real collection. The new collection then shows up immediately in validation, the ops/MCP surface, admin columns, and search. Forms and tables are generated from the collection metadata.

**CMS features it relies on:** `stageWrite`/`approve` for schema changes, re-running `defineCms` with dynamic `defineCollection`s, `schemaFor`, the `list_collections` agent tool, FTS search, and `DocForm`/`columnFields` from `/primitives`.

## Files

- [`starters/runtime-tables/src/cms.config.ts`](./src/cms.config.ts): `registerRuntimeTablesCms()`, `proposeRuntimeTableChange()`, `approveRuntimeTableChange()`, and `syncRuntimeTablesFromStore()`.
- [`starters/runtime-tables/src/generated-views.tsx`](./src/generated-views.tsx): `GeneratedRuntimeForm` and `GeneratedRuntimeTableView`.
- [`starters/runtime-tables/tests/seam.test.ts`](./tests/seam.test.ts): the S1/S2/S3/S6 suite.

## Features used

### Collections and fields

- `schemaDefinition` holds `tableName`, `label`, `prompt`, and `fieldsJson`. `fieldsJson` is a JSON list of `{ name, label, type }`, where type is text, number, boolean, select, or date.
- `parseRuntimeFields()` turns that list into `Field`s, and `defineCollection` builds one collection per approved row. The first field becomes the title field.

### Read paths and search

- `syncRuntimeTablesFromStore()` reads approved definitions with `queryDocumentsAs(systemContext('…', { mode: 'live' }), …)`.
- Rows in a runtime table are searchable right away through `queryDocumentSummariesAs(ctx, { search })`.

### Writes, review, and revisions

- `proposeRuntimeTableChange()` calls `stageWrite({ type: 'create', actor, instruction: prompt })`, so the table doesn't exist until approval.
- `approveRuntimeTableChange()` calls `approve()` and then re-syncs.

### Auth, roles, and access

- `auth.getUser` maps `x-cms-role` to a role and defaults to `admin`.

### Transports

- The built-in `list_collections` agent tool (via `invokeAnyOp`) and `getDocument` (HTTP) both see the new `dealTrack` collection and its fields. That's S2 propagation.

### Admin UI and UI primitives

- `GeneratedRuntimeForm` renders the runtime table's collection with `DocForm`, which generates a control per field and submits only the changed fields.
- `GeneratedRuntimeTableView` renders the title field plus `columnFields(collection.name)`.
- `schemaFor(collection)` checks that Zod validation picks up runtime fields.

## Not used, or left to the app

- **Restart.** Runtime collections live in module state. After a process restart, the app has to call `syncRuntimeTablesFromStore()` before serving.
- **Plain-language generation.** The "AI" in the flow is the caller supplying a field list. No model is called, and the prompt is stored only as `instruction`/`prompt`.
- Kanban views, relations between runtime tables, field edits or removals (only creates are proposed), and the reviewer identity (`_reviewer` is ignored) aren't implemented.
- No route mount, events or Snippets, media, hooks, or import/export.

## Where the README and code disagree

- The README lists "/ask, /agent, events & Snippets", none of which appear in the code.
- The catalog promises "list/kanban views", but only a table view exists.
- The README's "Run it" (`dev`) runs `tsx src/cms.config.ts`, which exits without serving anything.

## Docs

- [`docs/starters/data.md`](../../docs/starters/data.md): the banner app for this class.
- [`docs/schema/collections-and-fields.md`](../../docs/schema/collections-and-fields.md): runtime object and array definitions, schema helpers.
- [`docs/agents/review-queue.md`](../../docs/agents/review-queue.md) and [`docs/api/cms-core-server.md`](../../docs/api/cms-core-server.md): `stageWrite`, `approve`.
- [`docs/mcp/operations-registry.md`](../../docs/mcp/operations-registry.md): the agent tool registry.
- [`docs/api/cms-ui-react.md`](../../docs/api/cms-ui-react.md).
