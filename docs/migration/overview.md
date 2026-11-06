---
title: Migration Overview
id: overview
order: 1
description: "Migrate Payload CMS, Astro Starlight, Cloudflare EmDash, WordPress, and Sanity projects to TanStack CMS with agent skills, rich-text converters, CMS exports loaded by tanstack-cms import, parity tests, and honest gap reports."
keywords:
  - tanstack cms
  - migration
  - payload migration
  - astro starlight migration
  - emdash migration
  - wordpress migration
  - sanity migration
  - lexical to markdown
  - portable text to markdown
  - wxr to markdown
---

Migrating off an existing CMS usually stalls for one of two reasons: importers choke on custom schemas and rich-text formats (Lexical JSON, Portable Text, MDX, Gutenberg HTML), or a manual rewrite copies admin routes and templates until it runs out of steam.

TanStack CMS keeps the app-specific part of a migration small:

- **The target is a TanStack Start app** whose app-specific code is `src/cms.definition.ts` (the mapped collections) and `src/cms.config.ts` (blocks, theme, and the access rules and hooks that need server code). The admin, block editor, public renderer, drafts, revisions, review queue, redirects, sitemap, HTTP API, and MCP come from `@tanstack/cms-core`, `@tanstack/cms-api`, and `@tanstack/cms-ui-react`.
- **Content moves as a CMS export** loaded with `tanstack-cms import`, so it goes straight into the configured storage.
- **Each migration is an agent skill** (`.claude/skills/*-to-tanstack-cms`) with zero-dependency converter scripts, plus a worked `examples/*-before` → `examples/*-after` pair whose `MIGRATION.md` lists the mapping and the remaining gaps, and whose parity test proves the content survived.

## Per-Product Guides

| Source | Data source | Rich text | Converter | Theme variant | Worked reference |
|---|---|---|---|---|---|
| **[Payload CMS v3](./from-payload)** | Live REST API | Lexical JSON | `lexical-to-markdown.mjs` | `blog` | `payload-before` → `payload-after` |
| **[Astro Starlight](./from-astro-starlight)** | `.md`/`.mdx` files | Markdown/MDX + frontmatter | `mdx-to-markdown.mjs`, `read-frontmatter.mjs` | `docs` | `astro-starlight-before` → `astro-starlight-after` |
| **[EmDash](./from-emdash)** | `seed/seed.json` | Portable Text | `portable-text-to-markdown.mjs` | `blog` | `emdash-before` → `emdash-after` |
| **[WordPress](./from-wordpress)** | WXR export | Gutenberg/classic HTML | `html-to-markdown.mjs`, `parse-wxr.mjs` | `blog` | `wordpress-before` → `wordpress-after` |
| **[Sanity](./from-sanity)** | NDJSON dataset export | Portable Text | `portable-text-to-markdown.mjs` (shared with EmDash) | `default`/`blog` | No worked example |

Every converter exports a `*ToMarkdown` function and a `*ToBlocks` function that emits typed core blocks instead of one Markdown string.

## What Changes Architecturally

| Layer | Typical incumbent | TanStack CMS |
|---|---|---|
| **Routes & admin** | Route files scaffolded into your app, or a separate admin app | Routes from `@tanstack/cms-ui-react`, mounted with `createRoutes(definition, spec?)` from `@tanstack/cms-ui-react/virtual-routes`; any route can be replaced (`public: { post: './my-post.tsx' }`) or dropped (`false`), and the admin can move (`admin.basePath` in the definition) |
| **Storage** | Postgres/MySQL/MongoDB, a hosted content lake, or git files | A `StorageAdapter`: `createSqliteStorage()` (`node:sqlite`) by default, `createLibsqlStorage()` from `@tanstack/cms-store-libsql` for Turso; media in `createLocalMedia()` or `createS3Media()` from `@tanstack/cms-media-s3` |
| **Schema** | Framework config, PHP post types, or Studio schemas | `defineCms({ collections, blockTypes })` with field types from `text` to `relation`, `group`, and `array`, plus `required`, `unique`, `index`, `defaultValue`, `validate`, and field access |
| **Rich text** | Lexical, Portable Text, or Gutenberg HTML | GitHub-Flavored Markdown plus typed `blocks` |
| **Access** | Per-product rules | Roles (`viewer`, `author`, `editor`, `admin`, or custom) narrowed by collection and field rules; published content is public |
| **Workflow** | Varies | Drafts on published documents, revisions, scheduling, and a review queue (`/review`) for authors and every agent write |
| **APIs & agents** | REST/GraphQL, plugins | `/api/cms/v1` (OpenAPI 3.1), `@tanstack/cms-client`, MCP at `/api/mcp`, and WebMCP through `unstable_WebMcpBadge` |

## The Migration Pattern

### 1. Scaffold

Run `npx tanstack-cms init` in a TanStack Start app (from `@tanstack/cms-cli`), or copy [`examples/blog`](https://github.com/TanStack/tanstack-cms/blob/main/examples/blog). Dependencies are `@tanstack/cms-core` and `@tanstack/cms-ui-react` (which brings `@tanstack/cms-api`); `vite.config.ts` adds `tanstackCms()` from `@tanstack/cms-ui-react/vite` and passes `createRoutes(definition)` to `tanstackStart({ router: { virtualRouteConfig } })`, with `definition` imported from `src/cms.definition.ts`.

### 2. Map the schema (`src/cms.definition.ts`)

Write the collections in `src/cms.definition.ts` with `defineCmsDefinition`, importing only `@tanstack/cms-core/definition`, and the rest in `src/cms.config.ts` with `defineCms(definition, { blockTypes, theme, … })`. The per-CMS guides show one `defineCms({ … })` config for brevity; that form works too.

- Map block-based or docs pages to a **`page`** collection with a `blocks` field, so `/p/$id`, the docs layout, and the on-page editor work.
- Map articles to a **`post`** collection, so `/post/$id` and the blog home work.
- Give public collections a `path` so they appear in `/sitemap.xml`, and add `redirectsCollection()` for old URLs.
- Set `theme: { name, tagline, variant, tokens, fontLinks, footer }` to keep the site's look.

### 3. Convert and load the content

Run the skill's migrator with `--export cms-export.json`, then:

```bash
npx tanstack-cms import cms-export.json                 # merge (default)
npx tanstack-cms import cms-export.json --mode replace --yes
```

`tanstack-cms import` writes into the configured storage with a revision per document and keeps the content out of the client bundle. Imports are a restore path: they skip hooks, validation, and the review queue, which is why the parity test (next step) runs first. `--mode skip-existing` adds only missing documents.

The migrators also write `src/seed-data.ts`. Passing it as `defineCms({ seed: { documents: seedDocuments } })` loads it into an empty store, or on `tanstack-cms seed --force`. The worked examples ship this way so they run with no setup; because `cms.config.ts` is also loaded in the browser, prefer import for real sites.

### 4. Verify and report

1. `test:types` (`tsc --noEmit`) and `build`.
2. A **parity test** (`src/migration.test.ts`, run by `test:lib`) in each worked example. Against a temp `dataDir`, it checks that every migrated document passes `schemaFor(collection)` from `@tanstack/cms-core`, that per-collection counts match the source (hardcoded with a comment naming where they came from), that key fields survived, and that `seedContent()` or `importContent()` from `@tanstack/cms-core/server` loads documents that `queryDocumentsAs(ctx, …)` and `readDocumentAs(ctx, …)` can read, with relations and redirects resolving.
3. A live check: `POST /api/cms/v1/ops/listDocumentSummaries` with `{"collection":"post","status":"all"}` returns `total` to compare with the source; then open the pages, old URLs, and `/sitemap.xml`.
4. `MIGRATION.md` with the mapping tables and a **gap report** of everything dropped, flattened, or left for a person to decide.

## Gaps Common to Every Migration

- **Users and passwords** don't migrate. Configure `auth: { getUser }` against your identity provider and map roles; without `auth`, the admin only works in development.
- **Media bytes** migrate as URLs to the old host until they are uploaded into the media library and references are rewritten.
- **Revision history** starts at the import.
- **Custom admin UI** (Payload components, Sanity inputs, WordPress plugins) doesn't carry over automatically; custom field inputs (a field's `input`, bound with `defineRenderers({ inputs })`) and custom field types (`defineFieldType()`, with `defineRenderers({ fieldTypes })`) are supported, while full view/layout overrides are rebuilt in routes or plugins (`definePlugin({ definition, runtime })`).

## Next Steps

- [From Payload CMS](./from-payload)
- [From Astro Starlight](./from-astro-starlight)
- [From EmDash](./from-emdash)
- [From WordPress](./from-wordpress)
- [From Sanity](./from-sanity)
- [Agent skills](../getting-started/agent-skills)
