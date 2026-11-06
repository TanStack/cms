---
name: astro-starlight-to-tanstack-cms
description: Migrate an Astro Starlight docs site to TanStack CMS 1.0 (@tanstack/cms-core + @tanstack/cms-ui-react). Use when the user asks to port/migrate/convert a Starlight (or Astro docs) site, its content collection, or its Markdown/MDX docs to TanStack CMS, or mentions the "Starlight migration". Produces a TanStack Start app with a docs-variant `page` collection, redirects for the old URLs, migrated content (frontmatter → fields, body carried over as markdown, MDX flattened) loaded with `tanstack-cms import`, a parity test, and a gap report.
---

# Astro Starlight → TanStack CMS migration

Port an [Astro Starlight](https://starlight.astro.build) docs site onto
TanStack CMS: the target is a TanStack Start app whose app-specific code is a
`cms.definition.ts` (the mapped schema) and a `cms.config.ts` (blocks, seed,
theme) plus the migrated content. The
admin UI, docs layout with sidebar, block editor, drafts and review queue,
redirects, sitemap, HTTP API, and MCP come from `@tanstack/cms-core`,
`@tanstack/cms-api`, and `@tanstack/cms-ui-react`.

The worked reference is
[`examples/astro-starlight-before`](../../../examples/astro-starlight-before)
(the source) and
[`examples/astro-starlight-after`](../../../examples/astro-starlight-after)
(the result, `MIGRATION.md`, and the parity test `src/migration.test.ts`).
When in doubt, read those.

## Why this is the _easy_ inverse of the Payload migration

The [Payload migration](../payload-to-tanstack-cms/SKILL.md) fights Lexical: rich
text is stored as a JSON editor-state tree, so the hard part is a Lexical→Markdown
walker reading a live REST API. **Starlight is the opposite on both axes:**

- **Content is already Markdown**, living as `.md`/`.mdx` files on disk — so
  there's no rich-text conversion and **no running server**. The migrator reads
  the filesystem directly.
- The only thing the Markdown renderer can't take is **MDX** (JSX components,
  `import`/`export`). That is most of the gap surface.

A migration has two halves, done in this order: **schema** (hand-mapped) then
**data** (scripted). Finish with **verify** and a **gap report**.

## 0. Prerequisites

- Node >= 22.13 (the default storage is `node:sqlite`).
- The Starlight source project's files. You do **not** need to run it — the
  migrator reads `src/content/docs/` off disk.

## 1. Discover the source

Read the Starlight setup. Inventory:

- `astro.config.mjs` — the `starlight({ ... })` options: `title`, `sidebar`
  (explicit items vs. `autogenerate`), `locales` (i18n), `components` overrides.
- `src/content.config.ts` — the `docs` collection; any `extend`ed frontmatter
  schema beyond Starlight's defaults.
- `src/content/docs/**` — every `.md`/`.mdx` file, its frontmatter keys
  (`title`, `description`, `sidebar.{order,label,badge,hidden}`, `draft`,
  `slug`, `template`, `hero`, `banner`, `lastUpdated`), and whether the body is
  `.md` (pure Markdown) or `.mdx` (which components it imports). The
  components drive the gap report.

## 2. Scaffold the target app

Outside this repo, start from a TanStack Start app and run
`npx tanstack-cms init` (from `@tanstack/cms-cli`). In this repo, copy the
shape of [`examples/blog`](../../../examples/blog) (same as the Payload skill
§2):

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

One Starlight `docs` collection → one core collection. **Name it `page`** with
a `blocks` field: the docs layout and the on-page editor are wired to the
`page`-with-`blocks` convention. Give it `publicPrefix: '/docs'` (or `'/'` to
serve the docs at the site root, where Starlight had them): `createRoutes`
mounts a catch-all `/docs/$` that serves each page at its slug. Set
`theme: { variant: 'docs' }`: the docs layout builds the sidebar from the
`page` collection — grouped by the first slug segment, ordered by
`sidebarOrder`, labelled by `sidebarLabel` (falling back to the title) — so a
Starlight `autogenerate` sidebar survives without extra code.

**Frontmatter → core fields:**

| Starlight frontmatter | core field     | type                                              | Notes                                                  |
| --------------------- | -------------- | ------------------------------------------------- | ------------------------------------------------------ |
| `title`               | `title`        | `text`, `required: true`                          | `titleField: 'title'`                                  |
| `description`         | `description`  | `textarea`                                        | `summaryField: 'description'` (the meta description)   |
| (file path) / `slug`  | `slug`         | `slug`, `nested: true`, `required: true`          | derived path, e.g. `/start/installation`; `/` = root   |
| `sidebar.label`       | `sidebarLabel` | `text`                                            | used by the docs sidebar                               |
| `sidebar.order`       | `sidebarOrder` | `number`                                          | used by the docs sidebar                               |
| `sidebar.badge`       | `sidebarBadge` | `text` or `select`                                | stored; the built-in sidebar doesn't render badges     |
| `draft: true`         | `published`    | `boolean`                                         | inverted: `published = draft !== true`                 |
| `lastUpdated`         | `lastUpdated`  | `date`                                            | optional                                               |
| custom `extend` keys  | by type        | `select`, `multiselect`, `date`, `url`, `json`, … | Zod `enum` → `select`, arrays of enums → `multiselect` |
| body (Markdown)       | `blocks`       | `blocks`                                          | one `richText` block, `markdown` = the body            |
| (old URL)             | `redirect` doc | `redirectsCollection()`                           | `/start/installation/` → `/docs/start/installation`    |

Declare `summaryField: 'description'` on the collection: `cmsHead` reads the
meta description from the summary role. The nested slug is the page's
locator (unique per locale; `/` is the collection root), so with
`publicPrefix` each page's URL — in the sidebar, the sitemap, and the admin's
public link — is its slug under the prefix, with no `path` to write. Add
`redirectsCollection()` to `collections` so the old Starlight URLs (and the
cross-page links inside the Markdown) 301 to the new ones — the catch-all
routes follow the redirects collection — and so moving a published page
later leaves a redirect behind. With `publicPrefix: '/'` the old URLs need no
redirects, but a slug can't start with a segment another route owns (`api`,
`content`, `edit`, `p`, …; the engine rejects it).

`template: splash`, `hero`, `banner`, `prev`/`next`, `tableOfContents`, and
i18n `locales` have no direct field mapping → gap report (a `hero` can become
a `hero` block; translations can become `locale`/`translationOf` documents).

Block palette: a docs migration only needs `richText` (`markdown` field
type). Add block types only if you decompose bodies into something richer
than one Markdown blob; the renderer has built-in `callout`, `code`,
`columns`, `embed`, `image`, `cta`, and `hero` components, and the app's
renderers module (`defineRenderers({ blocks })`, named by
`createRoutes(definition, { renderers })`) adds a custom one.

## 4. Migrate the data

Copy `scripts/read-frontmatter.mjs`, `scripts/mdx-to-markdown.mjs`, and
`scripts/migrate-starlight.mjs` from this skill into the target app's
`scripts/`. Edit the `CONFIG` block in `migrate-starlight.mjs` if your
collection name, slug, or URL rules differ (`toSlug`, `toId`,
`PUBLIC_PREFIX`, `REDIRECTS`). Then, pointing at the Starlight source directory:

```bash
node scripts/migrate-starlight.mjs ../<name>-before --export cms-export.json
npx tanstack-cms import cms-export.json
```

It walks `<src>/src/content/docs`, writes `src/seed-data.ts` (exporting
`seedDocuments`: one `page` per file plus one `redirect` per published
non-root page) and, with `--export`, a CMS export
(`format: 'tanstack-cms-export'`, `version: 1`; see `parseCmsExport` in
`packages/core/src/server/transfer.ts`). Load it either way:

- **`tanstack-cms import <file>`** (recommended for real sites): writes into
  the configured storage with a revision per document and keeps the docs out
  of the client bundle. Imports skip hooks and validation, so run the parity
  test first. Re-runs: `--mode replace --yes` also removes pages deleted at
  the source.
- **`defineCms({ seed: { documents: seedDocuments } })`**: written when the
  store is empty (or by `tanstack-cms seed [--force]`). The worked example
  ships this way so it runs with zero setup.

Document id/slug choice: the root `index` → id `home`, slug `/`; nested files →
id `start-installation`, slug `/start/installation`. Keep it stable so re-runs
update instead of duplicating.

## 5. MDX → Markdown

`scripts/mdx-to-markdown.mjs` exports `mdxToMarkdown(body)` (flattened
Markdown, the component names it flattened, and typed `blocks`) and
`mdxToBlocks(body)`. It drops `import`/`export` lines, turns `<Card title>`
into a titled section, `<Aside>` into a GFM alert (`> [!TIP]`), unwraps other
JSX tags (`CardGrid`, `Tabs`, `Steps`, …) to their inner content, and is
code-aware (fences and inline code are left alone). `mdxToBlocks` emits
`richText`, `callout`, `code`, and `columns` blocks instead of one Markdown
string. Pure `.md` passes through untouched. It's lossy by design — the
components themselves are the gap. Self-test: `node scripts/mdx-to-markdown.mjs`
(and `node scripts/read-frontmatter.mjs`).

## 6. Verify

- `pnpm install`, then `pnpm --filter <app> test:types` and `build`.
- **Parity test** (`src/migration.test.ts`, run by `test:lib`; copy the one in
  `examples/astro-starlight-after`). With a temp `dataDir` and the app's
  `cms.config` imported, assert: every migrated document passes
  `schemaFor(collection)` from `@tanstack/cms-core`; one `page` per source
  file and the right number of drafts (hardcode the counts with a comment
  naming the files); key frontmatter, slugs, sidebar fields, and a body
  survived byte-for-byte (minus flattened MDX); loading through the engine
  works (`seedContent({ force: true })` or `parseCmsExport` +
  `importContent`, then `listAs`/`getAs`); and
  `resolveRedirect('/start/installation/')` from `@tanstack/cms-core/server`
  returns the new URL, and `get({ collection: 'page', locator })` finds each
  redirect's target. `closeStore()` after each test.
- Live check: `pnpm --filter <app> dev`; the sidebar matches Starlight's,
  `/docs` and `/docs/start/installation` render, `curl -I localhost:<port>/start/installation/`
  answers 301, and `/sitemap.xml` lists the published pages.
- Report counts, not just "done".

## 7. Gap report → `MIGRATION.md`

Write `MIGRATION.md` in the target app with the frontmatter → field table you
used, the MDX coverage, how the content was loaded, and a **gap report**.
Always consider:

- **MDX components** — every component flattened by the migrator (it prints
  the list). Each needs a block type + renderer to restore its behavior
  (`defineBlock` plus a `defineRenderers({ blocks })` entry), or stays text-only.
- **Explicit sidebars** — the docs layout derives groups from slug segments;
  hand-written `sidebar` entries (external links, custom group labels,
  `sidebar.badge`, `sidebar.hidden`) need app work.
- **Splash / hero / banners** — `template: splash`, `hero`, `banner`, `prev`/
  `next`, `tableOfContents`.
- **i18n** — Starlight `locales` trees: migrate each locale as documents with
  `locale` + `translationOf`, or defer.
- **Starlight plugins and component overrides** — search UI (the CMS has
  full-text search in the admin and API, not a public search page),
  Expressive Code features, custom `components` overrides.
- **Auth** — Starlight sites are static; decide who edits (`auth.getUser` +
  roles) before going to production.

Report honestly: if something was dropped or stubbed, say so here rather than
letting "migrated" imply completeness.
