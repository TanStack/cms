---
title: From Sanity
id: from-sanity
order: 6
description: "Migrate a Sanity Studio & Content Lake project to @tanstack/cms-core: compare architectural approaches, pros and cons, supported vs. unsupported features, and convert Portable Text and NDJSON dataset exports."
keywords:
  - tanstack cms
  - sanity migration
  - portable text to markdown
  - groq migration
  - sanity vs tanstack cms
---

This guide ports a **Sanity** project (Sanity Studio + hosted Content Lake) onto `@tanstack/cms-core`.

- **Portable Text converter**: [`.claude/skills/emdash-to-tanstack-cms/scripts/portable-text-to-markdown.mjs`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/emdash-to-tanstack-cms/scripts/portable-text-to-markdown.mjs)

## Architectural Differences: Sanity vs. TanStack CMS

Sanity and TanStack CMS both define schemas in TypeScript and emphasize marketer-friendly editing, but they differ fundamentally in data ownership, query languages, rich-text storage, and AI governance:

| Architectural Layer | Sanity (Studio v3 + Content Lake) | TanStack CMS (`@tanstack/cms-core`) |
|---|---|---|
| **Storage & Data Ownership** | **Proprietary hosted Content Lake** accessed over HTTP APIs (`apicdn.sanity.io`); content lives in Sanity's cloud | **Self-hosted `node:sqlite` (`DatabaseSync` WAL)** at `<dataDir>/cms.db` (or seeded from git via `src/seed-data.ts`) — zero vendor lock-in |
| **Query Language & Data Fetching** | Proprietary **GROQ** (or GraphQL) queries + manual TypeGen (`sanity typegen`) + client SDK fetches | **Standard TanStack Start server functions + `opSchemas`** (`list_documents`, `read_document`) with end-to-end Zod schemas derived automatically from `defineCms()` |
| **Studio vs. Package Routes** | Separate React SPA (`SanityStudio`) mounted at `/studio` or deployed separately, plus Presentation tool iframe | **Unified routes in a package**: public pages (`/p/$id`, `/post/$id`), inline forms (`/edit/$collection/$id`), `/agent`, and `/review` are served directly from `@tanstack/cms-core` |
| **Rich-Text Format** | **Portable Text** JSON array (`_type: 'block'`, `children` spans, `markDefs` annotations) | **GitHub-Flavored Markdown** (with GFM tables and callout alerts) + flat typed `blocks` (`richText`, `image`, `code`, `callout`, `columns`, `embed`, `cta`) |
| **Visual Editing UX** | Presentation plugin (`@sanity/visual-editing`) using stega-encoded strings and iframe overlays | **Zero-stega On-Page Visual + AI Editor**: hold `Ctrl`/`⌥` and click any block or field directly on the rendered page to edit inline or rewrite with AI |
| **Media & Image Pipeline** | Sanity Image CDN (`sanity.imageAsset` documents referenced via `asset._ref`) | Direct URL-valued `'image'` fields backed by `/api/media/$name` + built-in Gemini ("Nano Banana") text-to-image and in-place image editing |
| **AI & Agent Governance** | Sanity AI Assist (field-level generation) + Content Releases; per-seat/usage cloud tiers | **Single `opSchemas` tool bus** (`/agent`, HTTP `/api/mcp`, browser `WebMcpBadge`) with a **mandatory store-level `/review` approval gate** and SQLite revision history |

## Pros & Cons of Migrating from Sanity

### Pros

- **Own your database with zero per-seat or API-bandwidth pricing**: Move off a proprietary hosted Content Lake to a single-file `node:sqlite` WAL database (`<dataDir>/cms.db`) that runs anywhere Node runs.
- **Drop GROQ and stega encoding complexity**: Replace GROQ projections, `@portabletext/react` serializers, and invisible Unicode stega characters with plain TypeScript loaders, GitHub-Flavored Markdown, and native `Ctrl`/`⌥`+click on-page editing.
- **Deterministic Portable Text conversion**: Because Sanity and EmDash share the Portable Text specification, `@tanstack/cms-core`'s zero-dependency `portable-text-to-markdown.mjs` converter transforms Sanity Portable Text arrays into GFM (`portableTextToMarkdown`) and typed CMS blocks (`portableTextToBlocks`) out of the box.
- **Unified AI review queue across every agent**: Every change proposed by the in-app `/agent`, an external MCP client (`/api/mcp`), or an in-browser WebMCP agent (`WebMcpBadge`) lands in `/review` for human approval before touching live documents.

### Cons & Tradeoffs

- **Ad-hoc GROQ graph projections & reverse references**: Sanity's Content Lake lets you write arbitrary GROQ joins (`*[_type == "author"]{ "posts": *[_type == "post" && references(^._id)] }`). In TanStack CMS, cross-document links use explicit `'relation'` fields (single ID or `many: true` ID array) resolved in your loader or server function.
- **Real-time multiplayer cursor presence**: Sanity Studio syncs character-by-character collaborative cursors across editors via its hosted backend. TanStack CMS uses optimistic inline/on-page saves, numbered SQLite document revisions (`_revision`), and the `/review` staging queue.
- **Global Image CDN transforms (`?w=800&auto=format`)**: Sanity's hosted asset pipeline performs on-the-fly URL query transformations; when self-hosting with `@tanstack/cms-core`, images are served from `/api/media/$name` (or your own CDN/Cloudflare Images front door).

## What Is Supported vs. What Is Not Supported

### Supported (Automatic via Converter & Core Schema)

- **Document Types (`defineType({ type: 'document' })`)**: Map directly to `@tanstack/cms-core` `Collection` definitions in `src/cms.config.ts`.
- **13 Core Field Types**:
  - `string`, `slug` (`slug.current`), `url` → `'text'`
  - `text` → `'textarea'`
  - `markdown` → `'markdown'`
  - `number` → `'number'`
  - `boolean` → `'boolean'`
  - `image` (`asset._ref` or resolved `asset.url`) → `'image'`
  - `string` with `options.list` → `'select'`
  - `array` of `string` with `options.list` → `'multiselect'`
  - `reference` (`to: [{ type: '...' }]`) → `'relation'` (`many: false`, with `populateRelations`)
  - `array` of `reference` → `'relation'` (`many: true`, with `populateRelations`)
  - `date` → `'date'`
  - `datetime` → `'datetime'`
  - `object` (arbitrary metadata) → `'json'`
  - `array` of `block` / custom objects → `'blocks'` or `'markdown'`
- **Portable Text → GFM & Blocks (`portable-text-to-markdown.mjs`)**:
  - **Prose (`portableTextToMarkdown`)**: Converts `_type: 'block'` styles (`normal`, `h1`–`h6`, `blockquote`), nested lists (`listItem: 'bullet' | 'number'` with `level`), span marks (`strong`, `em`, `code`, `strike-through`), `markDefs` link annotations (`_type: 'link'`), inline `image` blocks (`asset.url` / `asset._ref` + `caption`), `code` blocks, `gallery` blocks, **GFM tables** (`_type: 'table'`), and **GitHub callout alerts** (`_type: 'callout' | 'note' | 'alert'`).
  - **Structured Blocks (`portableTextToBlocks`)**: Converts mixed Portable Text arrays into typed `@tanstack/cms-core` blocks (`richText`, `image`, `code`, `callout`, `columns`, `embed`, `cta`).
- **Drafts, Revisions, Scheduling & i18n**:
  - Sanity draft documents (`_id: "drafts.<id>"`) map to `published: false` (or staged `Pending` writes).
  - Document-level localization (`language` / `@sanity/document-internationalization`) maps to `@tanstack/cms-core`'s built-in `locale`, `translationOf`, and `translations` metadata (`list_translations`).

### Partially Supported (Requires Configuration or Manual Adaptation)

- **Sanity Image Asset References (`image-abc123-1200x800-jpg`)**: When exporting via `sanity dataset export`, extract the uploaded asset files from the `.tar.gz` archive into `<dataDir>/uploads/` (or map `sanity.imageAsset` documents' `url` fields during conversion).
- **Custom Portable Text Annotations (Internal Document Links)**: Standard `markDefs` with `_type: 'link'` and `href` convert automatically; internal `reference` annotations in `markDefs` should be resolved to `/p/<slug>` or `/post/<slug>` before calling `portableTextToMarkdown()`.

### Not Supported (Flagged in `MIGRATION.md` Gap Report)

- **GROQ Queries in Frontend Components**: Replace `sanityClient.fetch(groqQuery)` calls with TanStack Start loaders or `@tanstack/cms-core` operations (`list_documents`, `read_document`).
- **Custom Sanity Studio Input Components & Desk Structure (`StructureBuilder`)**: Custom React input widgets for Sanity Studio do not transfer; `@tanstack/cms-core` renders forms and on-page editors automatically from your `FieldType` declarations.
- **Geopoint (`geopoint`) & Hotspot/Crop Rectangles**: Image hotspot/crop metadata and lat/lng geopoint objects are not modeled as built-in field primitives; store them as text/number fields if needed.

## 1. Export Your Sanity Dataset & Convert Portable Text

Export your Sanity dataset to NDJSON (or fetch via GROQ with resolved asset URLs):

```bash
npx sanity dataset export production production.tar.gz
tar -xzf production.tar.gz
# produces data.ndjson + images/
```

In a conversion script (using `portableTextToMarkdown` and `portableTextToBlocks` from `.claude/skills/emdash-to-tanstack-cms/scripts/portable-text-to-markdown.mjs`), parse `data.ndjson`, resolve `sanity.imageAsset` `_id` → `url` mappings, and write `src/seed-data.ts`:

```typescript ignore
import { readFileSync, writeFileSync } from 'node:fs'
import {
  portableTextToBlocks,
  portableTextToMarkdown,
} from '../.claude/skills/emdash-to-tanstack-cms/scripts/portable-text-to-markdown.mjs'

const rows = readFileSync('data.ndjson', 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))

const assets = new Map(
  rows
    .filter((r) => r._type === 'sanity.imageAsset')
    .map((a) => [a._id, a.url]),
)

const posts: Record<string, Record<string, unknown>> = {}
const pages: Record<string, Record<string, unknown>> = {}

for (const doc of rows) {
  const isDraft = String(doc._id).startsWith('drafts.')
  const cleanId = String(doc._id).replace(/^drafts\./, '')
  const slug = doc.slug?.current ?? cleanId

  if (doc._type === 'post') {
    posts[slug] = {
      title: doc.title ?? '',
      slug,
      author: doc.author?.name ?? 'Editorial Team',
      excerpt: doc.excerpt ?? '',
      hero: assets.get(doc.mainImage?.asset?._ref) ?? doc.mainImage?.asset?.url ?? '',
      body: portableTextToMarkdown(doc.body ?? []),
      published: !isDraft,
    }
  } else if (doc._type === 'page') {
    pages[slug] = {
      title: doc.title ?? '',
      slug: `/${slug}`,
      blocks: portableTextToBlocks(doc.content ?? []),
      published: !isDraft,
    }
  }
}

writeFileSync(
  'src/seed-data.ts',
  `export const seedDocuments = ${JSON.stringify({ page: pages, post: posts }, null, 2)}\n`,
)
```

## 2. Configure `src/cms.config.ts`

```typescript
import { createMockAuth, defineCms } from '@tanstack/cms-core'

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
        { name: 'author', label: 'Author', type: 'text' },
        { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
        { name: 'hero', label: 'Featured image', type: 'image' },
        {
          name: 'categories',
          label: 'Categories',
          type: 'multiselect',
          options: ['engineering', 'design', 'announcements'],
        },
        { name: 'body', label: 'Body (Markdown)', type: 'textarea' },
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
    {
      type: 'callout',
      label: 'Callout',
      fields: [
        {
          name: 'tone',
          label: 'Tone',
          type: 'select',
          options: ['note', 'tip', 'important', 'warning', 'caution'],
        },
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'markdown', label: 'Body (markdown)', type: 'textarea' },
      ],
    },
    {
      type: 'code',
      label: 'Code block',
      fields: [
        { name: 'language', label: 'Language', type: 'text' },
        { name: 'filename', label: 'Filename', type: 'text' },
        { name: 'code', label: 'Code', type: 'textarea' },
      ],
    },
  ],
  auth: createMockAuth(),
})
```

## Next Steps

- [From EmDash](./from-emdash) - See how EmDash Portable Text + `seed.json` migrates
- [From Payload CMS](./from-payload) - Migrate Payload v3 collections and Lexical rich text
- [Migration Overview](./overview) - Compare all five product migration guides
