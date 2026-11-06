---
name: emdash-to-tanstack-cms
description: Migrate an EmDash CMS site to TanStack CMS 1.0 (@tanstack/cms-core + @tanstack/cms-ui-react). Use when the user asks to port/migrate/convert an EmDash (Cloudflare's Astro-native CMS) site, its collections, taxonomies, bylines, or content to TanStack CMS, or mentions the "EmDash migration" or Portable Text. Produces a TanStack Start app with mapped collections/blocks, taxonomies as multiselect fields, bylines as an author collection, migrated content (Portable Text → markdown) loaded with `tanstack-cms import`, a parity test, and a gap report.
---

# EmDash → TanStack CMS migration

Port an [EmDash](https://emdashcms.com) site onto TanStack CMS: the target is a
TanStack Start app whose app-specific code is a `cms.definition.ts` (the
mapped schema) and a `cms.config.ts` (blocks, seed, theme) plus the migrated
content. The admin UI, block editor, public renderer,
drafts, revisions, scheduling, review queue, search, HTTP API, and MCP/WebMCP
come from `@tanstack/cms-core`, `@tanstack/cms-api`, and
`@tanstack/cms-ui-react`.

[EmDash](https://github.com/emdash-cms/emdash) is Cloudflare's open-source,
Astro-native, agent-ready TypeScript CMS. It stores content in SQL (SQLite /
libSQL / D1 / Postgres) and rich text as **Portable Text** (structured JSON).

The worked reference is
[`examples/emdash-before`](../../../examples/emdash-before) (a real EmDash blog,
scaffolded by `npm create emdash`) and
[`examples/emdash-after`](../../../examples/emdash-after) (the result,
`MIGRATION.md`, and the parity test `src/migration.test.ts`). When in doubt,
read those.

## Where this sits among the migrations

- Like the [Payload migration](../payload-to-tanstack-cms/SKILL.md), rich text is
  a **structured tree, not Markdown** — EmDash's Portable Text is the analogue of
  Payload's Lexical, so the heart of the port is a Portable Text → Markdown
  converter.
- Like the [Starlight migration](../astro-starlight-to-tanstack-cms/SKILL.md), the
  source is read **off disk, not from a live server**: EmDash's content REST API
  requires auth, but its `seed/seed.json` is the canonical, auth-free, reproducible
  export of the whole site (schema + content). Read that file.

A migration has two halves, done in this order: **schema** (hand-mapped) then
**data** (scripted). Finish with **verify** and a **gap report**.

## 0. Prerequisites

- Node >= 22.13 (the default storage is `node:sqlite`).
- The EmDash source's `seed/seed.json` (its schema + content). You do **not** need
  to run EmDash. If you only have a live instance and no seed file, export one with
  EmDash's own CLI, or read the authenticated REST API
  (`GET /_emdash/api/content/{collection}`) with a token and adapt the migrator's
  input accordingly.

## 1. Discover the source

Read `seed/seed.json` (and `package.json`'s `emdash` block). Inventory:

- **`collections[]`** — each `slug`, `label`, `fields[]` (each field's `slug`,
  `type`, `required`), and `supports` (`drafts`, `revisions`, `scheduling`,
  `search`, `seo`, `preview`).
- **`content`** — a map of `collectionSlug → entries[]`; each entry is
  `{ id, slug, status, data: { ...fields }, taxonomies?, bylines? }`.
- **`taxonomies`** — each `name`, whether it's `hierarchical`, and its `terms`
  (`slug`, `label`, `parent`).
- **`bylines`** — site-level credit records (`id`, `slug`, `displayName`,
  `isGuest`) referenced from entries' `bylines`.
- **`menus`, `widgetAreas`, `sections`, `settings`** — site chrome; note them
  for the gap report.
- Which fields are `portableText` (the rich-text conversion) and which are
  `image` (media refs).

## 2. Scaffold the target app

Outside this repo, start from a TanStack Start app and run
`npx tanstack-cms init` (from `@tanstack/cms-cli`). In this repo, copy the
shape of [`examples/blog`](../../../examples/blog) (same as the other
migration skills' §2):

- `package.json` — deps `@tanstack/cms-core` and `@tanstack/cms-ui-react`
  (`workspace:*` here, the published versions elsewhere; the UI package brings
  `@tanstack/cms-api`), `@tanstack/react-router`, `@tanstack/react-start`,
  `nitro`, `react`, `react-dom`; devDeps `@tanstack/cms-cli`, `vite`,
  `@vitejs/plugin-react`, `@tailwindcss/vite`, `tailwindcss`,
  `@tanstack/router-plugin`, `typescript`, node/react types, `vitest`.
  Scripts: `dev`, `build`, `test:types`, `test:lib` (`vitest run`),
  `migrate:data`. Pick a free dev port.
- `vite.config.ts` — `plugins: [tanstackCms(), tailwindcss(), tanstackStart({ router: { virtualRouteConfig: createRoutes(definition) } }), nitro(), viteReact()]`
  with `tanstackCms` from `@tanstack/cms-ui-react/vite`, `createRoutes` from
  `@tanstack/cms-ui-react/virtual-routes`, and `definition` from
  `./src/cms.definition` (the only app module the Vite config imports).
- `vitest.config.ts` — plain `defineConfig({ test: { environment: 'node', include: ['src/**/*.test.ts'] } })`
  from `vitest/config`.
- `tsconfig.json` — `{ "extends": "../../tsconfig.base.json", "include": ["src/**/*.ts","src/**/*.tsx"] }`.
- `src/router.tsx` — `import './cms.config'` then build the router from
  `./routeTree.gen` (generated on first `dev`/`build`).

Keep the real EmDash source app **out of the pnpm workspace** (it's an external
npm project with a large dependency tree) — see `examples/emdash-before` and the
`!examples/emdash-before` line in the root `pnpm-workspace.yaml`.

## 3. Map the schema → `src/cms.definition.ts`

Write `cms.definition.ts` calling `defineCmsDefinition({ collections })`,
importing only from `@tanstack/cms-core/definition` (`defineCollection`,
`redirectsCollection`, …): Vite config and client code load this file, and
`pnpm test:definitions` fails if it reaches React, Start, server code, or the `@tanstack/cms-core` root.
Then write `cms.config.ts` calling
`defineCms(definition, { blockTypes, seed, theme, … })`. Hooks and access
rules that need server code attach there by collection name
(`collections: { post: { hooks, access } }`). A small app may keep one file
(`defineCms({ collections, … })`).

**Collections.** Each EmDash collection → a core `Collection`. Name the
public page collection **`page` with a `blocks` field** and the blog
collection **`post`**: the built-in public routes (`/p/$id`, `/post/$id`) and
the on-page editor are wired to those conventions. Add a `path` (returning
`/p/<id>` or `/post/<id>`) so the sitemap lists them, and `admin.columns` for
the list view.

Declare the collection's **roles** explicitly on `post`: `imageField`, `summaryField`,
`bylineField`, `bodyField`, and `dateField` name the fields the public routes'
SEO tags (`cmsHead`), the home page's post cards, and the on-page editor read.
For a migrated post that's `imageField: 'hero'`, `summaryField: 'excerpt'`,
`bylineField: 'author'`, and `bodyField: 'body'`.

| EmDash                       | core                                                    | Notes                                                     |
| ---------------------------- | ------------------------------------------------------- | --------------------------------------------------------- |
| collection `slug` / `label`  | collection `name` / `label`                             | singular names (`page`, `post`)                           |
| entry `status`               | `published` boolean                                     | `published = status === 'published'`                      |
| entry `slug`                 | `slug` field, `type: 'slug'`, `unique: true`            | EmDash slugs are kebab-case, so the `slug` type validates |
| `supports: drafts`           | built in                                                | saving a published doc stores a draft                     |
| `supports: revisions`        | built in                                                | every commit is a revision                                |
| `supports: scheduling`       | `publishAt` / `unpublishAt` system fields               |                                                           |
| `supports: search`           | built in                                                | full-text search in the admin, API, and MCP               |
| `supports: seo`              | `seoField()`                                            | add per collection; `/sitemap.xml` comes from `path`      |
| `taxonomies` (flat)          | `multiselect` with the terms as `options`               | e.g. post `tags`                                          |
| `taxonomies` (hierarchical)  | `multiselect` (flattened), or a collection + `relation` | the hierarchy is lost in a multiselect                    |
| `bylines`                    | an `author` collection + `relation` with `many: true`   | keep a plain-text `author` credit for the post page       |
| `settings.title` / `tagline` | `defineCms({ theme })` / app code                       |                                                           |

**Field types** (EmDash → core):

| EmDash `type`             | core `type`                  | Notes                                                   |
| ------------------------- | ---------------------------- | ------------------------------------------------------- |
| `string`                  | `text`                       | `required` carries over                                 |
| `text`                    | `textarea`                   |                                                         |
| `slug`                    | `slug`                       | validated kebab-case                                    |
| `url`                     | `url`                        |                                                         |
| `number`, `integer`       | `number`                     |                                                         |
| `boolean`                 | `boolean`                    |                                                         |
| `datetime`                | `datetime`                   | ISO string                                              |
| `select`                  | `select` with `options`      |                                                         |
| `multiSelect`             | `multiselect` with `options` |                                                         |
| `json`                    | `json`                       |                                                         |
| `image`, `file`           | `image`                      | media ref (`$media.url` / `asset.url`) → URL string     |
| `reference`               | `relation` + `collection`    | `many: true` for lists                                  |
| `repeater`                | `array` with `fields`        |                                                         |
| `blocks`                  | `blocks`                     | one core `defineBlock` per block type                   |
| `portableText`, flat      | `richtext` (or `markdown`)   | e.g. `posts.content` → `body`; both store Markdown (§5) |
| `portableText`, page body | `richText` block `markdown`  | inside `blocks` (§5)                                    |

The renderer has built-in components for `hero`, `richText`, `image`, `cta`,
`callout`, `code`, `columns`, and `embed`; other block types use the generic
renderer or a custom one in the app's renderers module
(`defineRenderers({ blocks })`, named by `createRoutes(definition, { renderers })`).

## 4. Migrate the data

Copy `scripts/portable-text-to-markdown.mjs` and `scripts/migrate-emdash.mjs` from
this skill into the target app's `scripts/`. Edit the `CONFIG` block in
`migrate-emdash.mjs` to match the source collections (`kind` ∈
`scalar | image | markdown | blocks | status | taxonomy | bylines | byline-names`;
synthetic `__slug`/`__status` read the entry envelope) and `BYLINE_TARGET`
(the author collection, or `null`). Then:

```bash
node scripts/migrate-emdash.mjs ../<name>-before/seed/seed.json --export cms-export.json
npx tanstack-cms import cms-export.json
```

It writes `src/seed-data.ts` (exporting `seedDocuments`) and, with `--export`,
a CMS export (`format: 'tanstack-cms-export'`, `version: 1`; see
`parseCmsExport` in `packages/core/src/server/transfer.ts`). It also prints
the taxonomy terms — paste them into the `multiselect` `options`, since a
value outside the options fails validation. Load the content either way:

- **`tanstack-cms import <file>`** (recommended for real sites): writes into
  the configured storage with a revision per document and keeps the content
  out of the client bundle. Imports skip hooks and validation, so run the
  parity test first. `--mode replace --yes` makes re-runs exact;
  `--mode skip-existing` only adds missing docs.
- **`defineCms({ seed: { documents: seedDocuments } })`**: written when the
  store is empty (or by `tanstack-cms seed [--force]`). The worked example
  ships this way so it runs with zero setup.

Document id choice: the migrator keys each doc off the EmDash entry `slug`
(stable, human-readable), and authors off the byline slug. Keep it stable so
re-runs don't duplicate and relations keep resolving.

## 5. Portable Text → Markdown

`scripts/portable-text-to-markdown.mjs` (shipped here) is the reusable converter —
the EmDash counterpart to the Payload skill's Lexical walker. It handles:

- **blocks** (`_type:"block"`): `style` normal / `h1`–`h6` / `blockquote`;
  `listItem` bullet|number with `level` (nested lists); `children` spans.
- **spans**: `marks` as decorators (`strong`→`**`, `em`→`*`, `code`→`` ` ``,
  `strike-through`→`~~`; `underline` has no Markdown form → left as text) and
  annotation `_key`s resolved against the block's `markDefs` (`link`→`[text](href)`).
- **image / code / gallery / table / callout / columns / embed** blocks →
  Markdown images, fences, GFM tables, alerts, and so on.

`portableTextToBlocks(value)` emits typed core blocks (`richText`, `image`,
`code`, `callout`, `columns`, `embed`, `cta`) instead of one Markdown string.
It's lossy by design; the migrator records and prints any Portable Text
`_type` the converter doesn't handle (`KNOWN_BLOCK_TYPES`) for the gap report.
Self-test: `node scripts/portable-text-to-markdown.mjs`.

## 6. Verify

- `pnpm install`, then `pnpm --filter <app> test:types` and `build`.
- **Parity test** (`src/migration.test.ts`, run by `test:lib`; copy the one in
  `examples/emdash-after`). With a temp `dataDir` and the app's `cms.config`
  imported, assert: every migrated document passes `schemaFor(collection)`
  from `@tanstack/cms-core` (this catches taxonomy values missing from the
  options); per-collection and published counts equal `seed.json`'s
  `content` (hardcode them with a comment naming the file); titles, slugs,
  excerpts, and a Portable Text body survived; and loading through the engine
  works (`seedContent({ force: true })` or `parseCmsExport` + `importContent`,
  then `queryDocumentsAs(ctx, { where: { tags: 'opinion' } })` and
  `readDocumentAs`/`queryDocuments` with `populate: true` resolving `authors`).
  `closeStore()` after each test.
- Live check: `pnpm --filter <app> dev`, then
  `curl -X POST localhost:<port>/api/cms/v1/ops/listDocumentSummaries -H 'content-type: application/json' -d '{"collection":"post","status":"all"}'`
  (dev without `auth` runs as a local admin) and compare `total`; open `/`,
  `/post/<id>`, `/p/<id>`, and `/sitemap.xml`.
- Report counts, not just "done".

## 7. Gap report → `MIGRATION.md`

Write `MIGRATION.md` in the target app with the collection + field conversion
tables you used, the Portable Text coverage, how the content was loaded, and a
**gap report**. Always consider:

- **Hierarchical taxonomies** — flattened into a `multiselect` (parents lost),
  or modelled as a collection + `relation`. Taxonomy archive pages
  (`/category/<slug>`) need an app route (`queryDocumentsAs(ctx, { where })`).
- **Bylines** — the built-in post page renders the plain-text `author` field
  (declared as `bylineField`), not the `authors` relation; byline roles and ordering beyond the array order
  need app work.
- **Menus / widget areas / sections / settings** — site chrome with no core
  analogue; rebuild in app code or a singleton collection (`isSingleton`).
- **Media bytes** — `image` fields migrate as URLs (often remote, e.g. the demo's
  Unsplash URLs); self-hosted media must be re-homed into the media library
  (`/api/media`) and references rewritten.
- **SEO** — per-entry SEO data isn't in the seed shape; add `seoField()` and
  fill it in.
- **Richer Portable Text** — block types the converter doesn't handle; the
  migrator prints the list.
- **Auth** — EmDash users and roles; configure `auth.getUser` + roles before
  production.
- **Runtime** — EmDash targets Cloudflare (D1, R2, Workers). TanStack CMS ships
  SQLite (`node:sqlite`), Cloudflare D1 (`d1Storage()` from
  `@tanstack/cms-core/storage`), and libSQL/Turso (`@tanstack/cms-store-libsql`)
  storage, plus local or S3-compatible (including R2 via `@tanstack/cms-media-s3`)
  media.

Report honestly: if something was dropped or stubbed, say so here rather than
letting "migrated" imply completeness.
