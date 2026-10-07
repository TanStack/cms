# Payload → TanStack CMS — migration report

This app is [`../payload-before`](../payload-before) (Payload v3 + SQLite) ported
to a thin [`@tanstack/cms-core`](../../packages/core) consumer. The migration has
two halves:

- **Schema** — hand-mapped in [`src/cms.config.ts`](./src/cms.config.ts).
- **Data** — generated into [`src/seed-data.ts`](./src/seed-data.ts) by
  [`scripts/migrate-from-payload.mjs`](./scripts/migrate-from-payload.mjs), which
  reads the running Payload app's REST API and converts it to the core store shape.

Re-run the data step any time (with payload-before running on :3010):

```bash
pnpm migrate:data
```

## Conversion map

### Collections

| Payload (`payload-before`) | TanStack CMS (`cms.config.ts`)         | Notes                                                |
| -------------------------- | -------------------------------------- | ---------------------------------------------------- |
| `pages` collection         | `page` collection                      | `useAsTitle: 'title'` → `titleField: 'title'`        |
| `posts` collection         | `post` collection                      |                                                      |
| `media` upload collection  | — (core image fields + media pipeline) | no separate collection; images are URL-valued fields |
| `users` auth collection    | —                                      | **gap:** the POC core has no auth                    |

### Field types

| Payload field                    | Core field                  | Notes                                                     |
| -------------------------------- | --------------------------- | --------------------------------------------------------- |
| `text`                           | `text`                      |                                                           |
| `textarea`                       | `textarea`                  |                                                           |
| `checkbox`                       | `boolean`                   |                                                           |
| `upload` (relationTo `media`)    | `image`                     | stores a media URL string; unresolved uploads become `''` |
| `richText` (Lexical), flat       | `textarea` (markdown)       | e.g. `posts.body`                                         |
| `richText` (Lexical), in a block | `richText` block `markdown` | the hard surface — see below                              |
| `blocks`                         | `blocks`                    |                                                           |

### Blocks (`pages.layout` → core block palette)

| Payload block (`blockType`) | Core block (`_type`) | Field mapping                                       |
| --------------------------- | -------------------- | --------------------------------------------------- |
| `hero`                      | `hero`               | `heading`, `subheading`, `image` (upload→image URL) |
| `richText`                  | `richText`           | Lexical `content` → `markdown`                      |
| `image`                     | `image`              | `image` (upload→URL), `caption`                     |
| `cta`                       | `cta`                | `heading`, `label`, `href`                          |

### Lexical → Markdown

The converter (`scripts/migrate-from-payload.mjs`) walks the Lexical editor state
(`root → block nodes → inline nodes`) and emits markdown:

- **Block nodes:** `paragraph`, `heading` (`h1`–`h6` → `#`…), `quote` (`>`),
  `list` (ordered/unordered) + `listitem`.
- **Inline nodes:** `text` with the format bitmask (`bold` → `**`, `italic` →
  `*`, `strikethrough` → `~~`, `code` → `` ` ``), `linebreak`, `link` →
  `[text](url)`.
- **Unknown nodes** degrade to their text content rather than being dropped.

This is lossy by design (Lexical is a richer tree than markdown); the core
`richText` block renders markdown via `react-markdown` + `remark-gfm`, so the
common formatting round-trips.

## Gap report (needs human judgment)

- **Auth / `users`** — no equivalent in the POC core; the review queue is the
  only governance surface. Out of scope.
- **Media bytes** — the seed had no uploaded files, so `hero`/`image` fields
  migrated as `''`. For real content, bytes must be re-homed through the core
  media pipeline (`/api/media`) and URLs rewritten; the converter already maps a
  resolved upload's `.url`.
- **Lexical richness** — nodes beyond those listed above (tables, custom blocks,
  relationship/upload inline nodes) are not converted; extend the walker as needed.
- **Hooks / access control** — `payload-before` uses only `access.read: () => true`;
  real apps with `beforeChange`/access functions map to core server functions +
  route authorization (not exercised here).

## What carried over for free

Everything the core ships: the admin list/editor, the block editor + public
renderer (`/p/:slug`-style `/p/:id`), the review queue, the content agent, and the
MCP / WebMCP surfaces — none of which existed in the Payload app.
