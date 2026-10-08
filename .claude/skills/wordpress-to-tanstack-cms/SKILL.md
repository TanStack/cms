---
name: wordpress-to-tanstack-cms
description: Migrate a WordPress site to TanStack CMS (@tanstack/cms-core). Use when the user asks to port/migrate/convert a WordPress site, its posts/pages, or a WXR export to TanStack CMS, or mentions the "WordPress migration", WXR, or Gutenberg. Produces a thin core-consumer app with mapped collections/blocks, migrated content (Gutenberg/HTML → markdown, featured images resolved), verification, and a gap report.
---

# WordPress → TanStack CMS migration

Port a [WordPress](https://wordpress.org) site onto
[`@tanstack/cms-core`](../../../packages/core): the source becomes a _thin
consumer_ app whose only app-specific code is a `cms.config.ts` (the mapped
schema) and a `seed-data.ts` (the migrated content). Everything else — admin UI,
block editor, public renderer, review queue, MCP/WebMCP — comes from the package.

The worked reference is
[`examples/wordpress-before`](../../../examples/wordpress-before) (a WordPress
**WXR export**) and
[`examples/wordpress-after`](../../../examples/wordpress-after) (the result +
`MIGRATION.md`). When in doubt, read those.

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

- A TanStack CMS monorepo exposing `@tanstack/cms-core` (this repo). The target
  app is created under `examples/<name>-after` (or wherever the user wants).
- A WordPress **WXR export** (`*.xml`). You do **not** need to run WordPress.

## 1. Discover the source

Read the WXR. Inventory:

- **`<wp:author>`** blocks (channel level) — `author_login` → `author_display_name`
  (items reference the login in `<dc:creator>`).
- **`<wp:category>` / `<wp:tag>`** — the taxonomy terms.
- **`<item>`s** by `<wp:post_type>`: `post`, `page`, `attachment` (media),
  `nav_menu_item` (menus), plus any custom post types. For content items note
  `<wp:status>` (publish/draft/private), `<wp:post_name>` (slug),
  `<content:encoded>` (the HTML body — Gutenberg if it has `<!-- wp:… -->`
  comments), `<excerpt:encoded>`, and `<wp:postmeta>` (esp. `_thumbnail_id`, the
  featured-image attachment id).
- Whether bodies are Gutenberg or classic, and which custom fields / plugins
  (ACF, shortcodes) appear — these drive the gap report.

## 2. Scaffold the target app

Copy the shape of [`examples/blog`](../../../examples/blog) — the canonical thin
consumer (identical to the other migration skills' §2). Create in
`examples/<name>-after`: `package.json` (deps `@tanstack/cms-core`
(`workspace:*`), `@tanstack/cms-ui-react` (`workspace:*`),
`@tanstack/react-router`, `@tanstack/react-start`, `nitro`,
`react`, `react-dom`; devDeps vite, `@vitejs/plugin-react`, `@tailwindcss/vite`,
`tailwindcss`, `@tanstack/router-plugin`, typescript, node/react types; a free
port + a `migrate:data` script), `vite.config.ts` (`cmsVirtualRoutes()` from
`@tanstack/cms-ui-react/virtual-routes`, `@tanstack/cms-core` and
`@tanstack/cms-ui-react` in `ssr.noExternal`),
`tsconfig.json` (extends `../../tsconfig.base.json`), and `src/router.tsx`
(`import './cms.config'` then build the router). The WXR source (`<name>-before`)
is just the export file + a README — not a workspace app.

## 3. Map the schema → `src/cms.config.ts`

Write `cms.config.ts` calling `defineCms({ collections, blockTypes, seed })`.

**Post types → collections.** Map the `page` post type to a core collection
**named `page` with a `blocks` field** (so the public renderer `/p/:id` + on-page
agent, wired to that convention, work). Map `post` to a core `post` collection.
Custom post types → their own collections.

**Fields** (WordPress → core):

| WordPress                          | core field                                                                            | Notes                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `post_title`                       | `title` (`text`)                                                                      | `titleField: 'title'`                                      |
| `post_name`                        | `slug` (`text`)                                                                       |                                                            |
| featured image (`_thumbnail_id`)   | `hero` (`image`)                                                                      | resolved to the attachment URL (shows in list view)        |
| `dc:creator`                       | `author` (`text`)                                                                     | login resolved to display name                             |
| `excerpt:encoded`                  | `excerpt` (`textarea`)                                                                |                                                            |
| `content:encoded` (HTML/Gutenberg) | `body` (`textarea`, markdown) for posts; a `richText` block inside `blocks` for pages | see §5                                                     |
| `wp:status`                        | `published` (`boolean`)                                                               | `published = status === 'publish'` (draft/private → false) |
| categories / tags                  | —                                                                                     | no core taxonomy → gap (or flatten to a text field)        |

## 4. Migrate the data → `src/seed-data.ts`

Copy `scripts/html-to-markdown.mjs`, `scripts/parse-wxr.mjs`, and
`scripts/migrate-wordpress.mjs` from this skill into the target app's `scripts/`.
Edit the `CONFIG` map in `migrate-wordpress.mjs` to match the source post types
(each maps a WXR `post_type` to a core collection + a `row()` field builder).
Then:

```bash
node scripts/migrate-wordpress.mjs ../<name>-before/export.wxr.xml
```

It parses the WXR, resolves featured images (`_thumbnail_id` → attachment URL),
converts each body, and writes `src/seed-data.ts` exporting `seedDocuments`. Wire
it in: `defineCms({ collections, blockTypes, seed: { documents: seedDocuments } })`.
Shipping content as the committed `seed` means it regenerates into `.data/` on
first run — no database in the target app.

Document id choice: the migrator keys each core doc off the WordPress slug
(`post_name`). Keep it stable so re-runs don't duplicate.

## 5. HTML / Gutenberg → Markdown

`scripts/html-to-markdown.mjs` (shipped here) is the reusable converter — the
WordPress counterpart to the Payload/EmDash rich-text walkers. It strips Gutenberg
block-delimiter comments (`<!-- wp:… -->`) and converts the common HTML tag set:
`h1`–`h6`, `p`, `br`, `hr`, `strong`/`b`, `em`/`i`, `code`, `pre>code` (fenced),
`a[href]`, `ul`/`ol`/`li` (one level), `blockquote`, `img` — handling **both**
Gutenberg and classic-editor bodies, and decoding HTML entities. It is lossy by
design: deeply nested lists, tables, columns, embeds, and shortcodes degrade (note
them in the gap report). `scripts/parse-wxr.mjs` is the zero-dep WXR reader
(`parseWxr`, `resolveFeaturedImages`). Run either directly for a self-test:
`node scripts/html-to-markdown.mjs`, `node scripts/parse-wxr.mjs`.

## 6. Verify

- `pnpm install` at the repo root (links the new workspace app).
- `pnpm --filter <name>-after test:types` — green. (`routeTree.gen.ts` exists only
  after a first `pnpm dev`; generate it then re-check.)
- `pnpm --filter <name>-after dev`, then **parity-check against the WXR**:
  - `POST /api/cms {"op":"list_documents"}` returns one doc per published/draft
    `post`/`page` item (not attachments), with matching titles and `published`
    flags (`status` other than `publish` → `published:false`).
  - Spot-check a Gutenberg post, a classic-editor post, and the page's `blocks`
    (`read_document`) to confirm headings, lists, quotes, code, links, and images
    survived, and that featured images resolved to URLs.
  - `/p/<id>` renders.
- Report counts, not just "done".

## 7. Gap report → `MIGRATION.md`

Write `MIGRATION.md` in the target app with the post-type + field conversion
tables you used, the HTML/Gutenberg coverage, and a **gap report**. Always
consider:

- **Taxonomies** — categories/tags have no core model; dropped (or flatten into a
  text field). Hierarchical categories especially.
- **Media bytes** — `hero`/inline images migrate as URLs pointing at the old
  `wp-content/uploads` (or CDN). Self-hosted media must be re-homed through the
  core media pipeline (`/api/media`) and references rewritten.
- **Menus / widgets / options** — `nav_menu_item`s, widgets, and `wp_options`
  (site title, theme settings) have no core analogue.
- **Custom fields / ACF / shortcodes** — `postmeta` beyond `_thumbnail_id`, ACF
  field groups, and `[shortcodes]` in content are not interpreted; decide per field.
- **Richer HTML** — tables, columns/groups, embeds (`wp:embed`), galleries, and
  reusable blocks degrade; extend the converter as needed.
- **Comments / users / revisions / redirects** — not modeled; the review queue is
  the only governance surface.

Report honestly: if something was dropped or stubbed, say so here rather than
letting "migrated" imply completeness.
