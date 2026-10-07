---
title: From Payload CMS
id: from-payload
order: 2
description: "Migrate a Payload CMS v3 application to @tanstack/cms-core: map collections, fields, and blocks, convert Lexical rich-text JSON to Markdown, and verify parity."
keywords:
  - tanstack cms
  - payload cms migration
  - payload v3
  - lexical to markdown
  - payload-to-tanstack-cms
---

This guide ports a **Payload CMS v3** project onto `@tanstack/cms-core`.

- **Claude Code skill**: [`.claude/skills/payload-to-tanstack-cms/SKILL.md`](https://github.com/TanStack/tanstack-cms/blob/main/.claude/skills/payload-to-tanstack-cms/SKILL.md)
- **Worked example**: `examples/payload-before` (`:3010`) → `examples/payload-after` (`:3011`)

## Quick Reference: Payload → TanStack CMS

### Collections

| Payload (`payload.config.ts`) | TanStack CMS (`cms.config.ts`) | Notes |
|---|---|---|
| `pages` collection | `page` collection | `admin.useAsTitle: 'title'` → `titleField: 'title'` |
| `posts` collection | `post` collection | Flat Markdown `body` |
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
| `richText` (Lexical), flat | `'textarea'` | Converted from Lexical JSON to Markdown |
| `richText` (Lexical), in a block | `'richText'` block `markdown` | Converted from Lexical JSON to Markdown |
| `blocks` | `'blocks'` | Each Payload `blockType` maps to a core `_type` |
| `select` | `'text'` | Flattened to plain string; note in `MIGRATION.md` |
| `relationship`, `array`, `group`, `tabs` | — | Flagged in `MIGRATION.md` gap report |

### Blocks (`pages.layout` → `page.blocks`)

| Payload Block (`blockType`) | Core Block (`_type`) | Field Mapping |
|---|---|---|
| `hero` | `hero` | `heading`, `subheading`, `image` (upload → URL) |
| `richText` | `richText` | Lexical `content` → `markdown` |
| `image` | `image` | `image` (upload → URL), `caption` |
| `cta` | `cta` | `heading`, `label`, `href` |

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

The skill's converter (`scripts/lexical-to-markdown.mjs`) walks the Lexical tree and emits GitHub-Flavored Markdown:

- **Block nodes**: `paragraph`, `heading` (`h1`–`h6` → `#`–`######`), `quote` (`>`), `horizontalrule` (`---`), `list` (`bullet` / `number`, including nested lists) + `listitem`.
- **Inline nodes**: `text` with Lexical's format bitmask (`1` bold → `**`, `2` italic → `*`, `4` strikethrough → `~~`, `16` code → `` ` ``), `linebreak`, and `link` / `autolink` (`[text](url)`).
- **Unknown nodes**: Degrade gracefully to their inner text content rather than dropping text.

With the source Payload instance running (e.g., on `http://localhost:3010`), run the data migrator:

```bash
pnpm --filter payload-after migrate:data
# runs: node scripts/migrate-from-payload.mjs http://localhost:3010
```

The script fetches `/api/<collection>?limit=100&depth=2`, converts Lexical fields and blocks, and writes `src/seed-data.ts`.

## 3. What Needs Human Judgment (Gap Report)

- **Media bytes**: Resolved upload fields map `.url` strings; for production migrations, copy uploaded files into `.data/uploads` (or your storage adapter) and rewrite URLs to `/api/media/<uuid>`.
- **Hooks & access control**: Payload `beforeChange` / `afterRead` hooks and collection `access` functions map to TanStack Start server functions and `defineCms({ auth })` guards (`requireAdmin`, `requireAuthenticated`).
- **Custom Lexical nodes**: Tables, inline relationships, or custom Lexical blocks degrade to plain text unless added to `lexical-to-markdown.mjs`.

## Next Steps

- [From Astro Starlight](./from-astro-starlight) - File-based Markdown/MDX docs migration
- [From EmDash](./from-emdash) - Portable Text + `seed.json` migration
- [From WordPress](./from-wordpress) - WXR XML + Gutenberg/HTML migration
