---
name: wordpress-to-tanstack-cms
description: Migrate a WordPress site to TanStack CMS 1.0 (@tanstack/cms-core + @tanstack/cms-ui-react). Use when the user asks to port/migrate/convert a WordPress site, its posts/pages, categories/tags, permalinks, or a WXR export to TanStack CMS, or mentions the "WordPress migration", WXR, or Gutenberg. Produces a TanStack Start app with mapped collections/blocks, categories/tags as multiselect fields, redirects for the old permalinks, migrated content (Gutenberg/HTML → markdown, featured images resolved) loaded with `tanstack-cms import`, a parity test, and a gap report.
---

# WordPress → TanStack CMS migration

Port a [WordPress](https://wordpress.org) site onto TanStack CMS: the target is
a TanStack Start app whose app-specific code is a `cms.definition.ts` (the
mapped schema) and a `cms.config.ts` (blocks, seed, theme) plus the migrated
content. The admin UI, block editor, public renderer,
drafts, revisions, review queue, redirects, sitemap, HTTP API, and MCP/WebMCP
come from `@tanstack/cms-core`, `@tanstack/cms-api`, and
`@tanstack/cms-ui-react`.

The worked reference is
[`examples/wordpress-before`](../../../examples/wordpress-before) (a WordPress
**WXR export**) and
[`examples/wordpress-after`](../../../examples/wordpress-after) (the result,
`MIGRATION.md`, and the parity test `src/migration.test.ts`). When in doubt,
read those.

## Input: a WXR export (no running WordPress needed)

WordPress's canonical, portable export is **WXR** (WordPress eXtended RSS) — the
XML file produced by **wp-admin → Tools → Export → "All content"**. It's the
standard input for every WordPress migration tool, and it carries everything this
migration needs: posts, pages, attachments, authors, categories, tags, and —
crucially — each body as **HTML** (Gutenberg block markup or classic-editor HTML).
So, like the Starlight and EmDash migrations, the source is read **off disk**.

(If you only have a live site, the WP REST API `/wp-json/wp/v2/posts` returns
_rendered_ HTML — usable, but you lose Gutenberg block structure and draft/private
content; prefer a WXR export when you can get one.)

The hard surface is **HTML/Gutenberg → Markdown** (the analogue of Payload's
Lexical and EmDash's Portable Text). A migration has two halves, done in order:
**schema** (hand-mapped) then **data** (scripted). Finish with **verify** and a
**gap report**.

## 0. Prerequisites

- Node >= 22.13 (the default storage is `node:sqlite`).
- A WordPress **WXR export** (`*.xml`). You do **not** need to run WordPress.

## 1. Discover the source

Read the WXR. Inventory:

- **`<wp:author>`** blocks (channel level) — `author_login` → `author_display_name`
  (items reference the login in `<dc:creator>`).
- **`<wp:category>` / `<wp:tag>`** — the taxonomy terms (`nicename` is the slug).
- **`<item>`s** by `<wp:post_type>`: `post`, `page`, `attachment` (media),
  `nav_menu_item` (menus), plus any custom post types. For content items note
  `<wp:status>` (publish/draft/private), `<wp:post_name>` (slug), `<link>` (the
  permalink), `<category domain="category|post_tag">` terms,
  `<content:encoded>` (the HTML body — Gutenberg if it has `<!-- wp:… -->`
  comments), `<excerpt:encoded>`, and `<wp:postmeta>` (esp. `_thumbnail_id`, the
  featured-image attachment id).
- Whether bodies are Gutenberg or classic, and which custom fields / plugins
  (ACF, Yoast, shortcodes) appear — these drive the gap report.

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
- `tsconfig.json` — extends `../../tsconfig.base.json`; `src/router.tsx` —
  `import './cms.config'` then build the router.

The WXR source (`<name>-before`) is just the export file + a README — not a
workspace app.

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

**Post types → collections.** Map the `page` post type to a core collection
**named `page` with a `blocks` field** and `post` to a core **`post`**
collection: the built-in public routes (`/p/$id`, `/post/$id`) and the
on-page editor are wired to those conventions. Give each a `path` (`/p/<id>`,
`/post/<id>`) so `/sitemap.xml` lists them. Custom post types → their own
collections. Add `redirectsCollection()` to `collections` for the old permalinks.

**Fields** (WordPress → core):

| WordPress                          | core field                                                        | Notes                                                       |
| ---------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------- |
| `post_title`                       | `title` (`text`, `required: true`)                                | `titleField: 'title'`                                       |
| `post_name`                        | `slug` (`text`, `unique: true`)                                   | stored as `/<post_name>`; use `type: 'slug'` for bare names |
| featured image (`_thumbnail_id`)   | `hero` (`image`)                                                  | resolved to the attachment URL; `imageField: 'hero'`        |
| `dc:creator`                       | `author` (`text`)                                                 | display name; `bylineField: 'author'`                       |
| `excerpt:encoded`                  | `excerpt` (`textarea`)                                            | `summaryField: 'excerpt'` (cards, meta description)         |
| `content:encoded` (HTML/Gutenberg) | `body` (`richtext`) for posts; a `richText` block for pages       | both store Markdown, see §5; `bodyField: 'body'`            |
| `wp:status`                        | `published` (`boolean`)                                           | `published = status === 'publish'` (draft/private → false)  |
| `post_date` + `future` status      | `publishAt` system field                                          | scheduled posts; not in the shipped script — add to `row()` |
| categories                         | `categories` (`multiselect`, terms as `options`)                  | hierarchy flattened                                         |
| tags                               | `tags` (`multiselect`, terms as `options`)                        | or a `tag` collection + `relation` for large vocabularies   |
| `<link>` permalink                 | a `redirect` doc `{ from, to, permanent: true }`                  | the catch-all route 301s the old URL                        |
| Yoast/RankMath meta                | `seoField()`                                                      | fill from `postmeta` if you need it                         |
| ACF fields                         | by type: `text`, `number`, `select`, `group`, `array`, `relation` | per field group                                             |

Declare the collection's **roles** explicitly: `imageField`, `summaryField`,
`bylineField`, `bodyField`, and `dateField` name the fields the public routes'
SEO tags (`cmsHead`), the home page's post cards, and the on-page editor read.

Post body block palette: `richText` (`markdown` field type) covers converted
bodies. The renderer also has built-in `hero`, `image`, `cta`, `callout`,
`code`, `columns`, and `embed` components; use `htmlToBlocks` (§5) to emit
them, or a `defineBlock` plus a renderer in the app's renderers module
(`defineRenderers({ blocks })`, named by `createRoutes(definition, { renderers })`)
for custom Gutenberg blocks.

## 4. Migrate the data

Copy `scripts/html-to-markdown.mjs`, `scripts/parse-wxr.mjs`, and
`scripts/migrate-wordpress.mjs` from this skill into the target app's `scripts/`.
Edit the `CONFIG` map in `migrate-wordpress.mjs` to match the source post types
(each maps a WXR `post_type` to a core collection, a `url(id)`, and a `row()`
field builder) and `REDIRECTS` (the redirects collection, or `null`). Then:

```bash
node scripts/migrate-wordpress.mjs ../<name>-before/export.wxr.xml --export cms-export.json
npx tanstack-cms import cms-export.json
```

It parses the WXR, resolves featured images (`_thumbnail_id` → attachment URL),
converts each body, maps category/tag terms to their slugs, creates a
`redirect` for every published item's pretty permalink, writes
`src/seed-data.ts` (exporting `seedDocuments`) and, with `--export`, a CMS
export (`format: 'tanstack-cms-export'`, `version: 1`; see `parseCmsExport` in
`packages/core/src/server/transfer.ts`). It prints the category and tag
terms — paste them into the `multiselect` `options`, since a value outside the
options fails validation. Load the content either way:

- **`tanstack-cms import <file>`** (recommended for real sites): writes into
  the configured storage with a revision per document and keeps the content
  out of the client bundle. Imports skip hooks and validation, so run the
  parity test first. `--mode replace --yes` makes re-runs exact;
  `--mode skip-existing` only adds missing docs.
- **`defineCms({ seed: { documents: seedDocuments } })`**: written when the
  store is empty (or by `tanstack-cms seed [--force]`). The worked example
  ships this way so it runs with zero setup.

Document id choice: the migrator keys each doc off the WordPress slug
(`post_name`), and redirects off `<type>-<slug>`. Keep it stable so re-runs
don't duplicate.

## 5. HTML / Gutenberg → Markdown

`scripts/html-to-markdown.mjs` (shipped here) is the reusable converter — the
WordPress counterpart to the Payload/EmDash rich-text walkers. It strips Gutenberg
block-delimiter comments (`<!-- wp:… -->`) and converts `h1`–`h6`, `p`, `br`,
`hr`, `strong`/`b`, `em`/`i`, `del`/`s`, `code`, `pre>code` (fenced, with the
language class), `a[href]`, nested `ul`/`ol`/`li`, `blockquote`,
`figure`/`img`/`figcaption`, and `<table>` (GFM) — handling **both** Gutenberg
and classic-editor bodies, and decoding HTML entities. `htmlToBlocks(html)`
emits typed core blocks (`richText`, `image`, `code`, `callout`, `columns`,
`embed`) from Gutenberg block comments instead of one Markdown string. It is
lossy by design: shortcodes, galleries, reusable blocks, and plugin blocks
degrade (note them in the gap report). `scripts/parse-wxr.mjs` is the zero-dep
WXR reader (`parseWxr`, `resolveFeaturedImages`). Self-tests:
`node scripts/html-to-markdown.mjs`, `node scripts/parse-wxr.mjs`.

## 6. Verify

- `pnpm install`, then `pnpm --filter <app> test:types` and `build`.
- **Parity test** (`src/migration.test.ts`, run by `test:lib`; copy the one in
  `examples/wordpress-after`). With a temp `dataDir` and the app's
  `cms.config` imported, assert: every migrated document passes
  `schemaFor(collection)` from `@tanstack/cms-core` (this catches terms
  missing from the options); one doc per `post`/`page` item (not attachments)
  and the right drafts, with counts hardcoded and a comment naming the WXR;
  titles, slugs, authors, terms, featured images, and a Gutenberg and a
  classic body survived; loading through the engine works
  (`seedContent({ force: true })` or `parseCmsExport` + `importContent`, then
  `listAs(ctx, { where: { categories: '<term>' } })` and `getAs`);
  and `resolveRedirect('/<old-permalink>/')` from `@tanstack/cms-core/server`
  returns the new URL. `closeStore()` after each test.
- Live check: `pnpm --filter <app> dev`, then
  `curl -X POST localhost:<port>/api/cms/v1/ops/listDocumentSummaries -H 'content-type: application/json' -d '{"collection":"post","status":"all"}'`
  (dev without `auth` runs as a local admin) and compare `total`;
  `curl -I localhost:<port>/<old-permalink>/` answers 301; open `/`,
  `/post/<id>`, and `/sitemap.xml`.
- Report counts, not just "done".

## 7. Gap report → `MIGRATION.md`

Write `MIGRATION.md` in the target app with the post-type + field conversion
tables you used, the HTML/Gutenberg coverage, how the content was loaded, and a
**gap report**. Always consider:

- **Taxonomy archives and hierarchy** — categories/tags are `multiselect`
  values (parents flattened); `/category/<slug>` and `/tag/<slug>` archive
  pages need app routes (`listAs(ctx, { where })`).
- **Media bytes** — `hero`/inline images migrate as URLs pointing at the old
  `wp-content/uploads` (or CDN). Re-home them into the media library
  (`/api/media`, local or `s3Media()`) and rewrite references before the old
  host goes away.
- **Users and authors** — WordPress users, roles, and passwords don't migrate;
  `author` is a display-name string. Configure `auth.getUser` + roles.
- **Menus / widgets / options** — `nav_menu_item`s, widgets, and `wp_options`
  (site title, theme settings) have no core analogue.
- **Custom fields / ACF / shortcodes** — `postmeta` beyond `_thumbnail_id`, ACF
  field groups, and `[shortcodes]` in content are not interpreted; decide per field.
- **Richer Gutenberg** — galleries, reusable blocks, and plugin blocks
  degrade; extend the converter as needed.
- **Comments** — not modeled; use a comment service or app collection.
- **Revision history** — only the current content migrates; history starts at
  the import.
- **Permalink structures** — the migrator redirects the exact exported
  permalinks; date-based structures or category bases with other URL shapes
  need extra `redirect` docs.

Report honestly: if something was dropped or stubbed, say so here rather than
letting "migrated" imply completeness.

## 8. Visual parity: reproducing the theme in userland

Migrating content reproduces the markup. Reproducing the _look_ is separate work,
and it follows one firm rule that comes straight from the goal of a faithful
port: **reproduce the WordPress design in the TanStack app's userland (theme
tokens, block renderers, seed, a little config), and never edit WordPress to make
matching easier.** When the source has a quirk the renderers cannot express, add
a knob to the userland (a theme token, a block field, a config array) and set it
to match. Treat WordPress as a fixed reference. The worked example is
[`examples/wp-vs-tanstack`](../../../examples/wp-vs-tanstack), which rebuilds one
WordPress/Astra site on TanStack CMS with zero changes to the WordPress install
or the CMS core.

Most of these differences hide at desktop width and only appear when the two
sites sit side by side at a tablet or phone width, so measure, do not eyeball
(see the end of this section).

### Responsive layout

**Gutenberg columns stack at a single breakpoint; Tailwind grid columns do
not.** A core `wp-block-columns` is binary: every column sits in one row at
**>=782px** and each becomes full width (one column) at **<=781px**. There is no
2-up middle state. (Exceptions: the `is-not-stacked-on-mobile` class keeps them
in a row all the way down; a second rule at 544px only adjusts column margins.) A
Tailwind grid written the usual way, `grid-cols-1 sm:grid-cols-2 lg:grid-cols-4`
(breakpoints 640 and 1024), instead shows 2-up across the whole 768-1023px band,
and 2-up again at 640-781px where WordPress has already collapsed to one column.
So at 900px the WordPress page shows four across while the ported page shows a
2x2 grid.

Match Gutenberg with a single arbitrary breakpoint instead of `sm`/`lg`:

```
- grid-cols-1 sm:grid-cols-2 lg:grid-cols-4   // Tailwind default, diverges 640-1023px
+ grid-cols-1 min-[782px]:grid-cols-4         // matches Gutenberg's stack point
```

The header and nav collapse to the mobile toggle at Astra's "below header
breakpoint", default **921px** (`min-[921px]:`), not Tailwind's 768px.

### Typography

- **Fonts come from the theme, in two places.** Match the source's web fonts by
  loading the same families through `theme.fontLinks` (rendered as `<link>` tags
  by the root route) and pointing the body token at them. Headings often use a
  second family: add a `font-heading` theme token and a one-line
  `h1,h2,h3,h4,h5,h6 { font-family: var(--cms-font-heading) }` rule so headings
  pick it up, since the core theme only wires a single body font.
- **Headings use fixed px, not fluid sizes.** Gutenberg writes an inline
  `font-size` (for example a 54px hero `<h1>`), and Astra does not scale inline
  sizes down, so the heading stays 54px at every width. A fluid
  `clamp(…, 7vw, 54px)` on the ported side renders _smaller_ at tablet widths;
  use the same fixed px.
- **Card titles inherit the theme heading weight (about 600); section headings
  are explicit (often 800).** A card `<h3>`/`<h4>` with no explicit weight in the
  Gutenberg body computes to ~600, so `font-bold` (700) on ported card titles is
  too heavy; use `font-semibold`. Headings that set an explicit `fontWeight` in
  the block markup (hero, section titles) keep it.
- **Title sizes vary per section, so make size a block field, not a constant.**
  The same visual block often carries different heading sizes on different pages
  (for example 22px, 20px, and 19px cards). Add a `titleSize` field to the block
  definition and read it in the renderer instead of hardcoding one size. That is
  the general move: when one renderer must reproduce several WordPress instances
  that differ, lift the difference into a field.
- **WordPress curls punctuation (`wptexturize`).** The live site renders straight
  apostrophes and quotes as their curly forms, a double hyphen as a long dash, and
  three dots as an ellipsis character. The exported HTML and the migrated Markdown
  keep the straight characters, so ported text looks subtly off beside a live
  site. When matching a live site, curl the seed text (word-internal apostrophes
  and paired quotes) to match.

### Page chrome

- **The page title sits flush under the header.** Astra prints the entry title
  with no space above it (0px), a small gap below (about 24px), at the heading
  color. A roomier title bar reads as wrong next to it.
- **Do not add rules WordPress does not have.** Trust rows, stat bands, and
  section boundaries in a plain Gutenberg build usually have no `border` or `<hr>`
  between them. A stray `border-b` on a ported section shows up as an extra
  divider. Add one only where the source has an actual separator block.

### Navigation

WordPress can serve **two different menus**: the desktop primary menu
(hand-ordered under Appearance > Menus) and a mobile/off-canvas menu. If the
mobile menu location was never assigned, Astra falls back to an alphabetical page
list, so the two orders differ. Reproduce this as **adjustable userland config**,
not a hardcoded array: a small `siteNav` object with a `primary` list and a
`mobile` list, each set to match the corresponding WordPress menu. Do not "fix"
the WordPress fallback to reconcile the two; match what the source actually
renders, and keep the arrays editable for the next site.

### Measure, do not eyeball

Load both sites in one window at the _same_ width and diff `getComputedStyle` on
matching elements (font-family, size, weight, line-height, color, padding, and
`grid-template-columns`). A window-width mismatch is the most common false "they
don't match", so equalize width first. Browser-automation windows are often
clamped to a minimum width, so width-dependent (mobile) layouts may need a hand
check.
