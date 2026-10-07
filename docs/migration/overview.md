---
title: Migration Overview
id: overview
order: 1
description: "Migrate Payload CMS, Astro Starlight, EmDash, and WordPress projects to @tanstack/cms-core with automated skills, deterministic rich-text converters, parity verification, and honest gap reports."
keywords:
  - tanstack cms
  - migration
  - payload migration
  - astro starlight migration
  - emdash migration
  - wordpress migration
  - lexical to markdown
  - portable text to markdown
  - wxr to markdown
---

Migrating off an incumbent CMS usually fails for one of two reasons:

1. **One-click importers choke on custom schemas and rich-text ASTs** (Lexical JSON, Portable Text JSON, MDX components, or Gutenberg HTML comments).
2. **Manual rewrites copy-paste admin routes and templates** until the migration stalls halfway through.

TanStack CMS solves both:

- **The target is a thin `@tanstack/cms-core` consumer.** Every migrated app needs only two app-specific files: `src/cms.config.ts` (the mapped collections, blocks, and theme) and `src/seed-data.ts` (the converted content). The admin UI, block editor, on-page AI editor, review queue, and MCP/WebMCP servers come straight from `@tanstack/cms-core`.
- **Each migration is packaged as a Claude Code skill** (`.claude/skills/*-to-tanstack-cms`) paired with deterministic, zero-dependency converter scripts and a worked `examples/*-before` → `examples/*-after` pair.

## The Four Migration Paths

The four built-in migrations span the full spectrum of how modern CMSs store schemas and rich text:

| Source CMS | Data Source | Rich-Text Format | Converter Script | Target Layout Variant | Worked Reference |
|---|---|---|---|---|---|
| **[Payload CMS v3](./from-payload)** | Live REST API (`/api/<collection>?depth=2`) | **Lexical** JSON editor state | `lexical-to-markdown.mjs` | `'default'` / `'blog'` | `examples/payload-before` → `examples/payload-after` |
| **[Astro Starlight](./from-astro-starlight)** | `.md` / `.mdx` files on disk (`src/content/docs/`) | **Markdown / MDX** + YAML frontmatter | `mdx-to-markdown.mjs` + `read-frontmatter.mjs` | `'docs'` (`DocsLayout` sidebar) | `examples/astro-starlight-before` → `examples/astro-starlight-after` |
| **[Cloudflare EmDash](./from-emdash)** | `seed/seed.json` on disk | **Portable Text** JSON array | `portable-text-to-markdown.mjs` | `'blog'` | `examples/emdash-before` → `examples/emdash-after` |
| **[WordPress](./from-wordpress)** | **WXR** XML export (`export.wxr.xml`) | **Gutenberg / Classic HTML** | `html-to-markdown.mjs` + `parse-wxr.mjs` | `'blog'` | `examples/wordpress-before` → `examples/wordpress-after` |

## The Two-Half Migration Pattern

Every migration follows the same repeatable sequence:

### 1. Schema Mapping (`src/cms.config.ts`)

Map source collections or post types to `@tanstack/cms-core` `Collection` definitions:

- Map block-based or documentation pages to the **`page`** collection (with a `blocks` field) so `/p/$id`, `DocsLayout`, and `InteractivePageContent` work out of the box.
- Map blog posts or articles to the **`post`** collection (with `title`, `author`, `excerpt`, `hero`, `body`, `published`) so `/post/$id`, `BlogHome`, and `InteractivePostContent` work out of the box.
- Configure `theme: { name, tagline, variant, tokens, fontLinks, footer }` so the public site preserves the visual identity of the source CMS.

### 2. Data Conversion (`src/seed-data.ts`)

Run the skill's data migrator (`pnpm migrate:data`) to read the source content, convert rich text to GitHub-Flavored Markdown, and emit `src/seed-data.ts` exporting `seedDocuments`.

Pass `seed: { documents: seedDocuments }` into `defineCms()`. On first boot, `@tanstack/cms-core` populates `.data/cms.json` from that committed seed — no external database required.

### 3. Parity Verification & Gap Report (`MIGRATION.md`)

Every migration finishes by:

1. Running `pnpm --filter <app> test:types` (`tsc --noEmit`).
2. Comparing document counts, titles, and `published` flags via `POST /api/cms {"op":"list_documents"}` against the source.
3. Writing `MIGRATION.md` with the exact collection/field mapping tables and an explicit **gap report** of anything dropped, flattened, or requiring human judgment (such as re-homing self-hosted media files, custom MDX/Lexical nodes, or taxonomies).

## Next Steps

- [From Payload CMS](./from-payload) - Migrate Payload v3 collections, blocks, and Lexical rich text
- [From Astro Starlight](./from-astro-starlight) - Migrate Starlight `.md`/`.mdx` docs and frontmatter
- [From EmDash](./from-emdash) - Migrate EmDash `seed.json` and Portable Text
- [From WordPress](./from-wordpress) - Migrate a WordPress WXR export and Gutenberg/classic HTML
