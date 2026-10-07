---
title: From EmDash
id: from-emdash
order: 4
description: "Migrate a Cloudflare EmDash CMS site to @tanstack/cms-core by reading seed/seed.json off disk and converting Portable Text JSON to GitHub-Flavored Markdown."
keywords:
  - tanstack cms
  - emdash migration
  - portable text to markdown
  - cloudflare emdash
  - emdash-to-tanstack-cms
---

This guide ports an **EmDash** site (Cloudflare's Astro-native CMS) onto `@tanstack/cms-core`.

- **Claude Code skill**: [`.claude/skills/emdash-to-tanstack-cms/SKILL.md`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/emdash-to-tanstack-cms/SKILL.md)
- **Worked example**: `examples/emdash-before` (`:3014`) → `examples/emdash-after` (`:3015`)

## Why EmDash Combines the Payload and Starlight Patterns

- **Like Starlight**: You read the source **off disk** without booting a server. EmDash's REST API requires authentication, but `seed/seed.json` is the canonical, auth-free export containing both the schema (`collections[]`) and all content entries (`content`).
- **Like Payload**: Rich text is stored as a structured JSON tree (**Portable Text**), so the core of the migration is a deterministic Portable Text → Markdown converter (`scripts/portable-text-to-markdown.mjs`).

## Quick Reference: EmDash → TanStack CMS

### Collections

| EmDash (`seed/seed.json`) | TanStack CMS (`cms.config.ts`) | Notes |
|---|---|---|
| `pages` collection | `page` collection | `content` (`portableText`) → `blocks` (`[{ _type: 'richText', markdown }]`) |
| `posts` collection | `post` collection | `content` (`portableText`) → flat Markdown `body`; `featured_image` → `hero` |
| `taxonomies`, `bylines`, `menus`, `widgetAreas`, `sections` | — | Recorded in `MIGRATION.md` gap report |

### Field Types

| EmDash Field Type | Core `FieldType` | Notes |
|---|---|---|
| `string`, `slug`, `url` | `'text'` | Direct 1:1 mapping |
| `text` (e.g. `excerpt`) | `'textarea'` | Direct 1:1 mapping |
| `number`, `integer` | `'number'` | Direct 1:1 mapping |
| `boolean` | `'boolean'` | Direct 1:1 mapping |
| `image`, `file` (`featured_image`) | `'image'` | Extracts `$media.url` or `asset.url` string (`''` if absent) |
| `portableText` (in `pages`) | `'blocks'` | One `richText` block with converted Markdown |
| `portableText` (in `posts`) | `'textarea'` | Flat Markdown `body` |
| Entry envelope `status` | `'boolean'` (`published`) | `published = entry.status === 'published'` |

## 1. Convert Portable Text to Markdown

`scripts/portable-text-to-markdown.mjs` walks each Portable Text array and emits GitHub-Flavored Markdown:

- **`_type: 'block'`**: Converts `style` (`normal`, `h1`–`h6` → `#`–`######`, `blockquote` → `>`) and `listItem` (`bullet` / `number` with nesting `level`).
- **Spans & Marks**: Applies decorator marks (`strong` → `**`, `em` → `*`, `code` → `` ` ``, `strike-through` → `~~`) and resolves annotation mark keys against `block.markDefs` (`link` → `[text](href)`).
- **`image`, `code`, and `gallery` blocks**: Emits Markdown images (`![alt](url)`), fenced code blocks, and image lists.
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

## 3. What Needs Human Judgment (Gap Report)

- **Taxonomies & Bylines**: EmDash categories, tags, and multi-author `bylines` are not modeled in the default POC schema; flatten into text fields if needed.
- **Site chrome (`menus`, `widgetAreas`, `sections`, `settings`)**: Handled by `SiteShell` and `theme` tokens rather than database records.
- **Self-hosted media**: Remote URLs (such as Unsplash links in the EmDash seed) render directly via `MediaImg`; local media assets should be copied into `.data/uploads` and rewritten to `/api/media/<uuid>`.

## Next Steps

- [From WordPress](./from-wordpress) - Migrate a WordPress WXR XML export
- [From Payload CMS](./from-payload) - Migrate a Payload v3 app
