---
title: From WordPress
id: from-wordpress
order: 5
description: "Migrate a WordPress site from a WXR export to TanStack CMS: architectural differences, the post type, field, taxonomy, and permalink mapping, Gutenberg and classic HTML to Markdown, loading content with tanstack-cms import, parity tests, and the remaining gaps."
keywords:
  - tanstack cms
  - wordpress migration
  - wxr export
  - gutenberg to markdown
  - html to markdown
  - wordpress-to-tanstack-cms
  - wordpress vs tanstack cms
---

This guide ports a **WordPress** site onto TanStack CMS (`@tanstack/cms-core`, `@tanstack/cms-api`, and `@tanstack/cms-ui-react`) from a standard **WXR** (WordPress eXtended RSS) export.

- **Agent skill**: [`.claude/skills/wordpress-to-tanstack-cms/SKILL.md`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/wordpress-to-tanstack-cms/SKILL.md)
- **Worked example**: [`examples/wordpress-before/export.wxr.xml`](https://github.com/TanStack/tanstack-cms/blob/main/examples/wordpress-before) → [`examples/wordpress-after`](https://github.com/TanStack/tanstack-cms/blob/main/examples/wordpress-after) (`:3016`), with its [`MIGRATION.md`](https://github.com/TanStack/tanstack-cms/blob/main/examples/wordpress-after/MIGRATION.md) and parity test `src/migration.test.ts`

## Architectural Differences

WordPress is a PHP monolith whose schema lives implicitly in `wp_posts`, `wp_postmeta`, and plugins. TanStack CMS is a TypeScript schema-as-code engine inside a TanStack Start app:

| Layer | WordPress | TanStack CMS |
|---|---|---|
| **Runtime** | PHP + MySQL/MariaDB, themes, and runtime plugin hooks | Node + TanStack Start; routes from `@tanstack/cms-ui-react` through `createRoutes(definition)` |
| **Storage** | `wp_posts` + key-value `wp_postmeta` | Typed JSON documents in a `StorageAdapter` (embedded Postgres via PGlite by default, `createPostgresStorage()` for production), with revisions |
| **Schema** | Post types, `register_post_type()`, ACF field groups | `defineCms({ collections, blockTypes })` drives validation, admin forms, the renderer, the HTTP API, and MCP tools |
| **Content** | HTML with Gutenberg block comments, or classic HTML | GitHub-Flavored Markdown plus typed blocks |
| **Taxonomies** | Categories and tags | `multiselect` fields (or a collection + `relation`) |
| **Permalinks** | `/%postname%/` and friends | `/post/<id>` and `/p/<id>`, with a `redirect` document per old permalink |
| **Media** | `attachment` posts + `wp-content/uploads` | A media library (local or `createS3Media()`) and URL-valued `image` fields |
| **Extensions** | PHP plugins | App code: TanStack Start routes and server functions, collection hooks, and webhooks |

## Pros & Cons of Migrating

### Pros

- **No PHP, MySQL, or plugin patching.** One Node process with embedded Postgres (PGlite), or a Postgres server in production.
- **Offline migration.** **Tools → Export → All content** produces a WXR file with posts, pages, drafts, authors, terms, and attachments, so WordPress needn't be running.
- **Clean content.** Gutenberg comments and legacy HTML become Markdown and typed blocks.
- **Built-in redirects, sitemap, SEO fields, drafts, revisions, scheduling, and a review queue** that covers agent writes from MCP and WebMCP.

### Cons & Tradeoffs

- **No plugin ecosystem.** WooCommerce, Gravity Forms, WPML, and similar plugins need native replacements.
- **Shortcodes and PHP template tags** are plain text in WXR and need converter rules or cleanup.
- **Comments** aren't imported.

## The 1.0 Mapping

| WordPress | TanStack CMS | Notes |
|---|---|---|
| `page` post type | `page` collection with `blocks` | Body → one `richText` block |
| `post` post type | `post` collection | Body → `body` (`richtext`) |
| custom post types | Their own collections | |
| `post_title` | `title` (`text`, `required: true`) | |
| `post_name` | `slug` (`text`, `unique: true`) | Stored as `/<post_name>`; also the document id |
| `_thumbnail_id` | `hero` (`image`) | Resolved to the attachment URL |
| `dc:creator` | `author` (`text`) | Display name; rendered by the post page |
| `excerpt:encoded` | `excerpt` (`textarea`) | |
| `wp:status` | `published` | `publish` → true; draft, pending, and private → false |
| scheduled (`future`) posts | `publishAt` | Not set by the shipped script |
| categories, tags | `categories`, `tags` (`multiselect`) | Term slugs as values, names as labels |
| `<link>` permalink | `redirect` doc `{ from, to, permanent: true }` | `redirectsCollection()`; published items with a pretty permalink |
| Yoast / RankMath meta | `seoField()` | Not migrated by the script |
| ACF fields | `text`, `number`, `select`, `group`, `array`, `relation`, … | Per field group |

## 1. Configure `cms.config.ts`

The worked example's schema, without its theme and seed:

```typescript validate=type
import { defineCms, defineCollection, redirectsCollection } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [
    defineCollection({
      name: 'page',
      label: 'Pages',
      titleField: 'title',
      path: (_doc, id) => `/p/${id}`,
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'text', unique: true },
        { name: 'blocks', label: 'Content', type: 'blocks' },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    }),
    defineCollection({
      name: 'post',
      label: 'Blog posts',
      titleField: 'title',
      imageField: 'hero',
      summaryField: 'excerpt',
      bylineField: 'author',
      bodyField: 'body',
      path: (_doc, id) => `/post/${id}`,
      admin: { columns: ['author', 'categories', 'published'] },
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'text', unique: true },
        { name: 'hero', label: 'Featured image', type: 'image' },
        { name: 'author', label: 'Author', type: 'text' },
        { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
        { name: 'body', label: 'Body', type: 'richtext' },
        {
          name: 'categories',
          label: 'Categories',
          type: 'multiselect',
          options: [
            { value: 'growing', label: 'Growing' },
            { value: 'soil', label: 'Soil' },
          ],
        },
        {
          name: 'tags',
          label: 'Tags',
          type: 'multiselect',
          options: [
            { value: 'beginner', label: 'Beginner' },
            { value: 'tomatoes', label: 'Tomatoes' },
          ],
        },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    }),
    redirectsCollection(),
  ],
  blockTypes: [
    {
      type: 'richText',
      label: 'Rich text',
      fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'markdown' }],
    },
  ],
  theme: { name: 'The Garden Path', variant: 'blog' },
})
```

## 2. Convert HTML and Load the Content

The skill ships three zero-dependency scripts:

- **`parse-wxr.mjs`** (`parseWxr`, `resolveFeaturedImages`) reads authors, terms, and `post`/`page`/`attachment` items (including CDATA and `wp:postmeta`), resolves `_thumbnail_id` to the attachment URL, and collects each item's category and tag slugs.
- **`html-to-markdown.mjs`** strips Gutenberg comments and converts headings, paragraphs, emphasis, strikethrough, inline and fenced code (with language), links, nested lists, blockquotes, figures and images, and tables (GFM), for both Gutenberg and classic bodies. `htmlToBlocks()` emits typed `richText`, `image`, `code`, `callout`, `columns`, and `embed` blocks instead.
- **`migrate-wordpress.mjs`** maps each post type through its `CONFIG` entry, writes a `redirect` for every published permalink, and prints the term lists to paste into the `multiselect` options.

```bash
node scripts/migrate-wordpress.mjs ../wordpress-before/export.wxr.xml --export cms-export.json
npx tanstack-cms import cms-export.json
```

`tanstack-cms import` writes the documents into the configured storage with a revision each and keeps the content out of the client bundle. Use `--mode replace --yes` for exact re-runs. Imports skip hooks and validation, so run the parity test first; it catches terms missing from the options.

The migrator also writes `src/seed-data.ts`; `defineCms({ seed: { documents: seedDocuments } })` loads it into an empty store (or on `tanstack-cms seed --force`). The worked example ships that way so it runs with no setup.

## 3. Verify

1. `pnpm --filter wordpress-after test:types` and `build`.
2. `pnpm --filter wordpress-after test:lib` runs `src/migration.test.ts`. It checks that every document passes `schemaFor(collection)`; that the counts match `wordpress-before/export.wxr.xml` (1 published page, 5 posts with 4 published, and 5 redirects); that titles, authors, terms, both featured images, and Gutenberg and classic bodies survived; that `seedContent()` and `importContent()` load queryable documents; that `listAs(ctx, { where: { categories: 'growing' } })` finds 3 posts; and that `resolveRedirect()` maps `/starting-a-garden-journal/` and `/about` to the new URLs.
3. Live: compare `total` from `POST /api/cms/v1/ops/listDocumentSummaries` (`{"collection":"post","status":"all"}`) with the WXR, request an old permalink (301), and check `/sitemap.xml`.

## Remaining Gaps

- **Taxonomy archives and hierarchy**: `/category/<slug>` and `/tag/<slug>` pages need app routes; parent categories are flattened.
- **Media bytes**: featured and inline images still point at `wp-content/uploads` until uploaded to the media library and references rewritten.
- **Users**: WordPress users, roles, and passwords don't migrate; `author` is a display name. Configure `auth.getUser` and roles.
- **Menus, widgets, and options**: no core equivalent.
- **Custom fields, ACF, SEO plugins, and shortcodes**: not interpreted by the script.
- **Richer Gutenberg**: galleries, reusable blocks, and plugin blocks degrade.
- **Comments** and **revision history** (history starts at the import).
- **Absolute internal links**: links inside bodies keep the old host (`https://example.com/a-post/`); rewrite them if the domain changes.
- **Other permalink shapes**: only the exported permalinks get redirects; date-based or category-based URL variants need extra `redirect` documents.

## Next Steps

- [Migration overview](./overview)
- [Collections and fields](../schema/collections-and-fields)
- [Authentication](../architecture/authentication)
- [Production deployment](../deployment/production)
