# EmDash → TanStack CMS — migration report

This app is [`../emdash-before`](../emdash-before) (a real EmDash blog on Astro +
SQLite) ported to a thin [`@tanstack/cms-core`](../../packages/core) consumer. The
migration has two halves:

- **Schema** — hand-mapped in [`src/cms.config.ts`](./src/cms.config.ts).
- **Data** — generated into [`src/seed-data.ts`](./src/seed-data.ts) by
  [`scripts/migrate-emdash.mjs`](./scripts/migrate-emdash.mjs), which reads
  EmDash's `seed/seed.json` and converts it to the core store shape.

Re-run the data step any time (no server needed — the seed file is the source):

```bash
pnpm migrate:data     # = node scripts/migrate-emdash.mjs ../emdash-before/seed/seed.json
```

## Where this sits among the migrations

EmDash combines the hard parts and the easy parts of the other two:

- **Like Payload:** rich text is a structured tree, not Markdown. EmDash's
  **Portable Text** is the analogue of Payload's Lexical, so the heart of the port
  is a Portable Text → Markdown converter
  ([`scripts/portable-text-to-markdown.mjs`](./scripts/portable-text-to-markdown.mjs)).
- **Like Starlight:** the source is read **off disk**. EmDash's content REST API
  requires auth, but its `seed/seed.json` is the canonical, auth-free, reproducible
  export of the whole site — so the migrator reads that file, no running EmDash.

## Conversion map

### Collections

| EmDash (`seed.json`)                              | TanStack CMS (`cms.config.ts`) | Notes                                                                                                  |
| ------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `pages` collection                                | `page` collection              | named `page` so the core's `/p/:id` renderer + on-page agent work; `content` (portableText) → `blocks` |
| `posts` collection                                | `post` collection              | `content` (portableText) → flat markdown `body`; `featured_image` → `hero` (shows in list view)        |
| taxonomies / bylines / menus / widgets / sections | —                              | no core equivalent → gap report                                                                        |

### Field types

| EmDash field                     | Core field                      | Notes                                     |
| -------------------------------- | ------------------------------- | ----------------------------------------- |
| `string` (title, slug)           | `text`                          |                                           |
| `text` (excerpt)                 | `textarea`                      |                                           |
| `image` (`featured_image`)       | `image`                         | `$media.url` → URL string; `''` if absent |
| `portableText` (pages `content`) | `blocks` → one `richText` block | see below                                 |
| `portableText` (posts `content`) | `textarea` (markdown)           | flat `body`                               |
| entry `status`                   | `boolean` `published`           | `published = status === 'published'`      |

### Portable Text → Markdown

The converter walks the Portable Text array and emits Markdown:

- **blocks:** `style` normal / `h1`–`h6` (→ `#`…) / `blockquote` (→ `>`);
  `listItem` bullet|number with `level` (nested lists).
- **spans:** decorator `marks` (`strong`→`**`, `em`→`*`, `code`→`` ` ``,
  `strike-through`→`~~`; `underline` → plain text) and annotation `marks` resolved
  against the block's `markDefs` (`link` → `[text](href)`).
- **image / code / gallery** blocks → Markdown image / fenced code / image list.

Lossy by design (Portable Text is a richer tree than Markdown); the core `richText`
block renders markdown via react-markdown + remark-gfm. The demo content uses
paragraphs + `h2` headings, all of which round-trip; the converter's self-test
exercises the full span/list/link/image/code surface.

## Results (parity with the seed)

- `pages`: **1** (`about`). `posts`: **8** (7 published + 1 draft
  `work-in-progress` → `published:false`).
- All posts carry their `featured_image` as a `hero` URL (the demo's are remote
  Unsplash images). `## ` headings from Portable Text `h2` blocks survived.

## Gap report (needs human judgment)

- **Taxonomies** — `category`/`tag` (hierarchical categories + flat tags) are
  dropped; the POC core has no taxonomy model. Flatten into a text field if needed.
- **Bylines / authors** — EmDash's multi-author `bylines` (with role labels) have
  no core equivalent; dropped.
- **Menus / widget areas / sections / settings** — site-chrome config (primary nav,
  sidebar/footer widgets, reusable content sections) has no core analogue.
- **Media bytes** — `featured_image` migrated as URLs. The demo's are remote
  Unsplash URLs that render as-is; self-hosted EmDash media would need re-homing
  through the core media pipeline (`/api/media`) and references rewritten.
- **Richer Portable Text** — only `block`/`image`/`code`/`gallery` are converted;
  any custom Portable Text block type is dropped and the migrator prints its
  `_type`. (None in this demo.)
- **Auth / revisions / scheduling** — EmDash collection `supports`
  (drafts/revisions/preview/scheduling/seo) beyond draft-vs-published aren't
  modeled; the review queue is the only governance surface.

## What carried over for free

Everything the core ships: the admin list/editor, the block editor + public
renderer (`/p/:id`), the review queue, the content agent, and the MCP / WebMCP
surfaces. EmDash is itself agent-ready (it ships an MCP server and agent skills),
so this is a like-for-like move onto a schema-driven, review-gated engine.
