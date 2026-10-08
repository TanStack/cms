---
name: astro-starlight-to-tanstack-cms
description: Migrate an Astro Starlight docs site to TanStack CMS (@tanstack/cms-core). Use when the user asks to port/migrate/convert a Starlight (or Astro docs) site, its content collection, or its Markdown/MDX docs to TanStack CMS, or mentions the "Starlight migration". Produces a thin core-consumer app with a mapped `page` collection, migrated content (frontmatter → fields, body carried over as markdown, MDX flattened), verification, and a gap report.
---

# Astro Starlight → TanStack CMS migration

Port an [Astro Starlight](https://starlight.astro.build) docs site onto
[`@tanstack/cms-core`](../../../packages/core): the source becomes a _thin
consumer_ app whose only app-specific code is a `cms.config.ts` (the mapped
schema) and a `seed-data.ts` (the migrated content). Everything else — admin UI,
block editor, public renderer, review queue, MCP/WebMCP — comes from the package.

The worked reference is
[`examples/astro-starlight-before`](../../../examples/astro-starlight-before) (the
source) and
[`examples/astro-starlight-after`](../../../examples/astro-starlight-after) (the
result + `MIGRATION.md`). When in doubt, read those.

## Why this is the _easy_ inverse of the Payload migration

The [Payload migration](../payload-to-tanstack-cms/SKILL.md) fights Lexical: rich
text is stored as a JSON editor-state tree, so the hard part is a Lexical→Markdown
walker reading a live REST API. **Starlight is the opposite on both axes:**

- **Content is already Markdown**, living as `.md`/`.mdx` files on disk — so
  there's no rich-text conversion and **no running server**. The migrator reads
  the filesystem directly.
- The only thing the core's Markdown renderer can't take is **MDX** (JSX
  components, `import`/`export`). That — plus the sidebar/nav tree — is the whole
  gap surface.

A migration has two halves, done in this order: **schema** (hand-mapped) then
**data** (scripted). Finish with **verify** and a **gap report**.

## 0. Prerequisites

- A TanStack CMS monorepo exposing `@tanstack/cms-core` (this repo). The target
  app is created under `examples/<name>-after` (or wherever the user wants).
- The Starlight source project's files. You do **not** need to run it — the
  migrator reads `src/content/docs/` off disk.

## 1. Discover the source

Read the Starlight setup. Inventory:

- `astro.config.mjs` — the `starlight({ ... })` options: `title`, `sidebar`
  (explicit items vs. `autogenerate`), `locales` (i18n), `components` overrides.
- `src/content.config.ts` — the `docs` collection; any `extend`ed frontmatter
  schema beyond Starlight's defaults.
- `src/content/docs/**` — every `.md`/`.mdx` file, its frontmatter keys
  (`title`, `description`, `sidebar.{order,label,badge}`, `draft`, `slug`,
  `template`, `hero`), and whether the body is `.md` (pure Markdown) or `.mdx`
  (which components it imports). The components drive the gap report.

## 2. Scaffold the target app

Copy the shape of [`examples/blog`](../../../examples/blog) — the canonical thin
consumer (same as the Payload skill §2). Create in `examples/<name>-after`:

- `package.json` — deps `@tanstack/cms-core` (`workspace:*`), `@tanstack/cms-ui-react` (`workspace:*`),
  `@tanstack/react-router`, `@tanstack/react-start`, `nitro`, `react`,
  `react-dom`; devDeps vite, `@vitejs/plugin-react`, `@tailwindcss/vite`,
  `tailwindcss`, `@tanstack/router-plugin`, typescript, node/react types. Pick a
  free dev port. Add a `migrate:data` script.
- `vite.config.ts` — same as blog: `tanstackStart({ router: {
  virtualRouteConfig: cmsVirtualRoutes() } })` with `cmsVirtualRoutes` from
  `@tanstack/cms-ui-react/virtual-routes`; add `@tanstack/cms-core` and
  `@tanstack/cms-ui-react` to `ssr.noExternal`. `routeTree.gen.ts` is generated
  on first `pnpm dev`.
- `tsconfig.json` — `{ "extends": "../../tsconfig.base.json", "include": ["src/**/*.ts","src/**/*.tsx"] }`.
- `src/router.tsx` — `import './cms.config'` (side-effect: registers the model)
  then build the router from `./routeTree.gen`.

`routeTree.gen.ts` is generated on first `pnpm dev`.

## 3. Map the schema → `src/cms.config.ts`

One Starlight `docs` collection → one core collection. **Name it `page`** with a
`blocks` field: the core's public renderer (`/p/:id`) and on-page agent are wired
to the `page`-with-`blocks` convention, so this gets them for free.

**Frontmatter → core fields:**

| Starlight frontmatter | core field     | type       | Notes                                       |
| --------------------- | -------------- | ---------- | ------------------------------------------- |
| `title`               | `title`        | `text`     | `titleField: 'title'`                       |
| `description`         | `description`  | `textarea` |                                             |
| (file path)           | `slug`         | `text`     | derived path, e.g. `/start/installation`    |
| `sidebar.label`       | `sidebarLabel` | `text`     | preserved as data; core builds no nav (gap) |
| `sidebar.order`       | `sidebarOrder` | `number`   | same                                        |
| `draft: true`         | `published`    | `boolean`  | inverted: `published = draft !== true`      |
| body (Markdown)       | `blocks`       | `blocks`   | one `richText` block, `markdown` = the body |

Everything else (`hero`, `template: splash`, `banner`, `prev`/`next`,
`tableOfContents`, i18n locales) has no POC-core equivalent → gap report.

Keep the block palette aligned with the renderer
(`packages/core/src/components/blocks-view.tsx`). You only need `richText` for a
docs migration; add block types (+ a renderer case) only if you're decomposing
bodies into something richer than one Markdown blob.

## 4. Migrate the data → `src/seed-data.ts`

Copy `scripts/read-frontmatter.mjs`, `scripts/mdx-to-markdown.mjs`, and
`scripts/migrate-starlight.mjs` from this skill into the target app's `scripts/`.
Edit the `CONFIG`/`TARGET` block in `migrate-starlight.mjs` if your collection
name or slug rules differ. Then, pointing at the Starlight source directory:

```bash
node scripts/migrate-starlight.mjs ../<name>-before
```

It walks `<src>/src/content/docs`, and writes `src/seed-data.ts` exporting
`seedDocuments` in the core store shape. Wire it into the config:
`defineCms({ collections, blockTypes, seed: { documents: seedDocuments } })`.
Shipping content as the committed `seed` means it regenerates into `.data/` on
first run — no database in the target app.

Document id/slug choice: the root `index` → id `home`, slug `/`; nested files →
id `start-installation`, slug `/start/installation`. Keep it stable so re-runs
don't duplicate.

## 5. MDX → Markdown

`scripts/mdx-to-markdown.mjs` (shipped here) is the counterpart to the Payload
skill's Lexical walker, but far simpler: it drops `import`/`export` lines and
unwraps JSX component tags (`<Card>…</Card>` → its inner text), returning the
flattened Markdown **and the list of component names it flattened** so the
migrator can report them. Pure `.md` passes through untouched. It's lossy by
design — the components themselves are the gap. Run it directly for a self-test:
`node scripts/mdx-to-markdown.mjs` (and `node scripts/read-frontmatter.mjs`).

## 6. Verify

- `pnpm install` at the repo root (links the new workspace app).
- `pnpm --filter <name>-after test:types` — green. (`routeTree.gen.ts` exists only
  after a first `pnpm dev`; generate it then re-check.)
- `pnpm --filter <name>-after dev`, then **parity-check against the source**:
  - `POST /api/cms {"op":"list_documents"}` returns one `page` doc per source
    `.md`/`.mdx` file, with matching titles and `published` flags (draft → false).
  - Spot-check a doc's `blocks` (`read_document`) — the body Markdown should match
    the source file byte-for-byte (minus flattened MDX).
  - `/p/<id>` renders (e.g. `/p/home`, `/p/start-installation`).
- Report counts, not just "done".

## 7. Gap report → `MIGRATION.md`

Write `MIGRATION.md` in the target app with the frontmatter → field table you
used, the MDX coverage, and a **gap report**. Always consider:

- **MDX components** — every component flattened by the migrator (it prints the
  list). Each needs a core block type + renderer case to restore, or it stays
  text-only.
- **Sidebar / navigation** — Starlight derives nav from the file tree +
  `sidebar` config; the core has no nav builder. `sidebarLabel`/`sidebarOrder`
  are preserved as fields but unused. A nav is app work.
- **Cross-page links** — Markdown links like `/guides/widgets/` point at
  Starlight routes; under the core they'd resolve to `/p/guides-widgets`. Rewrite
  if you want them live.
- **Splash / hero / banners** — `template: splash`, `hero`, `banner` frontmatter
  have no POC-core equivalent.
- **i18n** — multiple `locales` / translated content trees are not modeled.
- **Auth** — no POC core equivalent; the review queue is the only governance
  surface.

Report honestly: if something was dropped or stubbed, say so here rather than
letting "migrated" imply completeness.
