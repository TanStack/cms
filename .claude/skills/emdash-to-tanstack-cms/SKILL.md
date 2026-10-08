---
name: emdash-to-tanstack-cms
description: Migrate an EmDash CMS site to TanStack CMS (@tanstack/cms-core). Use when the user asks to port/migrate/convert an EmDash (Cloudflare's Astro-native CMS) site, its collections, or its content to TanStack CMS, or mentions the "EmDash migration" or Portable Text. Produces a thin core-consumer app with mapped collections/blocks, migrated content (Portable Text → markdown), verification, and a gap report.
---

# EmDash → TanStack CMS migration

Port an [EmDash](https://emdashcms.com) site onto
[`@tanstack/cms-core`](../../../packages/core): the source becomes a _thin
consumer_ app whose only app-specific code is a `cms.config.ts` (the mapped
schema) and a `seed-data.ts` (the migrated content). Everything else — admin UI,
block editor, public renderer, review queue, MCP/WebMCP — comes from the package.

[EmDash](https://github.com/emdash-cms/emdash) is Cloudflare's open-source,
Astro-native, agent-ready TypeScript CMS. It stores content in SQL (SQLite /
libSQL / D1 / Postgres) and rich text as **Portable Text** (structured JSON).

The worked reference is
[`examples/emdash-before`](../../../examples/emdash-before) (a real EmDash blog,
scaffolded by `npm create emdash`) and
[`examples/emdash-after`](../../../examples/emdash-after) (the result +
`MIGRATION.md`). When in doubt, read those.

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

- A TanStack CMS monorepo exposing `@tanstack/cms-core` (this repo). The target
  app is created under `examples/<name>-after` (or wherever the user wants).
- The EmDash source's `seed/seed.json` (its schema + content). You do **not** need
  to run EmDash. If you only have a live instance and no seed file, export one with
  EmDash's own CLI, or read the authenticated REST API
  (`GET /_emdash/api/content/{collection}`) with a token and adapt the migrator's
  input accordingly.

## 1. Discover the source

Read `seed/seed.json` (and `package.json`'s `emdash` block). Inventory:

- **`collections[]`** — each `slug`, `label`, `fields[]` (each field's `slug`,
  `type`, `required`), and `supports` (drafts/revisions/scheduling tell you which
  statuses exist).
- **`content`** — a map of `collectionSlug → entries[]`; each entry is
  `{ id, slug, status, data: { ...fields }, taxonomies?, bylines? }`.
- **`taxonomies`, `bylines`, `menus`, `widgetAreas`, `sections`, `settings`** —
  these have no POC-core equivalent; note them for the gap report.
- Which fields are `portableText` (the rich-text conversion) and which are
  `image` (media refs).

## 2. Scaffold the target app

Copy the shape of [`examples/blog`](../../../examples/blog) — the canonical thin
consumer (identical to the other migration skills' §2). Create in
`examples/<name>-after`:

- `package.json` — deps `@tanstack/cms-core` (`workspace:*`), `@tanstack/cms-ui-react` (`workspace:*`),
  `@tanstack/react-router`, `@tanstack/react-start`, `nitro`, `react`,
  `react-dom`; devDeps vite, `@vitejs/plugin-react`, `@tailwindcss/vite`,
  `tailwindcss`, `@tanstack/router-plugin`, typescript, node/react types. Pick a
  free dev port, add a `migrate:data` script.
- `vite.config.ts` — same as blog: `tanstackStart({ router: {
  virtualRouteConfig: cmsVirtualRoutes() } })` with `cmsVirtualRoutes` from
  `@tanstack/cms-ui-react/virtual-routes`; add `@tanstack/cms-core` and
  `@tanstack/cms-ui-react` to `ssr.noExternal`. `routeTree.gen.ts` is generated
  on first `pnpm dev`.
- `tsconfig.json` — `{ "extends": "../../tsconfig.base.json", "include": ["src/**/*.ts","src/**/*.tsx"] }`.
- `src/router.tsx` — `import './cms.config'` (side-effect) then build the router.

Keep the real EmDash source app **out of the pnpm workspace** (it's an external
npm project with a large dependency tree) — see `examples/emdash-before` and the
`!examples/emdash-before` line in the root `pnpm-workspace.yaml`.

## 3. Map the schema → `src/cms.config.ts`

Write `cms.config.ts` calling `defineCms({ collections, blockTypes, seed })`.

**Collections.** Each EmDash collection → a core `Collection`. Map the collection
whose entries should render publicly (a `pages`-like one) to a core collection
**named `page` with a `blocks` field**, so the public renderer (`/p/:id`) and the
on-page agent — wired to the `page`-with-`blocks` convention — work unchanged.

**Field types** (EmDash → core):

| EmDash `type`                                            | core `type`                 | Notes                                               |
| -------------------------------------------------------- | --------------------------- | --------------------------------------------------- |
| `string`, `slug`, `url`                                  | `text`                      |                                                     |
| `text`                                                   | `textarea`                  |                                                     |
| `number`, `integer`                                      | `number`                    |                                                     |
| `boolean`                                                | `boolean`                   |                                                     |
| `datetime`                                               | `text`                      | ISO string; no core date field                      |
| `select`                                                 | `text`                      | core POC has no enum field → gap report             |
| `image`, `file`                                          | `image`                     | media ref (`$media.url` / `asset.url`) → URL string |
| `portableText`, flat                                     | `textarea` (markdown)       | e.g. `posts.body` — see §5                          |
| `portableText`, as page body                             | `richText` block `markdown` | inside `blocks` — see §5                            |
| `reference`, `repeater`, `blocks`, `json`, `multiSelect` | —                           | no direct POC equivalent → gap report               |

There is no `published` field in EmDash — entries have a `status`
(`published`/`draft`/…). Derive a core boolean `published = status === 'published'`.

## 4. Migrate the data → `src/seed-data.ts`

Copy `scripts/portable-text-to-markdown.mjs` and `scripts/migrate-emdash.mjs` from
this skill into the target app's `scripts/`. Edit the `CONFIG` block in
`migrate-emdash.mjs` to match the source collections (`kind` ∈
`scalar | image | markdown | blocks | status`; synthetic `__slug`/`__status` read
the entry envelope). Then:

```bash
node scripts/migrate-emdash.mjs ../<name>-before/seed/seed.json
```

It writes `src/seed-data.ts` exporting `seedDocuments` in the core store shape.
Wire it in: `defineCms({ collections, blockTypes, seed: { documents: seedDocuments } })`.
Shipping content as the committed `seed` means it regenerates into `.data/` on
first run — no database in the target app.

Document id choice: the migrator keys each core doc off the EmDash entry `slug`
(stable, human-readable). Keep it stable so re-runs don't duplicate.

## 5. Portable Text → Markdown

`scripts/portable-text-to-markdown.mjs` (shipped here) is the reusable converter —
the EmDash counterpart to the Payload skill's Lexical walker. It handles:

- **blocks** (`_type:"block"`): `style` normal / `h1`–`h6` / `blockquote`;
  `listItem` bullet|number with `level` (nested lists); `children` spans.
- **spans**: `marks` as decorators (`strong`→`**`, `em`→`*`, `code`→`` ` ``,
  `strike-through`→`~~`; `underline` has no Markdown form → left as text) and
  annotation `_key`s resolved against the block's `markDefs` (`link`→`[text](href)`).
- **image / code / gallery** blocks → Markdown image / fenced code / image list.

It's lossy by design and drops unknown block types; the migrator records and
prints any Portable Text `_type` the converter doesn't handle (`KNOWN_BLOCK_TYPES`)
for the gap report. Run it directly for a self-test:
`node scripts/portable-text-to-markdown.mjs`.

## 6. Verify

- `pnpm install` at the repo root (links the new workspace app).
- `pnpm --filter <name>-after test:types` — green. (`routeTree.gen.ts` exists only
  after a first `pnpm dev`; generate it then re-check.)
- `pnpm --filter <name>-after dev`, then **parity-check against the seed**:
  - `POST /api/cms {"op":"list_documents"}` returns the same count per collection
    as `seed.json`'s `content`, with matching titles and `published` flags
    (`status:"draft"` → `published:false`).
  - Spot-check a page's `blocks` and a post's `body` (`read_document`) to confirm
    Portable Text → markdown survived (headings, emphasis, links, lists).
  - `/p/<id>` renders.
- Report counts, not just "done".

## 7. Gap report → `MIGRATION.md`

Write `MIGRATION.md` in the target app with the collection + field conversion
tables you used, the Portable Text coverage, and a **gap report**. Always consider:

- **Taxonomies** (`category`, `tag`) — no POC-core equivalent; dropped (or flatten
  into a text field). EmDash's hierarchical taxonomies especially.
- **Bylines / authors** — EmDash `bylines` (multi-author credits) have no core
  model; drop or flatten to a text field.
- **Menus / widget areas / sections** — site-chrome config with no core analogue.
- **Media bytes** — `image` fields migrate as URLs (often remote, e.g. the demo's
  Unsplash URLs); self-hosted media must be re-homed through the core media
  pipeline (`/api/media`) and references rewritten.
- **Unsupported field types** — `reference`, `repeater`, `blocks`, `json`,
  `multiSelect`, `select` enums: how each was handled or deferred.
- **Richer Portable Text** — non-text block types not converted (custom blocks,
  embeds); the migrator prints the list.
- **Auth / revisions / scheduling** — EmDash `supports` features with no POC-core
  equivalent; the review queue is the only governance surface.

Report honestly: if something was dropped or stubbed, say so here rather than
letting "migrated" imply completeness.
