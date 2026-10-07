---
title: Migration Overview
id: overview
order: 1
description: "Migrate Payload CMS, Astro Starlight, Cloudflare EmDash, WordPress, and Sanity projects to @tanstack/cms-core with automated skills, deterministic rich-text and block converters, architectural comparisons, and honest support matrices."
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

Migrating off an incumbent CMS usually fails for one of two reasons:

1. **One-click importers choke on custom schemas and rich-text ASTs** (Lexical JSON, Portable Text JSON, MDX components, or Gutenberg HTML comments).
2. **Manual rewrites copy-paste admin routes and templates** until the migration stalls halfway through.

TanStack CMS solves both:

- **The target is a thin `@tanstack/cms-core` consumer.** Every migrated app needs only two app-specific files: `src/cms.config.ts` (the mapped collections, blocks, and theme) and `src/seed-data.ts` (the converted content). The admin UI, block editor, on-page visual + AI editor, review queue, and MCP/WebMCP servers are served directly from `@tanstack/cms-core`.
- **Each migration is packaged as a Claude Code skill** (`.claude/skills/*-to-tanstack-cms`) paired with deterministic, zero-dependency converter scripts (`*ToMarkdown` and `*ToBlocks`) and a worked `examples/*-before` → `examples/*-after` reference pair.

## Per-Product Migration Guides

Each product guide covers the **architectural differences**, **pros and cons of migrating**, **what is supported vs. not supported**, and a step-by-step schema and data conversion walkthrough:

| Source Product | Data Source | Rich-Text & Block Format | Converter Script (`*ToMarkdown` & `*ToBlocks`) | Target Layout Variant | Worked Reference |
|---|---|---|---|---|---|
| **[From Payload CMS v3](./from-payload)** | Live REST API (`/api/<collection>?depth=2`) | **Lexical** JSON editor state + layout blocks | `lexical-to-markdown.mjs` (`lexicalToMarkdown`, `lexicalToBlocks`) | `'default'` / `'blog'` | `examples/payload-before` → `examples/payload-after` |
| **[From Astro Starlight](./from-astro-starlight)** | `.md` / `.mdx` files on disk (`src/content/docs/`) | **Markdown / MDX** + YAML frontmatter | `mdx-to-markdown.mjs` (`mdxToMarkdown`, `mdxToBlocks`) + `read-frontmatter.mjs` | `'docs'` (`DocsLayout` sidebar) | `examples/astro-starlight-before` → `examples/astro-starlight-after` |
| **[From Cloudflare EmDash](./from-emdash)** | `seed/seed.json` on disk | **Portable Text** JSON array | `portable-text-to-markdown.mjs` (`portableTextToMarkdown`, `portableTextToBlocks`) | `'blog'` | `examples/emdash-before` → `examples/emdash-after` |
| **[From WordPress](./from-wordpress)** | **WXR** XML export (`export.wxr.xml`) | **Gutenberg / Classic HTML** | `html-to-markdown.mjs` (`htmlToMarkdown`, `htmlToBlocks`) + `parse-wxr.mjs` | `'blog'` | `examples/wordpress-before` → `examples/wordpress-after` |
| **[From Sanity](./from-sanity)** | Dataset NDJSON export (`production.ndjson`) or GROQ | **Portable Text** JSON array | `portable-text-to-markdown.mjs` (`portableTextToMarkdown`, `portableTextToBlocks`) | `'default'` / `'blog'` | Portable Text + dataset export pipeline |

## Architectural Shift at a Glance

Moving from an incumbent CMS to `@tanstack/cms-core` changes several architectural primitives:

| Layer | Traditional / Incumbent CMS | TanStack CMS (`@tanstack/cms-core`) |
|---|---|---|
| **Routing & Admin UI** | Scaffolds route files into your app (`/app/(payload)`, Studio route) or runs as a separate monolith | **Routes in a package**: `routesDirectory` points directly at `node_modules/@tanstack/cms-core/src/routes` |
| **Storage Engine** | External DB cluster (Postgres, MongoDB, MySQL), hosted SaaS Content Lake, or static git files | **Built-in `node:sqlite` (`DatabaseSync` WAL)** in `<dataDir>/cms.db` with zero native C++ build deps |
| **Schema Definition** | Framework-coupled config, PHP post types, or Studio objects | **`defineCms({ collections, blockTypes })`**: 13 field types + 8 block types driving Zod, forms, renderer, and MCP tools |
| **Rich Text & Blocks** | Proprietary/nested JSON ASTs (Lexical, Portable Text) or Gutenberg HTML comments | **GitHub-Flavored Markdown** (incl. GFM tables & callout alerts) + typed `blocks` array |
| **Authoring & Visual Editing** | Separate admin forms, iframe preview, or IDE-only Markdown editing | **On-page visual + AI editing**: hold `Ctrl` / `⌥` and click any block or field on the live page |
| **AI & Agent Surfaces** | Bolted-on field assistants or separate plugins | **Single `opSchemas` registry** exposed simultaneously to `/agent`, HTTP MCP (`/api/mcp`), and browser WebMCP (`WebMcpBadge`) |
| **Governance** | Direct writes or enterprise-gated workflows | **Store-level review gate (`/review`)**: every agent tool call stages a `Pending` diff requiring human approval |

## The Three-Phase Migration Pattern

Every migration follows the same repeatable sequence:

### 1. Schema Mapping (`src/cms.config.ts`)

Map source collections or post types to `@tanstack/cms-core` `Collection` definitions:

- Map block-based or documentation pages to the **`page`** collection (with a `blocks` field) so `/p/$id`, `DocsLayout`, and `InteractivePageContent` work out of the box.
- Map blog posts or articles to the **`post`** collection (with `title`, `author`, `excerpt`, `hero`, `body`, `published`, plus optional `select`, `multiselect`, `relation`, `date`, or `datetime` fields) so `/post/$id`, `BlogHome`, and `InteractivePostContent` work out of the box.
- Configure `theme: { name, tagline, variant, tokens, fontLinks, footer }` so the public site preserves the visual identity of the source CMS.

### 2. Data & Rich-Text Conversion (`src/seed-data.ts`)

Run the skill's data migrator (`pnpm migrate:data`) to read the source content, convert rich text to GitHub-Flavored Markdown (`*ToMarkdown`) or typed CMS blocks (`*ToBlocks`), and emit `src/seed-data.ts` exporting `seedDocuments`.

Pass `seed: { documents: seedDocuments }` into `defineCms()`. On first boot, `@tanstack/cms-core` populates `<dataDir>/cms.db` (and imports any legacy `<dataDir>/cms.json` in a single transaction) — no external database server required.

### 3. Parity Verification & Gap Report (`MIGRATION.md`)

Every migration finishes by:

1. Running `pnpm --filter <app> test:types` (`tsc --noEmit`).
2. Comparing document counts, titles, and `published` flags via `POST /api/cms {"op":"list_documents"}` against the source.
3. Writing `MIGRATION.md` with the exact collection/field mapping tables and an explicit **gap report** of anything dropped, flattened, or requiring human judgment (such as re-homing self-hosted media files, custom AST nodes, or custom server hooks).

## Next Steps

- [From Payload CMS](./from-payload) - Architectural comparison, pros/cons, support matrix, and Lexical migration guide
- [From Astro Starlight](./from-astro-starlight) - Architectural comparison, pros/cons, support matrix, and MDX docs migration guide
- [From EmDash](./from-emdash) - Architectural comparison, pros/cons, support matrix, and Portable Text migration guide
- [From WordPress](./from-wordpress) - Architectural comparison, pros/cons, support matrix, and WXR/Gutenberg migration guide
- [From Sanity](./from-sanity) - Architectural comparison, pros/cons, support matrix, and Portable Text/GROQ migration guide
