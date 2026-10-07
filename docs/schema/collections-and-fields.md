---
title: Collections & Fields
id: collections-and-fields
order: 1
description: "Define content collections and fields in @tanstack/cms-core with defineCms() and derive Zod schemas, defaults, admin forms, and AI tool schemas automatically."
keywords:
  - tanstack cms
  - collections
  - fields
  - schema as code
  - defineCms
  - schemaFor
  - scalarSchemaFor
  - emptyDoc
  - SeedStore
---

In `@tanstack/cms-core`, collections and block types are declared once as lists of field descriptors in `defineCms()`. Everything else in the CMS is derived from those descriptors:

- **Zod schemas** (`schemaFor`, `scalarSchemaFor`, `blocksSchema`, `aiBlocksSchema`) for store validation and AI structured output
- **Admin forms** (`/edit/$collection/$id`) — one input control per field type
- **On-page visual editors** (`InteractivePageContent`, `InteractivePostContent`)
- **System prompts and tool schemas** for the content agent, HTTP MCP server, and WebMCP

## Defining Collections

Pass a `collections` map to `defineCms()` in your app's `src/cms.config.ts`. Each `Collection` specifies:

- `name` — The collection key in `store.documents[name]` (e.g., `'page'`, `'post'`)
- `label` — Human-readable plural label shown in `/content`, `/review`, and `/`
- `titleField` — Name of the field used as the document title in list views
- `fields` — Ordered array of `Field` descriptors (`{ name, label, type }`)

```typescript
import { defineCms } from '@tanstack/cms-core'
import type { Collection } from '@tanstack/cms-core'

const collections: Record<string, Collection> = {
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
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'body', label: 'Body', type: 'textarea' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  },
}

export const cms = defineCms({
  collections,
  blockTypes: [
    {
      type: 'richText',
      label: 'Rich text',
      fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'textarea' }],
    },
  ],
})
```

## Field Types

`@tanstack/cms-core` supports six built-in `FieldType` values:

| `FieldType` | Default Value (`emptyDoc`) | Derived Zod Schema (`schemaFor`) | Admin / On-Page Editor Control |
|---|---|---|---|
| `'text'` | `''` | `z.string().describe(field.label)` | Single-line `<input type="text">` |
| `'textarea'` | `''` | `z.string().describe(field.label)` | `MarkdownEditor` (Write / Split / Preview + toolbar + AI) |
| `'number'` | `0` | `z.number().describe(field.label)` | Numeric `<input type="number">` |
| `'boolean'` | `false` | `z.boolean().describe(field.label)` | Checkbox `<input type="checkbox">` |
| `'image'` | `''` | `z.string().optional().default('').describe('<label> (image URL)')` | `ImageField` (file upload + Gemini AI generate/edit) |
| `'blocks'` | `[]` | `blocksSchema().describe(field.label)` | `BlockEditor` (ordered list of typed blocks) |

> [!NOTE]
> For `textarea` fields named `'excerpt'` or `'description'`, the admin editor opens `MarkdownEditor` in compact `'write'` mode (`rows={4}`). All other `textarea` fields open in `'split'` mode (`rows={10}`) with a live GFM preview.

## Built-In Collection Conventions

While you can define any collection name and fields for `/content`, `/edit/$collection/$id`, `/agent`, `/review`, and MCP/WebMCP, the public reader routes recognize two conventions:

1. **`page` collection** — Rendered at `/p/$id` (and at `/` when `theme.variant === 'docs'` and a page has `slug: '/'`). Supports `title`, `slug`, `blocks` (rendered via `BlockView` and `InteractivePageContent`), `published`, and optional docs-navigation fields `sidebarLabel` (`text`) and `sidebarOrder` (`number`).
2. **`post` collection** — Rendered at `/post/$id` and featured in card grids on `/` when `theme.variant === 'blog'`. Supports `title`, `author`, `excerpt`, `hero` (`image`), `body` (`textarea` Markdown), and `published` via `InteractivePostContent`.

Additionally, in `/content` (the admin collection list), if any collection includes an `image` field and a document has a non-empty `doc.hero` string, `MediaImg` renders a thumbnail preview in the row.

## Derived Zod Schemas & Defaults

`@tanstack/cms-core` exports helpers to inspect collections and validate documents at runtime:

```typescript
import {
  collections,
  emptyDoc,
  scalarSchemaFor,
  schemaFor,
} from '@tanstack/cms-core'

const postCollection = collections().post

// Create a blank document with every field initialized to its default value
const blank = emptyDoc(postCollection)
// { title: '', author: '', excerpt: '', hero: '', body: '', published: false }

// Validate a full document (including blocks)
const fullSchema = schemaFor(postCollection)
const parsed = fullSchema.parse({
  ...blank,
  title: 'Hello World',
  published: true,
})

// Validate only scalar fields (omits `blocks` fields — used for LLM structured output)
const scalarSchema = scalarSchemaFor(postCollection)
```

Why does `scalarSchemaFor(collection)` exist alongside `schemaFor(collection)`?

Because `blocksSchema()` produces a `z.discriminatedUnion('_type', ...)` which compiles to JSON Schema `oneOf`. Providers like Anthropic reject `oneOf` in `outputSchema` structured output. In `proposeEdit`, the inline editing agent validates scalar fields with `scalarSchemaFor(collection)` and preserves `blocks` untouched, while `editPageBlocks` uses the flat union-free `aiBlocksSchema()`. See [Blocks & Rendering](./blocks-and-rendering) for details.

## Seeding Initial Content (`SeedStore`)

Pass a `seed` object to `defineCms()` so a fresh clone or container has initial documents on first boot:

```typescript
import { defineCms } from '@tanstack/cms-core'
import type { SeedStore } from '@tanstack/cms-core'

const seed: SeedStore = {
  documents: {
    page: {
      home: {
        title: 'Welcome',
        slug: '/',
        hero: '',
        blocks: [
          {
            _type: 'richText',
            markdown: 'Welcome to **TanStack CMS**.',
          },
        ],
        published: true,
      },
    },
    post: {
      'first-post': {
        title: 'First Post',
        author: 'Jane',
        excerpt: 'Getting started.',
        body: 'Write in GitHub-Flavored Markdown.',
        published: true,
      },
    },
  },
}
```

When the server reads the store and `<dataDir>/cms.json` does not exist yet, it initializes `documents` from `seed.documents` and persists `.data/cms.json` atomically.

## Next Steps

- [Blocks & Rendering](./blocks-and-rendering) - Configure the block palette and public block renderer
- [Theming & Layout Variants](./theming-and-variants) - Customize colors, fonts, and `default` / `blog` / `docs` layouts
- [Storage & Persistence](../architecture/storage) - Understand how `.data/cms.json` persists documents and pending writes
