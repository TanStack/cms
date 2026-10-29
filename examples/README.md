# Examples

Each example is a TanStack Start app. Most use TanStack CMS end to end: they
supply a content model (collections and block palette) through `defineCms` in
`src/cms.config.ts`, and get the engine, admin UI, and routes from the
`@tanstack/cms-*` packages. Start with [`blog`](./blog).

| Example                                            | Port | What it shows                                                                                        |
| -------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------- |
| [`blog`](./blog)                                   | 3003 | The reference app: posts, pages, blocks, AI editing, and the Playwright E2E suite (`pnpm test:e2e`). |
| [`blog-voting`](./blog-voting)                     | 3004 | Adding your own collection (votes), server functions, and an extra route alongside the CMS routes.   |
| [`payload-after`](./payload-after)                 | 3011 | A Payload v3 site migrated to TanStack CMS.                                                          |
| [`astro-starlight-after`](./astro-starlight-after) | 3013 | An Astro Starlight docs site migrated to TanStack CMS.                                               |
| [`emdash-after`](./emdash-after)                   | 3015 | An EmDash blog migrated to TanStack CMS.                                                             |
| [`wordpress-after`](./wordpress-after)             | 3016 | A WordPress site (WXR export) migrated to TanStack CMS.                                              |
| [`data-markdown`](./data-markdown)                 | 3020 | Markdown files mounted via `markdownStorage()` and queried as a TanStack DB collection.              |
| [`data-sqlite`](./data-sqlite)                     | 3021 | A CMS collection as a live, writable TanStack DB collection, next to the admin.                      |
| [`data-ecommerce`](./data-ecommerce)               | 3022 | One live query joining CMS copy with mocked PIM, pricing, and inventory services.                    |

| [`picks`](./picks) | 3023 | Standalone faceted search controls over a CMS guitar-pick catalog, with optional flag-gated AI. |
| [`crm`](./crm) | 3024 | Agentic personal CRM: recall people by what they do, deep-snoop enrichment with per-field provenance, read-only `/ask` Q&A chat, and hosted MCP (`/api/mcp`). |

Run one with `pnpm --filter <name> dev`.

## Data layer

The `data-*` examples show TanStack DB as the app's data layer, from the
simplest source to the most distributed: files on disk, the CMS store, and the
CMS alongside other services. Each one reads with `useLiveQuery`; only the
collection definitions change. See
[Data Layer with TanStack DB](../docs/architecture/data-layer.md).

## Migration pairs

Each `*-after` app sits next to the source it was migrated from, so the
conversion is visible side by side, and each carries a `MIGRATION.md` with its
field map and gap report. The pairs span the range of source formats, from rich
text that needs a converter to Markdown that doesn't:

- **Payload** (`payload-before` on 3010 → `payload-after`): `payload-before` is
  a runnable Payload v3 + SQLite CMS. The migration converts **Lexical** editor
  state to Markdown over the live REST API. Skill:
  [`payload-to-tanstack-cms`](../.claude/skills/payload-to-tanstack-cms/SKILL.md).
- **Astro Starlight** (`astro-starlight-before` on 3012 →
  `astro-starlight-after`): bodies are already Markdown files on disk, so the
  migrator needs no server and no rich-text conversion; the gaps are MDX
  components and the sidebar tree. Skill:
  [`astro-starlight-to-tanstack-cms`](../.claude/skills/astro-starlight-to-tanstack-cms/SKILL.md).
- **EmDash** (`emdash-before` on 3014 → `emdash-after`): a blog scaffolded with
  `npm create emdash`. Rich text is **Portable Text** (structured JSON that needs
  a converter), read from EmDash's `seed/seed.json`. Skill:
  [`emdash-to-tanstack-cms`](../.claude/skills/emdash-to-tanstack-cms/SKILL.md).
- **WordPress** (`wordpress-before` → `wordpress-after`): the source is a
  **WXR export** whose bodies are HTML and Gutenberg block markup; featured
  images resolve through `_thumbnail_id`. Skill:
  [`wordpress-to-tanstack-cms`](../.claude/skills/wordpress-to-tanstack-cms/SKILL.md).

`emdash-before` is a standalone npm project outside the pnpm workspace, and
`wordpress-before` is an export file rather than an app; see their READMEs.
