---
title: From Payload CMS
id: from-payload
order: 2
description: "Migrate a Payload CMS v3 application to @tanstack/cms-core: compare architectural approaches, pros and cons, supported vs. unsupported features, and convert collections, blocks, and Lexical rich-text JSON."
keywords:
  - tanstack cms
  - payload cms migration
  - payload v3
  - lexical to markdown
  - payload-to-tanstack-cms
  - payload vs tanstack cms
---

This guide ports a **Payload CMS v3** project onto `@tanstack/cms-core`.

- **Claude Code skill**: [`.claude/skills/payload-to-tanstack-cms/SKILL.md`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/payload-to-tanstack-cms/SKILL.md)
- **Worked example**: `examples/payload-before` (`:3010`) → `examples/payload-after` (`:3011`)

## Architectural Differences: Payload v3 vs. TanStack CMS

Payload v3 and TanStack CMS are both **code-first TypeScript CMSs**, which makes Payload uniquely migratable. However, they take fundamentally different architectural approaches to routing, storage, rich text, visual editing, and AI governance:

| Architectural Layer | Payload CMS (v3) | TanStack CMS (`@tanstack/cms-core`) |
|---|---|---|
| **Framework & Routing** | Tightly coupled to **Next.js App Router**; installs route files directly into your app (`src/app/(payload)/...`) | Built on **TanStack Start + TanStack Router**; routes live inside `@tanstack/cms-core` and are mounted via `routesDirectory` with zero route files copied into your repo |
| **Database & Persistence** | External database adapter (`@payloadcms/db-postgres`, `db-mongodb`, `db-sqlite` via Drizzle) plus schema migration files | Built-in **`node:sqlite` (`DatabaseSync` in WAL mode)** at `<dataDir>/cms.db` with zero native C++ build dependencies and automatic seed/JSON import |
| **Schema Model** | Imperative collection/global config objects (`payload.config.ts`) + CLI codegen (`payload generate:types`) | Single declarative `defineCms({ collections, blockTypes })` that derives runtime Zod schemas, admin forms, public block renderers, and AI/MCP tool schemas simultaneously |
| **Rich-Text Representation** | Deeply nested **Lexical** JSON editor-state AST (`root → children → text bitmasks`) | **GitHub-Flavored Markdown** (with GFM tables and callout alerts) for prose + flat, typed `blocks` arrays (`hero`, `richText`, `callout`, `code`, `image`, `columns`, `embed`, `cta`) |
| **Media Pipeline** | Dedicated `media` upload collection with relational foreign keys (`relationTo: 'media'`) | Direct URL-valued `'image'` fields backed by `/api/media/$name` (local `.data/uploads` storage + built-in Gemini AI image generation/editing) |
| **Visual Editing UX** | Split-screen iframe **Live Preview** alongside traditional `/admin` forms | **Direct on-page visual + AI editing**: hold `Ctrl` / `⌥` and click any rendered block or field on `/p/$id` or `/post/$id` to edit inline or prompt AI in place |
| **AI & Agent Architecture** | Community plugins or custom endpoints; no unified agent tool bus | **Single `opSchemas` registry** exposed to the in-app `/agent`, HTTP MCP server (`/api/mcp`), and in-page browser WebMCP (`WebMcpBadge`) |
| **Governance & Approval** | Drafts/versions per collection; multi-step approval workflows gated behind Enterprise licensing | **Store-level review queue (`/review`)**: every agent tool write stages a `Pending` diff that cannot touch `documents` until a human approves it |

## Pros & Cons of Migrating from Payload CMS

### Pros

- **Escape Next.js lock-in and heavy build pipelines**: Move from Next.js App Router + Drizzle/Postgres adapter plumbing to a fast Vite + TanStack Start stack with zero-dependency `node:sqlite` WAL storage.
- **Zero-boilerplate route upgrades**: Because routes are served from `node_modules/@tanstack/cms-core/src/routes`, your app only maintains `src/cms.config.ts` and `src/seed-data.ts`. Upgrading `@tanstack/cms-core` upgrades the admin UI, editor, and API endpoints automatically.
- **Marketer-friendly on-page editing + AI**: Replace form-heavy admin editing with `Ctrl`/`⌥`+click inline and AI editing directly on the live rendered page, plus built-in Nano Banana (Gemini) image generation and editing.
- **Human-in-the-loop AI governance included**: Get a unified review queue (`/review`), numbered revision history (`revisions` table), scheduled publishing (`publishAt`), and MCP/WebMCP endpoints out of the box without enterprise license gates.
- **Human- and LLM-readable content**: Converting Lexical JSON ASTs into GitHub-Flavored Markdown and typed blocks makes your content dramatically easier for both humans and AI agents to read, diff, and update.

### Cons & Tradeoffs

- **Complex relational graph queries**: Payload's Local API supports deep relational joins (`depth`, `where` clauses across polymorphic collections) backed by Postgres or MongoDB. TanStack CMS is optimized for document/collection lookup, single or multi-document `relation` IDs, and fast SQLite reads rather than arbitrary SQL/NoSQL graph queries.
- **Granular field-level access control & lifecycle hooks**: Payload allows per-field `access` functions and dozens of collection lifecycle hooks (`beforeValidate`, `beforeChange`, `afterRead`, etc.). In TanStack CMS, authorization is handled at the route/operation boundary (`defineCms({ auth })` + `requireAdmin` / `requireAuthenticated`), and custom side effects belong in TanStack Start server functions.
- **Deeply nested layout primitives**: Payload allows arbitrary nesting of `tabs`, `group`, `row`, `collapsible`, and recursive `blocks`. TanStack CMS intentionally keeps collection fields and `blockTypes` flat so every block can be edited inline on the page and generated reliably by AI structured outputs.

## What Is Supported vs. What Is Not Supported

### Supported (Automatic via Skill & Converter)

- **Collections (`pages`, `posts`, custom collections)**: Mapped to `@tanstack/cms-core` collections (`page`, `post`, or custom collection keys) with `admin.useAsTitle` mapped to `titleField`.
- **13 Core Field Types**:
  - `text`, `email`, `slug` → `'text'`
  - `textarea`, `code` → `'textarea'` or `'markdown'`
  - `richText` → `'markdown'` (flat GFM) or `'blocks'`
  - `number` → `'number'`
  - `checkbox` → `'boolean'`
  - `upload` (`relationTo: 'media'`) → `'image'` (stores resolved `.url` string)
  - `select` (single) → `'select'` with `options`
  - `select` (`hasMany: true`) → `'multiselect'` with `options`
  - `relationship` → `'relation'` (single target ID or `many: true` array of IDs, with `populateRelations`)
  - `date` → `'date'` or `'datetime'`
  - `json` → `'json'`
  - `blocks` → `'blocks'`
- **8 Built-In Block Types**: `hero`, `richText`, `image`, `cta`, `callout` (mapped from Payload `banner` / `callout` blocks), `code`, `columns`, and `embed`.
- **Lexical Rich Text → GFM & Blocks (`lexical-to-markdown.mjs`)**:
  - **Prose (`lexicalToMarkdown`)**: Headings (`h1`–`h6`), paragraphs, blockquotes, horizontal rules, ordered/unordered nested lists, inline formatting bitmasks (`bold`, `italic`, `strikethrough`, `code`), links/autolinks, inline uploads/images, **GFM tables** (`table` → `tablerow` → `tablecell`), and **GitHub callout alerts** (`> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`, `> [!CAUTION]`).
  - **Structured Blocks (`lexicalToBlocks`)**: Splits Lexical ASTs containing embedded `code`, `upload`, `banner`/`callout`, `columns`, or `cta` nodes into an ordered array of typed `@tanstack/cms-core` blocks without flattening them to plain text.
- **System Metadata**: Draft/publish status (`_status` / `published`), document revisions (`list_revisions`, `restore_revision`), scheduled publishing (`publishAt` / `schedule_document`), and multi-locale document variants (`locale`, `translationOf`, `list_translations`).

### Partially Supported (Requires Configuration or Manual Adaptation)

- **Uploaded Media Bytes**: The converter automatically extracts resolved `.url` strings from Payload's REST API (`depth=2`). To decommission the old Payload server, copy uploaded files from Payload's static directory into `<dataDir>/uploads` and rewrite URLs to `/api/media/<filename>`.
- **Authentication (`users` collection)**: Payload's built-in `users` collection does not migrate credentials automatically; wire `defineCms({ auth })` to Better Auth, Clerk, Auth.js, or `createMockAuth()`.
- **Collection Hooks (`beforeChange`, `afterChange`, `afterRead`, `beforeDelete`)**: `@tanstack/cms-core` supports `collection.hooks` (`beforeChange`, `afterChange`, `afterRead`, `beforeDelete`), though Payload-specific hook arguments (`req.payload`) should be adapted to `@tanstack/cms-core/server` helpers.
- **Payload Globals (`globals: [...]`)**: Can be mapped to `defineCms({ theme })` for branding or a singleton collection (`isSingleton: true`, read via `readSingleton()`).
- **UI-Only Layout Wrappers (`tabs`, `row`, `collapsible`, `ui`)**: Presentational admin wrappers have no equivalent in `@tanstack/cms-core` and are flattened into top-level collection or block fields.
- **Polymorphic Relationships (`relationTo: ['pages', 'posts']`)**: `@tanstack/cms-core`'s `'relation'` field targets a single `collection` name; polymorphic relations should be split into per-collection relation fields or stored as URL/slug `'text'` fields.
- **Custom Third-Party Lexical Plugins**: Unrecognized custom Lexical node types degrade gracefully to their inner text content and are listed in `MIGRATION.md`.

## Quick Reference: Payload → TanStack CMS Mapping

### Collections

| Payload (`payload.config.ts`) | TanStack CMS (`cms.config.ts`) | Notes |
|---|---|---|
| `pages` collection | `page` collection | `admin.useAsTitle: 'title'` → `titleField: 'title'` |
| `posts` collection | `post` collection | Flat Markdown `body` or `blocks` |
| `media` upload collection | `'image'` field type + `/api/media/$name` | No separate collection needed; images are URL-valued fields |
| `users` auth collection | `defineCms({ auth })` | Plug in Better Auth, Clerk, or `createMockAuth()` |

### Field Types

| Payload Field Type | Core `FieldType` | Notes |
|---|---|---|
| `text` | `'text'` | Direct 1:1 mapping |
| `textarea` | `'textarea'` | Direct 1:1 mapping |
| `number` | `'number'` | Direct 1:1 mapping |
| `checkbox` | `'boolean'` | Direct 1:1 mapping |
| `upload` (`relationTo: 'media'`) | `'image'` | Stores resolved media `.url` string (`''` if unresolved) |
| `select` (`hasMany: false`) | `'select'` | Preserves allowed `options` |
| `select` (`hasMany: true`) | `'multiselect'` | Preserves allowed `options` as string array |
| `relationship` | `'relation'` | Sets `collection` and optional `many: true` |
| `date` | `'date'` / `'datetime'` | ISO date or datetime string |
| `richText` (Lexical), flat | `'textarea'` | Converted from Lexical JSON to GFM Markdown via `lexicalToMarkdown` |
| `richText` (Lexical), in a block | `'blocks'` | Converted via `lexicalToBlocks` or into a `richText` block's `markdown` |
| `blocks` | `'blocks'` | Each Payload `blockType` maps to a core `_type` |
| `array`, `group`, `tabs`, `row` | Flattened / Gap | Unwrapped to fields or flagged in `MIGRATION.md` |

### Blocks (`pages.layout` → `page.blocks`)

| Payload Block (`blockType`) | Core Block (`_type`) | Field Mapping |
|---|---|---|
| `hero` | `hero` | `heading`, `subheading`, `image` (upload → URL) |
| `richText` | `richText` | Lexical `content` → `markdown` |
| `image` / `mediaBlock` | `image` | `image` (upload → URL), `caption` |
| `cta` | `cta` | `heading`, `label`, `href` |
| `banner` / `callout` | `callout` | `tone` (`note` / `tip` / `warning` / `caution`), `title`, `markdown` |
| `code` | `code` | `language`, `filename`, `code` |
| `columns` | `columns` | `left` (Markdown), `right` (Markdown) |

## 1. Map the Schema (`src/cms.config.ts`)

### Before (`payload.config.ts` in Payload v3)

```typescript ignore
import { buildConfig } from 'payload'
import { lexicalEditor } from '@payloadcms/richtext-lexical'

export default buildConfig({
  editor: lexicalEditor(),
  collections: [
    {
      slug: 'pages',
      admin: { useAsTitle: 'title' },
      fields: [
        { name: 'title', type: 'text', required: true },
        { name: 'slug', type: 'text', required: true },
        {
          name: 'layout',
          type: 'blocks',
          blocks: [
            {
              slug: 'hero',
              fields: [
                { name: 'heading', type: 'text' },
                { name: 'subheading', type: 'text' },
                { name: 'image', type: 'upload', relationTo: 'media' },
              ],
            },
            {
              slug: 'richText',
              fields: [{ name: 'content', type: 'richText' }],
            },
          ],
        },
        { name: 'published', type: 'checkbox', defaultValue: false },
      ],
    },
  ],
})
```

### After (`src/cms.config.ts` in TanStack CMS)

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
        { name: 'hero', label: 'Featured image', type: 'image' },
        { name: 'blocks', label: 'Content', type: 'blocks' },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    },
    post: {
      name: 'post',
      label: 'Blog posts',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'author', label: 'Author', type: 'text' },
        { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
        { name: 'body', label: 'Body', type: 'textarea' },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    },
  },
  blockTypes: [
    {
      type: 'hero',
      label: 'Hero',
      fields: [
        { name: 'heading', label: 'Heading', type: 'text' },
        { name: 'subheading', label: 'Subheading', type: 'text' },
        { name: 'image', label: 'Background image', type: 'image' },
      ],
    },
    {
      type: 'richText',
      label: 'Rich text',
      fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'textarea' }],
    },
  ],
  seed: { documents: seedDocuments },
  auth: createMockAuth(),
})
```

## 2. Convert Lexical Rich Text & Migrate Data

Payload v3 stores rich text as a **Lexical** JSON AST (`{ root: { children: [...] } }`).

The skill's converter (`scripts/lexical-to-markdown.mjs`) exports both `lexicalToMarkdown(state)` and `lexicalToBlocks(state)`:

- **Block nodes**: `paragraph`, `heading` (`h1`–`h6` → `#`–`######`), `quote` (`>`), `horizontalrule` (`---`), `list` (`bullet` / `number`, including nested lists) + `listitem`, `table` (`tablerow` / `tablecell` → GFM pipe tables), `code` (fenced code blocks with language), `upload` (Markdown images or `'image'` blocks), and custom `block` nodes (`banner`/`callout`, `columns`, `cta`).
- **Inline nodes**: `text` with Lexical's format bitmask (`1` bold → `**`, `2` italic → `*`, `4` strikethrough → `~~`, `16` code → `` ` ``), `linebreak`, and `link` / `autolink` (`[text](url)`).
- **Unknown nodes**: Degrade gracefully to their inner text content rather than dropping text.

With the source Payload instance running (e.g., on `http://localhost:3010`), run the data migrator:

```bash
pnpm --filter payload-after migrate:data
# runs: node scripts/migrate-from-payload.mjs http://localhost:3010
```

The script fetches `/api/<collection>?limit=100&depth=2`, converts Lexical fields and blocks, and writes `src/seed-data.ts`.

## Next Steps

- [From Astro Starlight](./from-astro-starlight) - File-based Markdown/MDX docs migration
- [From EmDash](./from-emdash) - Portable Text + `seed.json` migration
- [From WordPress](./from-wordpress) - WXR XML + Gutenberg/HTML migration
- [From Sanity](./from-sanity) - Portable Text + Sanity dataset migration
