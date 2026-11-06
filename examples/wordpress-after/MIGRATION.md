# WordPress → TanStack CMS — migration report

This app is [`../wordpress-before/export.wxr.xml`](../wordpress-before/export.wxr.xml)
(a WordPress WXR export) ported to TanStack CMS 1.0 (`@tanstack/cms-core` +
`@tanstack/cms-ui-react`). The migration has two halves:

- **Schema** — hand-mapped in [`src/cms.definition.ts`](./src/cms.definition.ts)
  (the collections) and [`src/cms.config.ts`](./src/cms.config.ts) (the block
  palette).
- **Data** — generated into [`src/seed-data.ts`](./src/seed-data.ts) by
  [`scripts/migrate-wordpress.mjs`](./scripts/migrate-wordpress.mjs), which
  parses the WXR (no running WordPress needed).

The general-purpose version of this workflow is the
[`wordpress-to-tanstack-cms` skill](../../.claude/skills/wordpress-to-tanstack-cms/SKILL.md).

## Loading the content

```bash
pnpm --filter wordpress-after migrate:data   # regenerates src/seed-data.ts
node scripts/migrate-wordpress.mjs ../wordpress-before/export.wxr.xml --export cms-export.json
```

The example ships the documents as `defineCms({ seed })`, written into
`.data/cms.db` when the store is empty, so it runs with zero setup. For a
real site, load the export with `tanstack-cms import cms-export.json` (from
`@tanstack/cms-cli`, run in the app directory) so the content lives only in
storage. Imports skip hooks and validation, which is what the parity test
covers.

## Where this sits among the migrations

The WXR export is read off disk (like Starlight and EmDash), but bodies are
**HTML / Gutenberg block markup**, converted by
[`scripts/html-to-markdown.mjs`](./scripts/html-to-markdown.mjs) — the
analogue of Payload's Lexical walker and EmDash's Portable Text converter. It
handles both Gutenberg and classic-editor bodies.

## Conversion map

### Post types → collections

| WordPress (`export.wxr.xml`) | TanStack CMS (`cms.definition.ts`)   | Notes                                                                                        |
| ---------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------- |
| `page` post type             | `page`                               | Body → one `richText` block; `path` → `/p/<id>`                                              |
| `post` post type             | `post`                               | Body → `body`; `path` → `/post/<id>`; `admin.columns: ['author', 'categories', 'published']` |
| permalinks (`<link>`)        | `redirect` (`redirectsCollection()`) | Published items only; 301 to the new URL                                                     |
| `attachment` items           | —                                    | Used to resolve featured-image URLs                                                          |
| categories, tags             | `post.categories`, `post.tags`       | `multiselect`; term `nicename` as value, name as label                                       |
| authors                      | `post.author`                        | Display name                                                                                 |

### Fields

| WordPress                          | Core field                                    | Notes                                                    |
| ---------------------------------- | --------------------------------------------- | -------------------------------------------------------- |
| `post_title`                       | `title` (`text`, required)                    |                                                          |
| `post_name`                        | `slug` (`text`, unique)                       | Stored as `/<post_name>`; the id is the bare `post_name` |
| featured image (`_thumbnail_id`)   | `hero` (`image`)                              | Resolved to the attachment URL                           |
| `dc:creator`                       | `author` (`text`)                             | `rowan` → `Rowan Fields`                                 |
| `excerpt:encoded`                  | `excerpt` (`textarea`)                        |                                                          |
| `content:encoded` (HTML/Gutenberg) | pages → `blocks`; posts → `body` (`richtext`) |                                                          |
| `<category domain="category">`     | `categories` (`multiselect`: growing, soil)   |                                                          |
| `<category domain="post_tag">`     | `tags` (`multiselect`: beginner, tomatoes)    |                                                          |
| `wp:status`                        | `published`                                   | `status === 'publish'`                                   |

### HTML / Gutenberg → Markdown

The converter strips Gutenberg comments and converts headings, paragraphs,
line breaks, rules, bold/italic/strikethrough, inline code, fenced code (with
the language class), links, nested lists, blockquotes, figures/images, and
tables (GFM). Entities are decoded in bodies and in XML-escaped attributes
such as attachment URLs.

## Changes in the 1.0 revalidation

- `cms.config.ts`: `required` titles, `unique` slugs, `richtext` post body,
  `markdown` richText block field, `path` on both collections,
  `admin.columns`, the `categories` and `tags` multiselects, and
  `redirectsCollection()` in `collections`.
- `scripts/parse-wxr.mjs`: items now carry `categorySlugs` and `tagSlugs`.
- `scripts/migrate-wordpress.mjs`: maps terms, writes a `redirect` per
  published permalink, takes `--export <file>`, and prints the term lists.
- `src/seed-data.ts`: regenerated — posts gained `categories`/`tags`, 5
  redirects were added, and ordered lists are now numbered 1, 2, 3 (the old
  seed predated the converter's ordered-list fix and had 1, 1, 1).
- Added the parity test [`src/migration.test.ts`](./src/migration.test.ts)
  (`pnpm --filter wordpress-after test:lib`) with a plain
  [`vitest.config.ts`](./vitest.config.ts).

## Parity test

Against a temp `dataDir`, `src/migration.test.ts` checks:

- every document passes `schemaFor(collection)` (so every term is among the
  options);
- counts match `wordpress-before/export.wxr.xml`: **1 page** (published),
  **5 posts** (4 published; `winter-cover-crops` is a draft), and
  **5 redirects** (one per published item); the 2 attachments are not
  documents;
- titles, slugs, authors, terms, the 2 featured images, and the Gutenberg,
  code-block, and classic-editor bodies survived;
- `seedContent({ force: true })` and `importContent()` load 11 documents;
  `queryDocumentsAs(ctx, { where: { categories: 'growing' } })` finds 3 posts; and
  `resolveRedirect()` maps `/starting-a-garden-journal/` to
  `/post/starting-a-garden-journal` and `/about` to `/p/about` (301), while
  the draft has none.

## Gap report

- **Taxonomy archives** — `/category/<slug>` and `/tag/<slug>` pages need app
  routes; WordPress's category hierarchy would flatten (this export has none).
- **Media bytes** — images are remote Unsplash URLs that render as-is; a real
  site's `wp-content/uploads` must be uploaded to the media library and
  references rewritten.
- **Users** — WordPress users and passwords don't migrate; `author` is a
  display name. No `auth` is configured, so the admin works only outside
  production.
- **Menus / widgets / options** — not migrated (none in this export).
- **Custom fields / ACF / SEO plugins / shortcodes** — not interpreted.
- **Richer Gutenberg** — galleries, reusable blocks, and plugin blocks degrade.
- **Comments and revision history** — not imported.
- **Scheduled posts** — `future` status isn't mapped to `publishAt`.
- **Absolute internal links** — body links such as
  `https://gardenpath.example/composting-basics` keep the old host; the
  redirects only help once that domain points at this app, so rewrite them
  to `/post/<id>` for a domain change.
