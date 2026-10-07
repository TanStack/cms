---
title: From EmDash
id: from-emdash
order: 4
description: "Migrate a Cloudflare EmDash CMS site to @tanstack/cms-core: compare architectural approaches, pros and cons, supported vs. unsupported features, and convert seed.json and Portable Text."
keywords:
  - tanstack cms
  - emdash migration
  - portable text to markdown
  - cloudflare emdash
  - emdash-to-tanstack-cms
  - emdash vs tanstack cms
---

This guide ports an **EmDash** site (Cloudflare's Astro-native CMS) onto `@tanstack/cms-core`.

- **Claude Code skill**: [`.claude/skills/emdash-to-tanstack-cms/SKILL.md`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/emdash-to-tanstack-cms/SKILL.md)
- **Worked example**: `examples/emdash-before` (`:3014`) → `examples/emdash-after` (`:3015`)

## Architectural Differences: Cloudflare EmDash vs. TanStack CMS

EmDash and TanStack CMS are the two closest neighbours in the agent-native CMS space — both ship built-in MCP servers, agent skills, and SQLite-backed storage. However, they differ sharply in how schemas, rich text, visual editing, and AI governance are architected:

| Architectural Layer | Cloudflare EmDash (1.0) | TanStack CMS (`@tanstack/cms-core`) |
|---|---|---|
| **Framework & Routing** | Built on **Astro** with custom Astro integration routes and page templates (`src/pages/**`, `src/layouts/**`) in your repo | Built on **TanStack Start + TanStack Router**; all public, admin, and API routes are served directly from `node_modules/@tanstack/cms-core/src/routes` |
| **Database & Schema Source** | SQLite (`data.db`) / Cloudflare D1 initialized via `.emdash/migrations.json` and `seed/seed.json` (`collections[]` JSON descriptors) | Built-in **`node:sqlite` (`DatabaseSync` WAL)** at `<dataDir>/cms.db` driven by TypeScript schema-as-code (`defineCms({ collections, blockTypes })`) |
| **Rich-Text Format** | **Portable Text** JSON AST (`_type: 'block'`, `children` spans, `markDefs` annotations) | **GitHub-Flavored Markdown** (with GFM tables and callout alerts) + typed `blocks` (`richText`, `image`, `code`, `callout`, `columns`, `embed`, `cta`) |
| **Authoring & Visual Editing** | Separate admin UI forms + external MCP tool calls | **On-Page Visual + AI Editor** (`Ctrl`/`⌥`+click any block or field directly on the live page) + `/edit/$collection/$id` + conversational `/agent` |
| **Agent Surfaces** | HTTP MCP server | **Three unified surfaces from one `opSchemas` registry**: in-app `/agent`, HTTP MCP (`/api/mcp`), and in-page browser WebMCP (`WebMcpBadge`) |
| **AI Governance** | Entry `status` (`draft` vs. `published`); agent writes update database records directly | **Mandatory store-level review gate (`/review`)**: every agent tool write stages a `Pending` diff with `before`/`after` snapshots and requires human approval |
| **Media & AI Images** | `$media` / asset references | URL-valued `'image'` fields backed by `/api/media/$name` + built-in Gemini ("Nano Banana") text-to-image and in-place image editing |

## Pros & Cons of Migrating from EmDash

### Pros

- **True on-page visual + AI editing**: Instead of editing Portable Text inside a separate admin form, editors hold `Ctrl`/`⌥` and click any heading, paragraph, callout, or image directly on `/p/$id` or `/post/$id` to edit inline or rewrite with AI in place.
- **Store-enforced human approval for AI agents**: While EmDash exposes an MCP server, TanStack CMS routes every agent write (`content-agent`, `mcp`, `webmcp`) through `/review` before it can modify live documents, complete with numbered SQLite revisions and one-click rollback.
- **No Portable Text AST complexity**: Portable Text requires custom serializers for every span mark and annotation. Converting Portable Text to GitHub-Flavored Markdown + flat typed CMS blocks makes content trivial to inspect, diff, and edit.
- **Auth-free, deterministic offline migration**: Because EmDash stores a canonical `seed/seed.json` containing both its collection schemas and content entries, the migration runs completely off disk without booting an EmDash server or configuring API tokens.

### Cons & Tradeoffs

- **Sandboxed plugin ecosystem & WordPress-style site chrome**: EmDash models `menus`, `widgetAreas`, `sections`, and sandboxed app-permission plugins as first-class database primitives. TanStack CMS handles site chrome declaratively through `defineCms({ theme })` and `SiteShell` rather than database-driven widget areas.
- **Multi-author `bylines` with role credits**: EmDash includes a dedicated `bylines` model supporting multiple credited contributors per post with custom roles; in TanStack CMS, authors are modeled as a `'text'` field or a `'relation'` (`many: true`) to an `author` collection.
- **Cloudflare Workers / D1 runtime coupling**: EmDash is tailored for Cloudflare Workers + D1 bindings, whereas `@tanstack/cms-core` defaults to Node's built-in `node:sqlite` (`DatabaseSync` WAL) for zero-config self-hosting and local development.

## What Is Supported vs. What Is Not Supported

### Supported (Automatic via Skill & Converter)

- **Offline `seed/seed.json` Parsing**: Reads `collections[]` and `content` directly off disk without needing a running EmDash server.
- **Collections (`pages`, `posts`, custom collections)**: Mapped to `@tanstack/cms-core` `page` and `post` collections keyed deterministically by each entry's `slug`.
- **Field Types**:
  - `string`, `slug`, `url` → `'text'`
  - `text` (e.g. `excerpt`) → `'textarea'`
  - `number`, `integer` → `'number'`
  - `boolean` → `'boolean'`
  - `image`, `file` (`featured_image`) → `'image'` (extracts `$media.url` or `asset.url`)
  - `select` / enum → `'select'` or `'multiselect'`
  - `reference` / relation → `'relation'`
  - `date` / `datetime` → `'date'` / `'datetime'`
  - Entry envelope `status` → `'boolean'` (`published = entry.status === 'published'`)
- **Portable Text → GFM & Blocks (`scripts/portable-text-to-markdown.mjs`)**:
  - **Prose (`portableTextToMarkdown`)**: `_type: 'block'` styles (`normal`, `h1`–`h6` → `#`–`######`, `blockquote` → `>`), nested `listItem` (`bullet` / `number` with `level`), span decorators (`strong` → `**`, `em` → `*`, `code` → `` ` ``, `strike-through` → `~~`), `markDefs` link annotations (`[text](href)`), `image` (with optional italicized caption), `code` fences with `language`, `gallery` image lists, **GFM pipe tables** (`_type: 'table'`), and **GitHub callout alerts** (`_type: 'callout' | 'note' | 'alert'` → `> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`, `> [!CAUTION]`).
  - **Structured Blocks (`portableTextToBlocks`)**: Preserves structured Portable Text blocks by emitting typed `@tanstack/cms-core` blocks (`richText`, `image`, `code`, `callout`, `columns`, `embed`, `cta`).

### Partially Supported (Requires Configuration or Manual Adaptation)

- **Taxonomies (`taxonomies` in `seed.json`)**: By default, categories and tags are noted in the gap report to keep the blog schema minimal, or can be mapped to `'multiselect'` (`options: [...]`) or `'relation'` fields on the `post` collection.
- **Bylines (`bylines` in `seed.json`)**: Flattened to a single `author` `'text'` field by default, or mapped to a dedicated `author` collection via `{ name: 'authors', type: 'relation', collection: 'author', many: true }`.
- **Self-Hosted Media Bytes**: Remote URLs (such as Unsplash URLs in the EmDash seed) work immediately via `MediaImg`; local media assets should be copied into `<dataDir>/uploads` and rewritten to `/api/media/<filename>`.

### Not Supported (Flagged in `MIGRATION.md` Gap Report)

- **Site Chrome Records (`menus`, `widgetAreas`, `sections`, `settings`)**: Database-stored navigation menus and footer widget areas have no direct core table equivalent; configure navigation and branding via `defineCms({ theme })`.
- **Inline `underline` Span Decorator**: Standard Markdown has no native underline syntax, so `underline` marks degrade cleanly to plain text.
- **Unrecognized Custom Portable Text `_type` Blocks**: Any custom Portable Text block type outside `KNOWN_BLOCK_TYPES` (`block`, `image`, `code`, `gallery`, `table`, `callout`, `note`, `alert`, `columns`, `embed`, `cta`) is logged during migration and listed in `MIGRATION.md`.

## Quick Reference: EmDash → TanStack CMS Mapping

### Collections

| EmDash (`seed/seed.json`) | TanStack CMS (`cms.config.ts`) | Notes |
|---|---|---|
| `pages` collection | `page` collection | `content` (`portableText`) → `blocks` (`portableTextToBlocks`) |
| `posts` collection | `post` collection | `content` (`portableText`) → flat Markdown `body`; `featured_image` → `hero` |
| `taxonomies` | `'multiselect'` field or Gap | Map to `tags: { type: 'multiselect' }` or record in `MIGRATION.md` |
| `bylines`, `menus`, `widgetAreas`, `sections` | — | Recorded in `MIGRATION.md` gap report |

### Field Types

| EmDash Field Type | Core `FieldType` | Notes |
|---|---|---|
| `string`, `slug`, `url` | `'text'` | Direct 1:1 mapping |
| `text` (e.g. `excerpt`) | `'textarea'` | Direct 1:1 mapping |
| `number`, `integer` | `'number'` | Direct 1:1 mapping |
| `boolean` | `'boolean'` | Direct 1:1 mapping |
| `image`, `file` (`featured_image`) | `'image'` | Extracts `$media.url` or `asset.url` string (`''` if absent) |
| `portableText` (in `pages`) | `'blocks'` | Converted via `portableTextToBlocks` or `portableTextToMarkdown` |
| `portableText` (in `posts`) | `'textarea'` | Flat GFM Markdown `body` |
| Entry envelope `status` | `'boolean'` (`published`) | `published = entry.status === 'published'` |

## 1. Convert Portable Text to Markdown & Blocks

`scripts/portable-text-to-markdown.mjs` exports both `portableTextToMarkdown(value)` and `portableTextToBlocks(value)`:

- **`_type: 'block'`**: Converts `style` (`normal`, `h1`–`h6` → `#`–`######`, `blockquote` → `>`) and `listItem` (`bullet` / `number` with nesting `level`).
- **Spans & Marks**: Applies decorator marks (`strong` → `**`, `em` → `*`, `code` → `` ` ``, `strike-through` → `~~`) and resolves annotation mark keys against `block.markDefs` (`link` → `[text](href)`).
- **`image`, `code`, `gallery`, `table`, `callout`, `columns`, `embed`, `cta` blocks**: Emits GFM Markdown (including pipe tables and `> [!TIP]` callout alerts) or typed `@tanstack/cms-core` blocks.
- **Unknown `_type` blocks**: Logged by the migrator so you can list them in `MIGRATION.md`.

Run the migrator against `seed/seed.json`:

```bash
pnpm --filter emdash-after migrate:data
# runs: node scripts/migrate-emdash.mjs ../emdash-before/seed/seed.json
```

It writes `src/seed-data.ts` keyed by each entry's `slug`.

## 2. Configure `cms.config.ts` with the `'blog'` Variant

```typescript
import { createMockAuth, defineCms } from '@tanstack/cms-core'
import { seedDocuments } from './seed-data'

export const cms = defineCms({
  collections: {
    page: {
      name: 'page',
      label: 'Pages',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'slug', label: 'Slug', type: 'text' },
        { name: 'blocks', label: 'Content', type: 'blocks' },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    },
    post: {
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'slug', label: 'Slug', type: 'text' },
        { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
        { name: 'hero', label: 'Featured image', type: 'image' },
        { name: 'body', label: 'Body', type: 'textarea' },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    },
  },
  blockTypes: [
    {
      type: 'richText',
      label: 'Rich text',
      fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'textarea' }],
    },
  ],
  seed: { documents: seedDocuments },
  theme: {
    name: 'EmDash Blog',
    variant: 'blog',
  },
  auth: createMockAuth(),
})
```

## Next Steps

- [From Sanity](./from-sanity) - Migrate Sanity Portable Text and datasets
- [From WordPress](./from-wordpress) - Migrate a WordPress WXR XML export
- [From Payload CMS](./from-payload) - Migrate a Payload v3 app
