---
title: From WordPress
id: from-wordpress
order: 5
description: "Migrate a WordPress WXR XML export to @tanstack/cms-core by parsing posts, pages, authors, and featured-image attachments and converting Gutenberg and classic HTML to Markdown."
keywords:
  - tanstack cms
  - wordpress migration
  - wxr export
  - gutenberg to markdown
  - html to markdown
  - wordpress-to-tanstack-cms
---

This guide ports a **WordPress** site onto `@tanstack/cms-core` from a standard **WXR** (WordPress eXtended RSS) XML export.

- **Claude Code skill**: [`.claude/skills/wordpress-to-tanstack-cms/SKILL.md`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/wordpress-to-tanstack-cms/SKILL.md)
- **Worked example**: `examples/wordpress-before/export.wxr.xml` → `examples/wordpress-after` (`:3016`)

## Why Use a WXR Export?

WordPress's built-in **wp-admin → Tools → Export → "All content"** produces a single `.xml` file containing posts, pages, drafts, authors, categories, tags, `attachment` items, and `<wp:postmeta>` records (including `_thumbnail_id` for featured images).

Unlike the public `/wp-json/wp/v2/posts` REST API, a WXR export requires no running WordPress/MySQL server, includes unpublished drafts, and preserves raw `<content:encoded>` Gutenberg block comments (`<!-- wp:... -->`) and classic HTML.

## Quick Reference: WordPress WXR → TanStack CMS

### Post Types → Collections

| WordPress `<wp:post_type>` | TanStack CMS (`cms.config.ts`) | Notes |
|---|---|---|
| `page` | `page` collection | `<content:encoded>` HTML → `blocks` (`[{ _type: 'richText', markdown }]`) |
| `post` | `post` collection | `<content:encoded>` HTML → flat Markdown `body`; `_thumbnail_id` → `hero` |
| `attachment` | Resolved into `'image'` URLs | Used by `resolveFeaturedImages()` to map `_thumbnail_id` → attachment URL |
| `nav_menu_item`, categories, tags | — | Recorded in `MIGRATION.md` gap report |

### Item Elements → Fields

| WordPress WXR Element | Core Field | Type | Notes |
|---|---|---|---|
| `<title>` | `title` | `'text'` | `titleField: 'title'` |
| `<wp:post_name>` | `slug` | `'text'` | Also used as the stable document ID |
| `_thumbnail_id` (`<wp:postmeta>`) | `hero` | `'image'` | Resolved against `attachment` items' `<wp:attachment_url>` |
| `<dc:creator>` | `author` | `'text'` | Resolved against channel `<wp:author>` display names (e.g. `rowan` → `Rowan Fields`) |
| `<excerpt:encoded>` | `excerpt` | `'textarea'` | Plain text / Markdown excerpt |
| `<content:encoded>` | `blocks` (pages) or `body` (posts) | `'blocks'` / `'textarea'` | Converted from Gutenberg/classic HTML to Markdown |
| `<wp:status>` | `published` | `'boolean'` | `published = status === 'publish'` (`draft` / `private` → `false`) |

## 1. Parse WXR & Convert Gutenberg / Classic HTML to Markdown

The skill ships two zero-dependency scripts:

- **`scripts/parse-wxr.mjs`** (`parseWxr`, `resolveFeaturedImages`) — Extracts `<wp:author>` login-to-display-name mappings, `<wp:category>` and `<wp:tag>` terms, and all `<item>` records (`post`, `page`, `attachment`), then resolves each item's `_thumbnail_id` postmeta to the corresponding attachment URL.
- **`scripts/html-to-markdown.mjs`** (`htmlToMarkdown`) — Strips Gutenberg `<!-- wp:... -->` and `<!-- /wp:... -->` block comments and converts HTML to GitHub-Flavored Markdown:
  - Headings `<h1>`–`<h6>` → `#`–`######`
  - Paragraphs `<p>`, line breaks `<br>`, horizontal rules `<hr>`
  - Inline `<strong>`/`<b>` → `**`, `<em>`/`<i>` → `*`, `<code>` → `` ` ``, `<a href>` → `[text](href)`
  - Code blocks `<pre><code>` → fenced ```` ``` ```` blocks
  - Lists `<ul>`/`<ol>`/`<li>`, blockquotes `<blockquote>` → `>`, and images `<img src alt>` → `![alt](src)`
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

## 3. What Needs Human Judgment (Gap Report)

- **Taxonomies (`category`, `post_tag`)**: Parsed by `parseWxr` (`item.categories`, `item.tags`), but omitted from the default collection fields unless you add a `tags` / `category` text field.
- **`wp-content/uploads` media bytes**: Featured images and inline `<img>` URLs point to their source URLs; download and re-home self-hosted `wp-content/uploads/...` files into `.data/uploads/` (`saveImage`) before decommissioning the old WordPress host.
- **Shortcodes, ACF, and complex Gutenberg layout blocks**: Custom `[shortcodes]`, ACF `postmeta` fields beyond `_thumbnail_id`, and multi-column Gutenberg wrappers degrade to plain text unless mapped in `migrate-wordpress.mjs`.

## Next Steps

- [Migration Overview](./overview) - Compare all four migration skills
- [@tanstack/cms-core API](../api/cms-core) - Explore the client-safe API
