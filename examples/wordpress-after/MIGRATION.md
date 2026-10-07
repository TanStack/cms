# WordPress → TanStack CMS — migration report

This app is [`../wordpress-before/export.wxr.xml`](../wordpress-before/export.wxr.xml)
(a WordPress WXR export) ported to a thin
[`@tanstack/cms-core`](../../packages/core) consumer. The migration has two halves:

- **Schema** — hand-mapped in [`src/cms.config.ts`](./src/cms.config.ts).
- **Data** — generated into [`src/seed-data.ts`](./src/seed-data.ts) by
  [`scripts/migrate-wordpress.mjs`](./scripts/migrate-wordpress.mjs), which parses
  the WXR and converts it to the core store shape.

Re-run the data step any time (no server needed — the WXR file is the source):

```bash
pnpm migrate:data     # = node scripts/migrate-wordpress.mjs ../wordpress-before/export.wxr.xml
```

## Where this sits among the migrations

WordPress's **WXR export** is read off disk (like Starlight and EmDash — no
running server), but its bodies are **HTML / Gutenberg block markup**, so the heart
of the port is an HTML → Markdown converter
([`scripts/html-to-markdown.mjs`](./scripts/html-to-markdown.mjs)) — the WordPress
analogue of Payload's Lexical walker and EmDash's Portable Text converter. The
converter handles **both** Gutenberg (block-comment-wrapped HTML) and classic-editor
(raw HTML) bodies.

## Conversion map

### Post types → collections

| WordPress (`export.wxr.xml`)               | TanStack CMS (`cms.config.ts`) | Notes                                                                                                            |
| ------------------------------------------ | ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `page` post type                           | `page` collection              | named `page` so the core's `/p/:id` renderer + on-page agent work; body (HTML) → `blocks` (one `richText` block) |
| `post` post type                           | `post` collection              | body → flat markdown `body`; `_thumbnail_id` → `hero`                                                            |
| `attachment` items                         | —                              | used only to resolve featured-image URLs                                                                         |
| `nav_menu_item`, categories, tags, authors | —                              | no core equivalent → gap report                                                                                  |

### Fields

| WordPress                          | Core field                                  | Notes                                                                  |
| ---------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------- |
| `post_title`                       | `title` (`text`)                            |                                                                        |
| `post_name`                        | `slug` (`text`)                             | `/<slug>`                                                              |
| featured image (`_thumbnail_id`)   | `hero` (`image`)                            | resolved to the attachment URL; shows in the list view                 |
| `dc:creator`                       | `author` (`text`)                           | login resolved to channel display name (e.g. `rowan` → `Rowan Fields`) |
| `excerpt:encoded`                  | `excerpt` (`textarea`)                      |                                                                        |
| `content:encoded` (HTML/Gutenberg) | pages → `blocks`; posts → `body` (markdown) | see below                                                              |
| `wp:status`                        | `published` (`boolean`)                     | `published = status === 'publish'`                                     |

### HTML / Gutenberg → Markdown

The converter strips Gutenberg `<!-- wp:… -->` delimiters and converts the common
HTML tag set: headings `h1`–`h6`, `p`, `br`, `hr`, `strong`/`b` → `**`, `em`/`i` →
`*`, `code` → `` ` ``, `pre>code` → fenced block, `a[href]` → `[text](href)`,
`ul`/`ol`/`li` (one level), `blockquote` → `>`, `img` → `![alt](src)`. HTML
entities are decoded (both in CDATA bodies and in XML-escaped attribute values like
attachment URLs). Lossy by design; the core `richText` block renders markdown via
react-markdown + remark-gfm.

## Results (parity with the export)

- `pages`: **1** (`about`). `posts`: **5** (4 published + 1 draft
  `winter-cover-crops` → `published:false`). Attachments are not content docs.
- **2** posts resolved a featured image via `_thumbnail_id` → `hero` URL.
- Authors resolved to display names (`Rowan Fields`, `Mina Alvarez`). The
  Gutenberg post (`starting-a-garden-journal`), the code-block post
  (`composting-basics`), and the **classic-editor** post (`raised-beds`) all
  converted cleanly (headings, lists, quote, fenced code, links, inline image).

## Gap report (needs human judgment)

- **Taxonomies** — `category` (Growing/Soil) and `post_tag` (Beginner/Tomatoes)
  are parsed but dropped; the POC core has no taxonomy model. Flatten into a text
  field if needed.
- **Media bytes** — `hero`/inline images migrated as URLs (here, remote Unsplash
  URLs that render as-is). A real site's `wp-content/uploads` media must be
  re-homed through the core media pipeline (`/api/media`) and references rewritten.
- **Menus / widgets / options** — nav menus, widgets, and site options (title,
  theme) have no core analogue (none exercised here).
- **Custom fields / ACF / shortcodes** — `postmeta` beyond `_thumbnail_id`, ACF
  groups, and `[shortcodes]` are not interpreted.
- **Richer HTML** — tables, columns/groups, embeds, galleries, and reusable
  blocks degrade; extend the converter as needed.
- **Comments / users / revisions / redirects** — not modeled; the review queue is
  the only governance surface.

## What carried over for free

Everything the core ships: the admin list/editor, the block editor + public
renderer (`/p/:id`), the review queue, the content agent, and the MCP / WebMCP
surfaces — none of which a static WordPress export carries. The content is now
editable (including by the on-page agent) and review-gated.
