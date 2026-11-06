---
name: payload-to-tanstack-cms
description: Migrate a Payload CMS (v3) project to TanStack CMS 1.0 (@tanstack/cms-core + @tanstack/cms-ui-react). Use when the user asks to port/migrate/convert a Payload app, collections, access control, hooks, or content to TanStack CMS, or mentions the "Payload migration". Produces a TanStack Start app with mapped collections/blocks/access/hooks, migrated content (Lexical→markdown) loaded with `tanstack-cms import`, a parity test, and a gap report.
---

# Payload → TanStack CMS migration

Port a [Payload v3](https://payloadcms.com) project onto TanStack CMS: the
target is a TanStack Start app whose app-specific code is a
`cms.definition.ts` (the mapped schema) and a `cms.config.ts` (the runtime:
blocks, auth, server-bound access rules and hooks) plus the migrated content.
The admin UI, block editor, public renderer, drafts and review queue, media
library, HTTP API, and MCP come from `@tanstack/cms-core`,
`@tanstack/cms-api`, and `@tanstack/cms-ui-react`.

The worked reference is
[`examples/payload-before`](../../../examples/payload-before) (the source) and
[`examples/payload-after`](../../../examples/payload-after) (the result,
`MIGRATION.md`, and the parity test `src/migration.test.ts`). When in doubt,
read those, then the package source (`packages/core/src/schema.ts` for
fields, `packages/core/src/lib/access.ts` for roles and access rules).

Payload and TanStack CMS are both schema-as-TypeScript, so most of a Payload
config maps field-for-field. A migration has two halves, done in order:
**schema** (hand-mapped) then **data** (scripted). Finish with **verify** and a
**gap report**.

## 0. Prerequisites

- Node >= 22.13 (the default storage is `node:sqlite`).
- The source Payload project's code, and ideally a **running** instance so the
  data step can read its REST API. If it's a Payload + SQLite app that won't
  boot non-interactively, set the db adapter `push: false` and use
  `pnpm migrate`, and seed via `config.onInit` (a standalone `payload run`
  script exits before async work completes). See `examples/payload-before`.

## 1. Discover the source

Read `payload.config.ts` (db, editor, collections, globals, plugins,
localization) and every collection. Inventory per collection: `slug`,
`labels`, `admin.useAsTitle`, `admin.defaultColumns`, `defaultSort`, `fields`
(type, `required`, `unique`, `index`, `defaultValue`, `validate`, `access`,
`localized`, `hasMany`, `relationTo`), `upload`, `auth`, `access`, `hooks`,
`versions.drafts`, and custom `endpoints`. List every block type used by
`blocks` fields. Note globals, plugins (SEO, redirects, form builder, search,
nested docs), and custom React admin components — these drive the gap report.

## 2. Scaffold the target app

Outside this repo, start from a TanStack Start app and run
`npx tanstack-cms init` (from `@tanstack/cms-cli`): it creates
`src/cms.definition.ts` and `src/cms.config.ts`, adds `tanstackCms()` and `createRoutes(definition)` to
`vite.config.ts`, imports the config from `src/router.tsx`, and ignores
`.data/`. In this repo, copy the shape of [`examples/blog`](../../../examples/blog):

- `package.json` — deps `@tanstack/cms-core` and `@tanstack/cms-ui-react`
  (`workspace:*` in this repo; the published versions elsewhere — the UI
  package brings `@tanstack/cms-api`; add it directly only if app code imports
  it), `@tanstack/react-router`, `@tanstack/react-start`, `nitro`, `react`,
  `react-dom`; devDeps `@tanstack/cms-cli`, `vite`, `@vitejs/plugin-react`,
  `@tailwindcss/vite`, `tailwindcss`, `@tanstack/router-plugin`, `typescript`,
  node/react types, and `vitest` for the parity test. Scripts: `dev`, `build`,
  `test:types` (`tsc --noEmit`), `test:lib` (`vitest run`), `cms`
  (`tanstack-cms`), `migrate:data`. Pick a free dev port.
- `vite.config.ts` — as in `examples/blog`:
  `plugins: [tanstackCms(), tailwindcss(), tanstackStart({ router: { virtualRouteConfig: createRoutes(definition) } }), nitro(), viteReact()]`
  with `tanstackCms` from `@tanstack/cms-ui-react/vite`, `createRoutes` from
  `@tanstack/cms-ui-react/virtual-routes`, and `definition` from
  `./src/cms.definition`. Payload serves its admin at `/admin`; keep that URL
  with `defineCmsDefinition({ admin: { basePath: '/admin' } })`, which
  `createRoutes` mounts the admin under (set it once, in the definition).
- `vitest.config.ts` — a plain `defineConfig({ test: { environment: 'node', include: ['src/**/*.test.ts'] } })`
  from `vitest/config`, so tests don't load the Start/Nitro plugins.
- `tsconfig.json` — `{ "extends": "../../tsconfig.base.json", "include": ["src/**/*.ts","src/**/*.tsx"] }`.
- `src/router.tsx` — `import './cms.config'` (side effect: registers the
  model) then build the router from `./routeTree.gen` (generated on first
  `dev`/`build`).

## 3. Map the schema → `src/cms.definition.ts`

Write `cms.definition.ts` calling `defineCmsDefinition({ collections, admin })`,
importing only from `@tanstack/cms-core/definition` (`defineCollection`,
`redirectsCollection`, …): Vite config and client code load this file, and
`pnpm test:definitions` fails if it reaches React, Start, server code, or the `@tanstack/cms-core` root.
Then write `cms.config.ts` calling
`defineCms(definition, { blockTypes, auth, seed, collections, … })` and
register the definition's type
(`declare module '@tanstack/cms-core' { interface Register { cms: typeof definition } }`).
The runtime `collections` is an object keyed by collection name that attaches
`hooks`, `access`, and `storage` to the definition's collections:
`collections: { post: { hooks: { afterChange }, access: { read } } }`. Put a
hook or access predicate there when it needs server code (store reads,
a database, secrets); role arrays and pure predicates can stay on the
collection. A small app may keep one file (`defineCms({ collections, … })`).
`cms.config.ts` is imported on the client too: read secrets lazily inside
functions (AI adapter factories, `webhooks[].secret: () => process.env.X`).

**Collections.** Each Payload collection → a core `Collection`:

| Payload collection option            | core                                                                  | Notes                                                                                      |
| ------------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `slug`                               | collection `name`                                                     | singular names (`page`, `post`) match the built-in `/p/$id` and `/post/$id` routes         |
| `labels.plural`                      | `label`                                                               |                                                                                            |
| `admin.useAsTitle`                   | `titleField`                                                          |                                                                                            |
| (content roles)                      | `imageField`, `summaryField`, `bylineField`, `bodyField`, `dateField` | what SEO tags, post cards, and the on-page editor read, e.g. `summaryField: 'excerpt'`     |
| `admin.defaultColumns`               | `admin.columns`                                                       | field names after the title column (scalar fields only)                                    |
| `defaultSort: '-field'`              | `admin.defaultSort: { field, dir: 'desc' }`                           |                                                                                            |
| `access.{read,create,update,delete}` | `access.{read,create,update,delete}` (+ `publish`, `write`)           | see **Access** below                                                                       |
| `hooks.*`                            | `hooks.*`                                                             | see **Hooks** below                                                                        |
| `versions.drafts`                    | built in                                                              | saving a published doc stores a draft; `_status` → `published`; every commit is a revision |
| `versions.drafts.schedulePublish`    | `publishAt` / `unpublishAt` system fields                             |                                                                                            |
| `upload: true` (media)               | no collection — the media library + `image` fields                    | images are `/api/media/<id>` URL strings                                                   |
| `auth: true` (users)                 | `defineCms({ auth: { getUser } })` + roles                            | users are not a content collection; see **Auth**                                           |
| globals                              | a collection with `isSingleton: true` (`readSingleton`)               | or `theme` for pure branding                                                               |
| (public URL)                         | `path: (doc, id) => string`                                           | feeds `/sitemap.xml` and "View" links                                                      |

**Field types** (Payload → core `type`):

| Payload                                       | core `type`                         | Notes                                                                           |
| --------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------- |
| `text`                                        | `text`                              |                                                                                 |
| `textarea`                                    | `textarea`                          |                                                                                 |
| `email`                                       | `email`                             | format-validated                                                                |
| `number`                                      | `number`                            | `min`/`max` carry over                                                          |
| `checkbox`                                    | `boolean`                           |                                                                                 |
| `select`, `radio`                             | `select` with `options`             | `{ label, value }` options carry over as-is                                     |
| `select` with `hasMany`                       | `multiselect` with `options`        |                                                                                 |
| `date`                                        | `datetime` (or `date` for day-only) | Payload stores ISO datetimes                                                    |
| `code`                                        | `textarea`                          | or a `code` block inside `blocks`                                               |
| `json`                                        | `json`                              |                                                                                 |
| `point`                                       | `json` or a `group` of two numbers  | no geo queries                                                                  |
| `upload` (`relationTo: 'media'`)              | `image`                             | stores the media URL string                                                     |
| `relationship` (one target)                   | `relation` + `collection`           | stores the target id                                                            |
| `relationship` with `hasMany`                 | `relation` + `many: true`           | array of ids; `populateRelations` / `populate: true` resolves them              |
| `relationship` polymorphic (`relationTo: []`) | —                                   | split into one `relation` per target, or `json` — gap report                    |
| `richText` (Lexical), flat                    | `richtext` (or `markdown`)          | both store Markdown; see §5                                                     |
| `richText` (Lexical), in a block              | `richText` block `markdown`         | see §5                                                                          |
| `blocks`                                      | `blocks`                            | map each block type → core block (below); keep blocks one level deep            |
| `group`                                       | `group` with `fields`               | nested object                                                                   |
| `array`                                       | `array` with `fields`               | list of nested objects; `minRows`/`maxRows` → `min`/`max`                       |
| `tabs` (named)                                | `group` per tab                     | unnamed tabs, `row`, `collapsible` are layout only → flatten their fields       |
| a text slug (`/about` paths)                  | `text` + `unique: true`             | use `slug` only for kebab-case values (it validates the format)                 |
| `join`, `ui`                                  | —                                   | `join` is a computed reverse lookup: `queryDocumentsAs(ctx, { where })` instead |

**Field options:** `required` → `required: true`; `unique` → `unique: true`;
`index` → `index: true`; `defaultValue` → `defaultValue`; `admin.description` →
`description`; `minLength`/`maxLength`/`min`/`max`/`minRows`/`maxRows` →
`min`/`max`; `validate` → `validate` (core signature
`(value, { doc, id, collection }) => string | void`, or a Standard Schema such
as zod); field `access.read` → `access.read`, field `access.create`/`update`
→ `access.write`. Field-level `hooks` → move the logic into collection hooks.
`localized` has no field-level equivalent (see gap report).

**Access.** `collection.access` rules are a role array (`['editor', 'admin']`)
or a predicate `({ session, doc }) => boolean`, so most Payload access
functions port directly: `({ req: { user } }) => Boolean(user)` becomes
`({ session }) => session.isAuthenticated`, a role check becomes a role array.
Rules **narrow** the role's permissions (`viewer`/`author`/`editor`/`admin`, or
custom `defineCms({ roles })`); they cannot grant more than the role has, and
they must return a boolean (Payload `Where`-query results don't port).
Published documents are always publicly readable, so Payload's common
`read: () => true` needs no rule; `access.read` governs drafts and admin
reads. Public writes (`create: () => true` for form submissions) belong in an
app server function that calls `commitDocument` from
`@tanstack/cms-core/server`, not in `collection.access`.

**Hooks.** Core hooks are a pre-commit consultation; anything after the
commit is an event. Payload `beforeValidate` → `preValidate`, `beforeChange`
→ `postValidate`, `beforeDelete` → `preDelete`, `afterRead` → `postRead`; all
may be async. Payload `afterChange` / `afterDelete` → a durable
`defineEventHandler` on `document.created` / `document.updated` /
`document.deleted` in `defineCms({ eventHandlers })` (core's own
`afterChange` / `afterDelete` hooks are deprecated). Arguments differ:
Payload `{ data, originalDoc, req, operation }` → core
`{ doc, id, operation, actor }` (`preValidate` / `postValidate`),
`{ doc, id }` (`postRead`), `{ id, actor }` (`preDelete`). Return the
transformed doc from `preValidate` / `postValidate` / `postRead`; throw to
abort a write. Keep hooks under about 50ms. Replace `req.payload.find(…)` with
`queryDocuments`/`readDocumentAs` from `@tanstack/cms-core/server`, and attach
those hooks in the runtime config
(`defineCms(definition, { collections: { post: { hooks } } })`). Hooks that
only fan out to other systems (cache purges, search indexing) usually become
`defineCms({ webhooks })` instead. No equivalent: `beforeOperation`,
`afterOperation`, `beforeRead`, `afterError`, auth hooks.

**Auth.** Payload's `users` collection becomes
`auth: { getUser: async ({ request }) => ({ id, name, role }) | null }` backed
by your identity provider (Better Auth, Clerk, Auth.js, …). Map a Payload
`roles` field onto `role` (built-in or custom). `createMockAuth()` from
`@tanstack/cms-ui-react` is a demo persona switcher. Without `auth`, every
request is a local admin outside production only; in production the admin
is disabled until `auth` is configured. Password hashes don't migrate.

**Plugins.** `@payloadcms/plugin-seo` → `seoField()`; `plugin-redirects` →
`redirectsCollection()` (followed by the catch-all route); `plugin-search` →
built-in full-text search; `@payloadcms/storage-s3` → `s3Media()` from
`@tanstack/cms-media-s3`; `db-sqlite`/Turso → default `sqliteStorage()` or
`libsqlStorage()` from `@tanstack/cms-store-libsql`.

**Blocks.** Each Payload block (`blockType`) → `defineBlock({ type, label, fields })`
with fields mapped by the same table. A block's Lexical `content` usually
becomes the `richText` block's `markdown` field. The renderer in
`@tanstack/cms-ui-react` has built-in components for `hero`, `richText`,
`image`, `cta`, `callout`, `code`, `columns`, and `embed`; any other block
type renders with the generic field renderer, or add a custom one to the
app's renderers module (`defineRenderers({ blocks })`, named by
`createRoutes(definition, { renderers })`).

## 4. Migrate the data

Copy `scripts/lexical-to-markdown.mjs` and `scripts/migrate-data.mjs` from
this skill into the target app's `scripts/`. Edit the `CONFIG` block in
`migrate-data.mjs` to match the source collections (it mirrors the §3
mapping: `kind` ∈ `scalar | image | markdown | blocks | relation | group | array`).
With the Payload app running:

```bash
node scripts/migrate-data.mjs http://localhost:<payload-port> --export cms-export.json
npx tanstack-cms import cms-export.json            # merge (default)
npx tanstack-cms import cms-export.json --mode replace --yes   # re-runs: also drop docs removed at the source
```

The script always writes `src/seed-data.ts` (exporting `seedDocuments`) and,
with `--export`, a CMS export (`format: 'tanstack-cms-export'`, `version: 1`,
`documents: [{ collection, id, doc }]` — see `CMS_EXPORT_FORMAT` and
`parseCmsExport` in `packages/core/src/server/transfer.ts`). Two ways to load
it:

- **`tanstack-cms import`** (recommended for real content): writes into the
  configured storage (local SQLite, Turso, …) with a revision per document,
  and keeps the content out of the client bundle. Imports are a restore
  path — no hooks, validation, or review queue — so validate first (§6).
  `--mode skip-existing` only creates missing docs.
- **`defineCms({ seed: { documents: seedDocuments } })`**: written when the
  store is empty, or on demand with `tanstack-cms seed [--force]`. Good for
  examples, demos, and fixtures (the worked example ships this way); the seed
  is part of `cms.config.ts`, which the router also loads in the browser.

Document id choice matters: pages key off slug (root `/` → `home`); other
collections slugify the title. Keep ids stable so re-runs update instead of
duplicating. Relations store target ids, so migrate the targets with the same
id scheme.

Media: the script maps a resolved upload to its `.url`. To retire the Payload
server, upload the files into the media store (`POST /api/media`, or copy
into the configured `localMedia`/`s3Media` storage) and rewrite the URLs to
`/api/media/<id>`.

## 5. Lexical → Markdown

`scripts/lexical-to-markdown.mjs` exports `lexicalToMarkdown(state)` and
`lexicalToBlocks(state)`. It handles paragraph, heading, quote, list
(ordered/unordered, nested), horizontal rule, linebreak, tables (GFM),
code (fenced), uploads (Markdown images), inline bold/italic/strikethrough/
code and links, and Payload block nodes (`banner`/`callout` → callout,
`code`, `mediaBlock`/`image`, `columns`, `cta`). `lexicalToBlocks` splits a
document into typed core blocks instead of one Markdown string. It is lossy
by design and degrades unknown nodes to their text; extend the walker for
custom nodes and list what isn't converted in the gap report. Self-test:
`node scripts/lexical-to-markdown.mjs`.

## 6. Verify

- `pnpm install` (links the app), then `pnpm --filter <app> test:types` and
  `pnpm --filter <app> build`.
- **Parity test** (`src/migration.test.ts`, run by `test:lib`; copy the one in
  `examples/payload-after`). With a temp `dataDir`, it imports the app's
  `cms.config`, then asserts: every migrated document passes
  `schemaFor(collection)` from `@tanstack/cms-core`; per-collection counts and
  `published` counts equal the source (hardcode them with a comment naming
  where they came from, e.g. the Payload REST `totalDocs`); key fields
  survived (titles, slugs, a Lexical-converted body); and loading through the
  engine works (`seedContent({ force: true })` or `parseCmsExport` +
  `importContent` from `@tanstack/cms-core/server`, then `queryDocuments` /
  `readDocumentAs`, with `populate: true` for relations). `closeStore()` after
  each test.
- Live check: `pnpm --filter <app> dev`, then
  `curl -X POST localhost:<port>/api/cms/v1/ops/listDocumentSummaries -H 'content-type: application/json' -d '{"collection":"post","status":"all"}'`
  (dev without `auth` runs as a local admin) and compare `total` with the
  Payload REST API; open the admin (`/admin/content`), a page at `/p/<id>`,
  and `/sitemap.xml`. `npx tanstack-cms export --collections page,post` is a
  quick way to diff the stored content.
- Report counts, not just "done".

## 7. Gap report → `MIGRATION.md`

Write `MIGRATION.md` in the target app with the collection, field, block,
access, and hook mappings you actually used, the Lexical coverage, how the
content was loaded, and a **gap report** of everything needing human
judgment. Check at least:

- **Users and passwords** — identity moves to `auth.getUser`; password
  hashes and Payload API keys don't migrate (mint new `tscms_` API keys in
  Settings).
- **Field-level localization** (`localized: true`) — TanStack CMS localizes
  whole documents (`locale`, `translationOf`), not individual fields.
- **Polymorphic relationships, `join` fields, nested blocks-in-blocks** —
  how each was split, flattened, or deferred.
- **Access functions returning `Where` queries**, and public-write access.
- **Unported hooks** (`beforeOperation`, `afterError`, auth hooks) and custom
  `endpoints` (re-home as TanStack Start server functions/routes) and
  GraphQL consumers (the API is REST + OpenAPI at `/api/cms/v1` and the typed
  `@tanstack/cms-client`).
- **Media bytes** — uploads migrate as URLs until re-homed.
- **Richer Lexical** — node types not converted.
- **Custom admin components** — Payload React field/view overrides don't
  carry over automatically; rebuild custom field inputs in the app's renderers
  module (`defineRenderers({ inputs, fieldTypes })`, a field picks one with
  `input: '<name>'`), and custom views or hooks with routes or
  `definePlugin({ definition, runtime })` (collections and routes in
  `definition`, ops and event handlers in `runtime`).
- **Databases** — Postgres/MongoDB adapters have no built-in equivalent
  (SQLite and libSQL/Turso ship; custom `StorageAdapter`s are possible).

Report honestly: if something was dropped or stubbed, say so here rather than
letting "migrated" imply completeness.
