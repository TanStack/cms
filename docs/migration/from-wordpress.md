---
title: From WordPress
id: from-wordpress
order: 5
description: "Migrate a WordPress WXR XML export to @tanstack/cms-core: compare architectural approaches, pros and cons, supported vs. unsupported features, and convert Gutenberg and classic HTML."
keywords:
  - tanstack cms
  - wordpress migration
  - wxr export
  - gutenberg to markdown
  - html to markdown
  - wordpress-to-tanstack-cms
  - wordpress vs tanstack cms
---

This guide ports a **WordPress** site onto `@tanstack/cms-core` from a standard **WXR** (WordPress eXtended RSS) XML export.

- **Claude Code skill**: [`.claude/skills/wordpress-to-tanstack-cms/SKILL.md`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/wordpress-to-tanstack-cms/SKILL.md)
- **Worked example**: `examples/wordpress-before/export.wxr.xml` → `examples/wordpress-after` (`:3016`)

## Architectural Differences: WordPress vs. TanStack CMS

WordPress and TanStack CMS sit at opposite ends of the CMS architecture spectrum: WordPress is a database-driven PHP monolith where schemas are defined implicitly via `wp_posts` + `wp_postmeta` key-value rows and plugins, while TanStack CMS is a TypeScript schema-as-code engine built on TanStack Start and `node:sqlite`:

| Architectural Layer | WordPress (6.x) | TanStack CMS (`@tanstack/cms-core`) |
|---|---|---|
| **Runtime & Stack** | **PHP + MySQL/MariaDB monolith**; PHP themes (`functions.php`, template hierarchy) and runtime plugin hooks | **TypeScript on TanStack Start + TanStack Router**; routes are served directly from `node_modules/@tanstack/cms-core/src/routes` |
| **Database & Storage** | MySQL `wp_posts` + untyped `wp_postmeta` EAV key-value table | Built-in **`node:sqlite` (`DatabaseSync` WAL)** at `<dataDir>/cms.db` with typed JSON documents, `pending` review queue, `audit` log, and `revisions` history |
| **Schema Model** | Implicit post types (`post`, `page`), PHP `register_post_type()`, or database-configured ACF field groups | Explicit TypeScript schema-as-code (`defineCms({ collections, blockTypes })`) that generates Zod validation, admin forms, block renderers, and MCP tool schemas |
| **Rich-Text & Block Format** | **HTML mixed with Gutenberg block delimiter comments** (`<!-- wp:paragraph -->...<!-- /wp:paragraph -->`) or classic editor HTML | **GitHub-Flavored Markdown** (with GFM tables and callout alerts) + clean typed `blocks` (`richText`, `image`, `code`, `callout`, `columns`, `embed`, `cta`) |
| **Media Management** | `attachment` post rows in `wp_posts` linked via `_thumbnail_id` in `wp_postmeta` and files in `wp-content/uploads/YYYY/MM/` | Direct URL-valued `'image'` fields backed by `/api/media/$name` (`.data/uploads/`) + built-in Gemini ("Nano Banana") AI image generation and editing |
| **Authoring UX** | `wp-admin` dashboard + Gutenberg block editor | **On-Page Visual + AI Editor** (`Ctrl`/`⌥`+click any block or field directly on the live page) + `/edit/$collection/$id` + conversational `/agent` |
| **AI & Agent Governance** | Third-party AI plugins writing directly to `wp_posts` | **Unified `opSchemas` tool bus** (`/agent`, `/api/mcp`, `WebMcpBadge`) with a **mandatory `/review` approval gate** before any agent write is committed |

## Pros & Cons of Migrating from WordPress

### Pros

- **Eliminate PHP/MySQL/plugin security and maintenance overhead**: Replace constant plugin patching, MySQL administration, and PHP hosting with a single self-contained Node + `node:sqlite` WAL process.
- **No running WordPress or MySQL server required to migrate**: WordPress's built-in **Tools → Export → All content** produces a single WXR `.xml` file containing posts, pages, drafts, authors, taxonomies, and featured-image attachments that migrates completely offline.
- **Clean Markdown & typed blocks instead of Gutenberg HTML comments**: Strip noisy `<!-- wp:... -->` comment wrappers and legacy HTML into clean GitHub-Flavored Markdown and structured `@tanstack/cms-core` blocks.
- **First-class AI editing & MCP with human governance**: Gain on-page `Ctrl`/`⌥`+click AI editing, AI image generation, an HTTP MCP server (`/api/mcp`), and browser WebMCP (`WebMcpBadge`), all protected by the `/review` approval queue.

### Cons & Tradeoffs

- **No drop-in equivalent for WordPress's 60,000+ PHP plugins**: Features provided by monolithic WordPress plugins (WooCommerce, Yoast SEO, Gravity Forms, WPML, BuddyPress) are not migrated automatically and must be replaced with native TanStack Start routes, server functions, or third-party APIs.
- **Dynamic `[shortcodes]` and PHP template tags**: Legacy `[gallery]` or plugin-specific `[shortcode attr="..."]` strings inside post bodies are plain text in WXR exports and require custom regex rules in `migrate-wordpress.mjs` or manual cleanup.
- **Built-in comment threads & pingbacks**: TanStack CMS is a content and publishing engine rather than a discussion forum; `<wp:comment>` threads in WXR exports are not imported.

## What Is Supported vs. What Is Not Supported

### Supported (Automatic via Skill & Converter)

- **Offline WXR XML Parsing (`scripts/parse-wxr.mjs`)**:
  - Extracts `<wp:author>` records and maps `<dc:creator>` logins (e.g. `rowan`) to full author display names (`Rowan Fields`).
  - Extracts `<wp:category>` and `<wp:tag>` taxonomy definitions and per-item category/tag assignments.
  - Parses `post`, `page`, and `attachment` `<item>` records, including CDATA-wrapped fields and `<wp:postmeta>` key-value pairs.
  - **Featured Image Resolution (`resolveFeaturedImages`)**: Automatically joins each post/page's `_thumbnail_id` postmeta against the matching `attachment` item's `<wp:attachment_url>` and maps it to the `hero` `'image'` field.
  - **Publication & Draft Status**: Maps `<wp:status>publish</wp:status>` to `published: true` and preserves `draft`, `pending`, and `private` items with `published: false`.
- **Gutenberg & Classic HTML → GFM & Blocks (`scripts/html-to-markdown.mjs`)**:
  - **Prose (`htmlToMarkdown`)**: Strips `<!-- wp:... -->` and `<!-- /wp:... -->` block comments, converts `<h1>`–`<h6>`, `<p>`, `<br>`, `<hr>`, `<strong>`/`<b>`, `<em>`/`<i>`, `<del>`/`<s>`, `<code>`, `<pre><code class="language-*">` (preserving language tags), `<a href>`, nested `<ul>`/`<ol>`/`<li>` lists, `<blockquote>`, `<figure>` + `<img>` + `<figcaption>`, **HTML `<table>` (`<thead>`/`<tbody>`/`<tr>`/`<th>`/`<td>`) → GFM pipe tables**, and decodes HTML entities (`&amp;`, `&#8217;`, `&#8212;`, etc.).
  - **Structured Blocks (`htmlToBlocks`)**: Parses top-level `<!-- wp:columns -->` / `<!-- wp:column -->` layouts into typed `@tanstack/cms-core` `columns` blocks (`{ _type: 'columns', left, right }`) alongside `richText` blocks.

### Partially Supported (Requires Configuration or Manual Adaptation)

- **Categories & Tags (`category`, `post_tag`)**: `parseWxr()` extracts `item.categories` and `item.tags` arrays on every item. By default they are listed in `MIGRATION.md`, or you can add `{ name: 'tags', label: 'Tags', type: 'multiselect', options: [...] }` to your `post` collection in `src/cms.config.ts` and pass `item.tags` directly into `seedDocuments`.
- **Self-Hosted `wp-content/uploads/...` Media Files**: The converter maps featured images and inline `<img>` tags to their source URLs. Before shutting down your old WordPress host, download `wp-content/uploads/...` files into `<dataDir>/uploads/` and rewrite URLs to `/api/media/<filename>`.
- **Advanced Custom Fields (ACF) in `<wp:postmeta>`**: `parseWxr()` parses `<wp:postmeta>` keys; custom meta fields beyond `_thumbnail_id` can be mapped in `migrate-wordpress.mjs` to any of `@tanstack/cms-core`'s 13 field types (`text`, `textarea`, `markdown`, `number`, `boolean`, `image`, `select`, `multiselect`, `relation`, `date`, `datetime`, `json`, `blocks`).

### Not Supported (Flagged in `MIGRATION.md` Gap Report)

- **PHP Shortcodes (`[shortcode]`) & Server-Rendered Gutenberg Dynamic Blocks**: Shortcode macros and PHP-rendered dynamic blocks are not executed; convert them to core blocks (`cta`, `callout`, `embed`, `columns`) or strip them during migration.
- **Navigation Menus (`nav_menu_item`), Widgets, and Customizer Options**: WordPress menu items and sidebar widgets are skipped; configure site chrome via `defineCms({ theme })`.
- **WordPress Comments (`<wp:comment>`) & User Password Hashes**: Visitor comments and PHP `wp_users` password hashes are not imported.

## Quick Reference: WordPress WXR → TanStack CMS Mapping

### Post Types → Collections

| WordPress `<wp:post_type>` | TanStack CMS (`cms.config.ts`) | Notes |
|---|---|---|
| `page` | `page` collection | `<content:encoded>` HTML → `blocks` (`htmlToBlocks` / `richText`) |
| `post` | `post` collection | `<content:encoded>` HTML → flat Markdown `body`; `_thumbnail_id` → `hero` |
| `attachment` | Resolved into `'image'` URLs | Used by `resolveFeaturedImages()` to map `_thumbnail_id` → attachment URL |
| `category`, `post_tag` | `'multiselect'` field or Gap | Parsed by `parseWxr()`; map to `multiselect` or record in `MIGRATION.md` |
| `nav_menu_item` | — | Recorded in `MIGRATION.md` gap report |

### Item Elements → Fields

| WordPress WXR Element | Core Field | Type | Notes |
|---|---|---|---|
| `<title>` | `title` | `'text'` | `titleField: 'title'` |
| `<wp:post_name>` | `slug` | `'text'` | Also used as the stable document ID |
| `_thumbnail_id` (`<wp:postmeta>`) | `hero` | `'image'` | Resolved against `attachment` items' `<wp:attachment_url>` |
| `<dc:creator>` | `author` | `'text'` | Resolved against channel `<wp:author>` display names (e.g. `rowan` → `Rowan Fields`) |
| `<excerpt:encoded>` | `excerpt` | `'textarea'` | Plain text / Markdown excerpt |
| `<content:encoded>` | `blocks` (pages) or `body` (posts) | `'blocks'` / `'textarea'` | Converted from Gutenberg/classic HTML via `htmlToBlocks` / `htmlToMarkdown` |
| `<wp:status>` | `published` | `'boolean'` | `published = status === 'publish'` (`draft` / `private` → `false`) |

## 1. Parse WXR & Convert Gutenberg / Classic HTML to Markdown

The skill ships two zero-dependency scripts:

- **`scripts/parse-wxr.mjs`** (`parseWxr`, `resolveFeaturedImages`) — Extracts `<wp:author>` login-to-display-name mappings, `<wp:category>` and `<wp:tag>` terms, and all `<item>` records (`post`, `page`, `attachment`), then resolves each item's `_thumbnail_id` postmeta to the corresponding attachment URL.
- **`scripts/html-to-markdown.mjs`** (`htmlToMarkdown`, `htmlToBlocks`) — Strips Gutenberg `<!-- wp:... -->` and `<!-- /wp:... -->` block comments and converts HTML to GitHub-Flavored Markdown and typed CMS blocks:
  - Headings `<h1>`–`<h6>` → `#`–`######`
  - Paragraphs `<p>`, line breaks `<br>`, horizontal rules `<hr>`
  - Inline `<strong>`/`<b>` → `**`, `<em>`/`<i>` → `*`, `<del>`/`<s>` → `~~`, `<code>` → `` ` ``, `<a href>` → `[text](href)`
  - Code blocks `<pre><code class="language-*">` → fenced ```` ```lang ```` blocks
  - HTML `<table>` (`<thead>`, `<tbody>`, `<tr>`, `<th>`, `<td>`) + `<figcaption>` → **GFM pipe tables**
  - Gutenberg `<!-- wp:columns -->` → typed `columns` blocks (`{ _type: 'columns', left, right }`)
  - Nested lists `<ul>`/`<ol>`/`<li>`, blockquotes `<blockquote>` → `>`, and figures/images `<img src alt>` → `![alt](src)`
  - Decodes HTML entities (`&amp;`, `&mdash;`, numeric entities) in both CDATA bodies and attributes

Run the migrator against your WXR XML file:

```bash
pnpm --filter wordpress-after migrate:data
# runs: node scripts/migrate-wordpress.mjs ../wordpress-before/export.wxr.xml
```

## 2. Configure `cms.config.ts`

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
      label: 'Posts',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'slug', label: 'Slug', type: 'text' },
        { name: 'author', label: 'Author', type: 'text' },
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
    {
      type: 'columns',
      label: 'Two columns',
      fields: [
        { name: 'left', label: 'Left column (markdown)', type: 'textarea' },
        { name: 'right', label: 'Right column (markdown)', type: 'textarea' },
      ],
    },
  ],
  seed: { documents: seedDocuments },
  theme: {
    name: 'Field & Fork',
    tagline: 'Notes from a four-season kitchen garden',
    variant: 'blog',
  },
  auth: createMockAuth(),
})
```

## Next Steps

- [From Sanity](./from-sanity) - Migrate Sanity Portable Text and datasets
- [Migration Overview](./overview) - Compare all five product migration guides
- [@tanstack/cms-core API](../api/cms-core) - Explore the client-safe API
