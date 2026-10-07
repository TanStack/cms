# Astro Starlight → TanStack CMS — migration report

This app is [`../astro-starlight-before`](../astro-starlight-before) (an Astro
[Starlight](https://starlight.astro.build) docs site) ported to a thin
[`@tanstack/cms-core`](../../packages/core) consumer. The migration has two
halves:

- **Schema** — hand-mapped in [`src/cms.config.ts`](./src/cms.config.ts).
- **Data** — generated into [`src/seed-data.ts`](./src/seed-data.ts) by
  [`scripts/migrate-starlight.mjs`](./scripts/migrate-starlight.mjs), which reads
  the Starlight content **files off disk** and converts them to the core store
  shape.

Re-run the data step any time (no server needed — Starlight content is files):

```bash
pnpm migrate:data        # = node scripts/migrate-starlight.mjs ../astro-starlight-before
```

## The easy inverse of the Payload migration

The [Payload migration](../payload-after/MIGRATION.md) fights **Lexical**: rich
text stored as a JSON editor-state tree, read from a live REST API, converted by
a Lexical→Markdown walker. Starlight is the opposite on both axes:

- Content is **already Markdown**, stored as `.md`/`.mdx` **files** — no database,
  no running server, no rich-text conversion. The body carries over 1:1.
- The only thing the core's Markdown renderer can't take is **MDX** (JSX
  components + `import`/`export`). That, plus the sidebar/nav tree, is the whole
  gap surface.

## Conversion map

### Collections

| Starlight (`astro-starlight-before`) | TanStack CMS (`cms.config.ts`) | Notes                                                                                                                                      |
| ------------------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `docs` content collection            | `page` collection              | named `page` so the core's public renderer (`/p/:id`) and on-page agent — both wired to the page-with-`blocks` convention — work unchanged |

### Frontmatter → fields

| Starlight frontmatter | Core field     | Type       | Notes                                                                            |
| --------------------- | -------------- | ---------- | -------------------------------------------------------------------------------- |
| `title`               | `title`        | `text`     | `titleField: 'title'`                                                            |
| `description`         | `description`  | `textarea` |                                                                                  |
| (file path)           | `slug`         | `text`     | derived, e.g. `start/installation.md` → `/start/installation`, `index.mdx` → `/` |
| `sidebar.label`       | `sidebarLabel` | `text`     | preserved as data; the core builds no nav (gap)                                  |
| `sidebar.order`       | `sidebarOrder` | `number`   | same                                                                             |
| `draft: true`         | `published`    | `boolean`  | inverted — `published = draft !== true`                                          |
| body (Markdown/MDX)   | `blocks`       | `blocks`   | one `richText` block, `markdown` = the flattened body                            |

Document ids are derived from the slug: root `index` → `home`; nested files →
`start-installation`, `guides-widgets`, etc. (stable across re-runs).

### MDX → Markdown

`scripts/mdx-to-markdown.mjs` flattens MDX to Markdown — the counterpart to the
Payload skill's Lexical walker, but much simpler: it drops top-level
`import`/`export` lines and unwraps JSX component tags (`<Card>…</Card>` → its
inner text). It is **code-aware** — `import` lines inside ` ``` ` fences and
`<Tag>` text inside inline-code spans are preserved, so code samples (the point
of docs) are never corrupted. The migrator prints the set of components it
flattened.

## Gap report (needs human judgment)

- **MDX components** — the migrator flattened `<Card>` and `<CardGrid>`
  (`index.mdx`). Their tags are removed and only child text survives (and it keeps
  the components' source indentation — visible on `/p/home`). To restore them,
  add a core block type + a renderer case in
  `packages/core/src/components/blocks-view.tsx`.
- **Sidebar / navigation** — Starlight derives nav from the file tree + the
  `sidebar` config in `astro.config.mjs`. The POC core has no nav builder;
  `sidebarLabel`/`sidebarOrder` are carried as fields but unused. Building a docs
  nav is app work.
- **Cross-page links** — Markdown links like `/guides/widgets/` point at
  Starlight routes; under the core the rendered page lives at `/p/guides-widgets`.
  Links are left verbatim — rewrite them if you want them live.
- **Splash / hero / banners** — `template: splash`, `hero`, `banner`, `prev`/
  `next`, `tableOfContents` frontmatter have no POC-core equivalent (none used in
  this sample beyond the plain pages).
- **i18n** — Starlight's multi-locale content trees are not modeled.
- **Auth** — no POC-core equivalent; the review queue is the only governance
  surface.

## What carried over for free

Everything the core ships and Starlight doesn't: the admin list/editor, the block
editor + public renderer (`/p/:id`), the review queue, the content agent, and the
MCP / WebMCP surfaces. The docs content itself is now editable — including by the
on-page agent — rather than being a static build.
