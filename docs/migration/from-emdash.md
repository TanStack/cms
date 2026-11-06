---
title: From EmDash
id: from-emdash
order: 4
description: "Migrate a Cloudflare EmDash site to TanStack CMS: architectural differences, the collection, field, taxonomy, and byline mapping, Portable Text to Markdown, loading content with tanstack-cms import, parity tests, and the remaining gaps."
keywords:
  - tanstack cms
  - emdash migration
  - cloudflare emdash
  - portable text to markdown
  - emdash-to-tanstack-cms
  - emdash vs tanstack cms
---

This guide ports an **EmDash** site (Cloudflare's Astro-native CMS) onto TanStack CMS (`@tanstack/cms-core`, `@tanstack/cms-api`, and `@tanstack/cms-ui-react`).

- **Agent skill**: [`.claude/skills/emdash-to-tanstack-cms/SKILL.md`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/emdash-to-tanstack-cms/SKILL.md)
- **Worked example**: [`examples/emdash-before`](https://github.com/TanStack/tanstack-cms/blob/main/examples/emdash-before) (`:3014`) → [`examples/emdash-after`](https://github.com/TanStack/tanstack-cms/blob/main/examples/emdash-after) (`:3015`), with its [`MIGRATION.md`](https://github.com/TanStack/tanstack-cms/blob/main/examples/emdash-after/MIGRATION.md) and parity test `src/migration.test.ts`

## Architectural Differences

EmDash and TanStack CMS are close neighbours: both are TypeScript, SQL-backed, and agent-ready with built-in MCP. They differ in framework, schema source, and rich-text format:

| Layer | EmDash | TanStack CMS |
|---|---|---|
| **Framework** | Astro integration with page templates in your repo | TanStack Start; routes come from `@tanstack/cms-ui-react` through `createRoutes(definition)` and can be replaced or dropped |
| **Runtime & storage** | Cloudflare Workers with D1, or SQLite/libSQL/Postgres | Node with `createSqliteStorage()` by default, `createD1Storage()` for Cloudflare D1, or `createLibsqlStorage()` for Turso; local or S3-compatible media (including R2) |
| **Schema** | Collections described as JSON (`seed.json`, admin-editable) | TypeScript schema-as-code in `defineCms({ collections, blockTypes })` |
| **Rich text** | Portable Text JSON | GitHub-Flavored Markdown plus typed blocks |
| **Taxonomies & bylines** | First-class `taxonomies` and `bylines` | `multiselect` fields (or a collection + `relation`) and an `author` collection with a `relation` |
| **Agent writes** | Through MCP | Through MCP and WebMCP, staged in the review queue (`/review`) until a person approves them |
| **Site chrome** | `menus`, `widgetAreas`, `sections` records | App code, `theme`, or a singleton collection |

## Pros & Cons of Migrating

### Pros

- **Offline, auth-free migration.** EmDash's `seed/seed.json` holds both the schema and the content, so the migrator reads one file with no server or token.
- **Governed agent writes.** Every MCP/WebMCP or content-agent write waits in `/review` with a diff.
- **Readable content.** Portable Text becomes Markdown and typed blocks.
- **Same editorial features.** EmDash's `drafts`, `revisions`, `scheduling`, `search`, and `seo` support all have built-in equivalents.

### Cons & Tradeoffs

- **Hierarchical taxonomies flatten.** A `multiselect` holds term slugs without parents.
- **Site chrome isn't data.** Menus, widget areas, and sections move into app code.
- **Different framework target.** EmDash is an Astro integration on Cloudflare Workers + D1; TanStack CMS runs on TanStack Start (with `createSqliteStorage()` on Node, `createLibsqlStorage()` on Turso, or `createD1Storage()` from `@tanstack/cms-core/storage` for Cloudflare D1).

## The 1.0 Mapping

### Collections and entry metadata

| EmDash | TanStack CMS | Notes |
|---|---|---|
| `pages` | `page` with `blocks` | `content` → one `richText` block |
| `posts` | `post` | `content` → `body` (`richtext`); `featured_image` → `hero` |
| entry `slug` | `slug` (`type: 'slug'`, `unique: true`) | Also the document id |
| entry `status` | `published` | `status === 'published'` |
| `supports: drafts, revisions, scheduling, search` | Built in | `publishAt`/`unpublishAt` for scheduling |
| `supports: seo` | `seoField()` | Plus `path` for the sitemap |
| `taxonomies` (`category`, `tag`) | `categories`, `tags` (`multiselect`) | Term slugs as values, term labels as option labels |
| `bylines` | `author` collection + `authors` (`relation`, `many: true`) | Plus a plain-text `author` credit that the post page renders |
| `settings.title`/`tagline` | `theme.name`/`theme.tagline` | |

### Field types

| EmDash | Core `type` |
|---|---|
| `string` | `text` (`required` carries over) |
| `text` | `textarea` |
| `slug`, `url` | `slug`, `url` |
| `number`, `integer`, `boolean` | `number`, `boolean` |
| `datetime` | `datetime` |
| `select`, `multiSelect` | `select`, `multiselect` with `options` |
| `json` | `json` |
| `image`, `file` | `image` (`$media.url` / `asset.url`) |
| `reference` | `relation` (`many: true` for lists) |
| `repeater` | `array` with `fields` |
| `blocks` | `blocks` |
| `portableText` | `richtext`/`markdown`, or a `richText` block |

## 1. Configure `cms.config.ts`

The worked example's schema, without its theme and seed:

```typescript validate=type
import { defineCms, defineCollection } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [
    defineCollection({
      name: 'page',
      label: 'Pages',
      titleField: 'title',
      path: (_doc, id) => `/p/${id}`,
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'slug', unique: true },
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
      admin: { columns: ['categories', 'published'] },
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'slug', unique: true },
        { name: 'hero', label: 'Featured image', type: 'image' },
        { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
        { name: 'body', label: 'Body', type: 'richtext' },
        { name: 'author', label: 'Byline', type: 'text' },
        { name: 'authors', label: 'Authors', type: 'relation', collection: 'author', many: true },
        {
          name: 'categories',
          label: 'Categories',
          type: 'multiselect',
          options: [
            { value: 'development', label: 'Development' },
            { value: 'design', label: 'Design' },
            { value: 'notes', label: 'Notes' },
          ],
        },
        {
          name: 'tags',
          label: 'Tags',
          type: 'multiselect',
          options: [
            { value: 'webdev', label: 'Web Development' },
            { value: 'opinion', label: 'Opinion' },
            { value: 'tools', label: 'Tools' },
            { value: 'creativity', label: 'Creativity' },
          ],
        },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    }),
    defineCollection({
      name: 'author',
      label: 'Authors',
      titleField: 'name',
      fields: [
        { name: 'name', label: 'Display name', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'slug', unique: true },
        { name: 'guest', label: 'Guest contributor', type: 'boolean' },
      ],
    }),
  ],
  blockTypes: [
    {
      type: 'richText',
      label: 'Rich text',
      fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'markdown' }],
    },
  ],
  theme: { name: 'My Blog', variant: 'blog' },
})
```

## 2. Convert Portable Text and Load the Content

`scripts/portable-text-to-markdown.mjs` exports `portableTextToMarkdown(value)` and `portableTextToBlocks(value)`:

- **Blocks**: `style` (`normal`, `h1`–`h6`, `blockquote`) and nested `listItem` lists.
- **Spans**: decorators (`strong`, `em`, `code`, `strike-through`; `underline` has no Markdown form) and `markDefs` links.
- **Object blocks**: `image`, `code`, `gallery`, `table`, `callout`/`note`/`alert`, `columns`, `embed`, and `cta`, as Markdown or as typed core blocks.
- **Unknown `_type`s** are reported by the migrator.

`scripts/migrate-emdash.mjs` reads `seed/seed.json`, converts every entry, maps taxonomy terms and bylines, and prints the term lists to paste into the `multiselect` options:

```bash
node scripts/migrate-emdash.mjs ../emdash-before/seed/seed.json --export cms-export.json
npx tanstack-cms import cms-export.json
```

`tanstack-cms import` writes the documents into the configured storage with a revision each and keeps the content out of the client bundle. Use `--mode replace --yes` for exact re-runs. Imports skip hooks and validation, so run the parity test first; it catches taxonomy values missing from the options.

The migrator also writes `src/seed-data.ts`; `defineCms({ seed: { documents: seedDocuments } })` loads it into an empty store (or on `tanstack-cms seed --force`). The worked example ships that way so it runs with no setup.

## 3. Verify

1. `pnpm --filter emdash-after test:types` and `build`.
2. `pnpm --filter emdash-after test:lib` runs `src/migration.test.ts`. It checks that every document passes `schemaFor(collection)`; that the counts match `emdash-before/seed/seed.json` (1 page, 8 posts with 7 published, 2 authors); that titles, slugs, excerpts, terms, and Portable Text bodies survived; that `seedContent()` and `importContent()` load queryable documents; that `listAs(ctx, { where: { tags: 'opinion' } })` finds 4 posts; and that `getAs(ctx, { collection: 'post', locator })` populates `authors` with their display names.
3. Live: compare `total` from `POST /api/cms/v1/ops/listDocumentSummaries` (`{"collection":"post","status":"all"}`) with `seed.json`, then open `/`, `/post/<id>`, and `/sitemap.xml`.

## Remaining Gaps

- **Taxonomy hierarchy and archives**: category parents are flattened, and `/category/<slug>` pages need an app route.
- **Bylines on the page**: the built-in post page renders the plain-text `author` credit, not the `authors` relation; byline roles beyond order aren't modeled.
- **Menus, widget areas, sections, and settings**: rebuild in app code or a singleton collection.
- **Media bytes**: images stay remote URLs until uploaded to the media library.
- **Per-entry SEO**: not in the seed export; add `seoField()` and fill it in.
- **Users and roles**: configure `auth.getUser` and roles.
- **Cloudflare D1/Workers**: `createD1Storage()` from `@tanstack/cms-core/storage` and `createS3Media()` from `@tanstack/cms-media-s3` (for R2) are built in; wire the Worker's `env.DB` binding into `defineCms({ storage: createD1Storage({ binding: () => env.DB }) })`.

## Next Steps

- [Migration overview](./overview)
- [From Sanity](./from-sanity), which shares the Portable Text converter
- [Collections and fields](../schema/collections-and-fields)
- [Storage](../architecture/storage)
