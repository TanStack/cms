---
name: payload-to-tanstack-cms
description: Migrate a Payload CMS (v3) project to TanStack CMS (@tanstack/cms-core). Use when the user asks to port/migrate/convert a Payload app, collections, or content to TanStack CMS, or mentions the "Payload migration". Produces a thin core-consumer app with mapped collections/blocks, migrated content (Lexical→markdown), verification, and a gap report.
---

# Payload → TanStack CMS migration

Port a [Payload v3](https://payloadcms.com) project onto
[`@tanstack/cms-core`](../../../packages/core): the source becomes a _thin
consumer_ app whose only app-specific code is a `cms.config.ts` (the mapped
schema) and a `seed-data.ts` (the migrated content). Everything else — admin UI,
block editor, public renderer, review queue, MCP/WebMCP — comes from the package.

The worked reference for everything below is
[`examples/payload-before`](../../../examples/payload-before) (the source) and
[`examples/payload-after`](../../../examples/payload-after) (the result +
`MIGRATION.md`). When in doubt, read those.

A migration has two halves, done in this order: **schema** (hand-mapped) then
**data** (scripted). Finish with **verify** and a **gap report**.

## 0. Prerequisites

- A TanStack CMS monorepo that exposes `@tanstack/cms-core` (this repo). The
  target app is created under `examples/<name>-after` (or wherever the user wants).
- The source Payload project's code, and ideally a **running** instance so the
  data step can read its REST API. If it's a Payload + SQLite app that won't boot
  non-interactively, set the db adapter `push: false` and use `pnpm migrate`, and
  seed via `config.onInit` (a standalone `payload run` script exits before async
  work completes). See `examples/payload-before` for both fixes.

## 1. Discover the source

Read the Payload config and collections. Inventory, per collection:
`payload.config.ts` (db, editor, collections, globals), each collection's
`slug`, `admin.useAsTitle`, `fields` (and their types), `upload`, `auth`,
`access`, and `hooks`. List every block type used by `blocks` fields and its
fields. Note globals, relationships, selects, and any custom field types — these
drive the mapping and the gap report.

## 2. Scaffold the target app

Copy the shape of [`examples/blog`](../../../examples/blog) — it's the canonical
thin consumer. Create in `examples/<name>-after`:

- `package.json` — deps: `@tanstack/cms-core` (`workspace:*`), `@tanstack/cms-ui-react` (`workspace:*`),
  `@tanstack/react-router`, `@tanstack/react-start`, `nitro`, `react`,
  `react-dom`; devDeps: vite, `@vitejs/plugin-react`, `@tailwindcss/vite`,
  `tailwindcss`, `@tanstack/router-plugin`, typescript, node/react types. Pick a
  free dev port.
- `vite.config.ts` — same as blog: `tanstackStart({ router: {
  virtualRouteConfig: cmsVirtualRoutes() } })` with `cmsVirtualRoutes` from
  `@tanstack/cms-ui-react/virtual-routes`; add `@tanstack/cms-core` and
  `@tanstack/cms-ui-react` to `ssr.noExternal`.
- `tsconfig.json` — `{ "extends": "../../tsconfig.base.json", "include": ["src/**/*.ts","src/**/*.tsx"] }`.
- `src/router.tsx` — `import './cms.config'` (side-effect: registers the model)
  then build the router from `./routeTree.gen`.

`routeTree.gen.ts` is generated on first `pnpm dev`.

## 3. Map the schema → `src/cms.config.ts`

Write `cms.config.ts` calling `defineCms({ collections, blockTypes, seed })`.

**Collections.** Each Payload collection → a core `Collection`
(`admin.useAsTitle` → `titleField`). Collections that are purely infrastructure
(`users` auth, the `media` upload collection) usually have no core collection —
media becomes URL-valued `image` fields; auth is a gap.

**Field types** (Payload → core):

| Payload                                  | core `type`                 | Notes                                          |
| ---------------------------------------- | --------------------------- | ---------------------------------------------- |
| `text`                                   | `text`                      |                                                |
| `textarea`                               | `textarea`                  |                                                |
| `number`                                 | `number`                    |                                                |
| `checkbox`                               | `boolean`                   |                                                |
| `select`                                 | `text`                      | core POC has no enum field; note in gap report |
| `upload` (relationTo media)              | `image`                     | stores a media URL string                      |
| `richText` (Lexical), flat               | `textarea`                  | markdown                                       |
| `richText` (Lexical), in a block         | `richText` block `markdown` | see §5                                         |
| `blocks`                                 | `blocks`                    | map each block type → core block (below)       |
| `relationship`, `array`, `group`, `tabs` | —                           | no direct POC equivalent → gap report          |

**Blocks.** Each Payload block (`blockType`) → a core block type (`_type`) with
its fields mapped by the same table. A Payload block's Lexical `content` field
typically becomes the core `richText` block's `markdown` field.

Keep the core block palette aligned with what the renderer
(`packages/core/src/components/blocks-view.tsx`) handles (`hero`, `richText`,
`image`, `cta`); for new block types, tell the user they also need a renderer case.

## 4. Migrate the data → `src/seed-data.ts`

Copy `scripts/lexical-to-markdown.mjs` and `scripts/migrate-data.mjs` from this
skill into the target app's `scripts/`. Edit the `CONFIG` block in
`migrate-data.mjs` to match the source collections (it mirrors the §3 mapping:
`kind` ∈ `scalar | image | markdown | blocks`). With the Payload app running:

```bash
node scripts/migrate-data.mjs http://localhost:<payload-port>
```

It writes `src/seed-data.ts` exporting `seedDocuments` in the core store shape.
Wire it into the config: `defineCms({ collections, blockTypes, seed: { documents: seedDocuments } })`.
Shipping content as the `seed` (committed code) means it regenerates into
`.data/` on first run — no database in the target app.

Document id choice matters: pages key off slug (root `/` → `home`); other
collections slugify the title. Keep it stable so re-runs don't duplicate.

## 5. Lexical → Markdown

`scripts/lexical-to-markdown.mjs` (shipped with this skill) is the reusable
converter. It handles paragraph, heading, quote, list (ordered/unordered,
nested), horizontal rule, linebreak, and inline bold/italic/strikethrough/code
and links. It's lossy by design (Lexical is a richer tree than markdown) and
degrades unknown nodes to their text. Extend the walker for any node types the
source uses (tables, inline uploads/relationships, custom blocks) and record what
isn't converted in the gap report. Run it directly for a self-test:
`node scripts/lexical-to-markdown.mjs`.

## 6. Verify

- `pnpm install` at the repo root (links the new workspace app).
- `pnpm --filter <name>-after test:types` — green. (`routeTree.gen.ts` exists only
  after a first `pnpm dev`; generate it then re-check.)
- `pnpm --filter <name>-after dev`, then **parity-check against the source**:
  - `POST /api/cms {"op":"list_documents"}` returns the same count per collection
    as the Payload REST API, with matching titles and `published` flags.
  - Spot-check a page's blocks (`read_document`) and a rich-text field to confirm
    Lexical→markdown survived.
  - `/p/<id>` renders.
- These are the concept's "generated verification" checks — report counts, not
  just "done".

## 7. Gap report → `MIGRATION.md`

Write `MIGRATION.md` in the target app with: the collection + field + block
conversion tables you actually used, the Lexical coverage, and a **gap report** of
everything needing human judgment. Always consider:

- **Auth / `users`** — no POC core equivalent; the review queue is the only
  governance surface.
- **Media bytes** — uploads migrate as URLs; actual files must be re-homed through
  the core media pipeline (`/api/media`) and references rewritten.
- **Unsupported field types** — `relationship`, `array`, `group`, `tabs`,
  `select` enums: how each was handled or deferred.
- **Richer Lexical** — node types not converted.
- **Hooks / access control** — `beforeChange`/`afterRead`/access functions map to
  core server functions + route authorization, not exercised by a plain content
  migration.

Report honestly: if something was dropped or stubbed, say so here rather than
letting "migrated" imply completeness.
