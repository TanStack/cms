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
  - InferDoc
  - InferBlock
---

In `@tanstack/cms-core`, collections and block types are declared once as lists of field descriptors in `defineCms()`. Everything else in the CMS is derived from those descriptors:

- **Zod schemas** (`schemaFor`, `scalarSchemaFor`, `blocksSchema`, `aiBlocksSchema`) for store validation and AI structured output
- **Admin forms** (`/edit/$collection/$id`) — one input control per field type
- **On-page visual editors** (`InteractivePageContent`, `InteractivePostContent`)
- **System prompts and tool schemas** for the content agent, HTTP MCP server, and WebMCP
- **End-to-end static TypeScript types** (`InferDoc`, `InferBlock`, `InferFieldValue`, and `Register`)

## Defining Collections

Pass a `collections` map to `defineCms()` in your app's `src/cms.config.ts`. Each `Collection` supports:

- `name` — The collection key in `store.documents[name]` (e.g., `'page'`, `'post'`)
- `label` — Human-readable plural label shown in `/content`, `/review`, and `/`
- `titleField` — Name of the field used as the document title in list views
- `slugField?` — Optional field name used for URL slugs (falls back to a field named `'slug'`; resolved via `getSlugField(collection)`)
- `blocksField?` — Optional field name used for the block array body (falls back to the first `'blocks'` field; resolved via `getBlocksField(collection)`)
- `imageField?` — Optional field name used for the featured image (falls back to the first `'image'` field; resolved via `getImageField(collection)`)
- `isSingleton?` — Optional boolean indicating this collection represents a single global document (e.g. site settings). Enforces a single document in the store, hides `+ New` in `/content`, and can be read directly via `readSingleton(collectionName)`.
- `hooks?` — Optional lifecycle callbacks (`beforeChange`, `afterChange`, `afterRead`, `beforeDelete`) triggered on document operations
- `fields` — Ordered array of `Field` descriptors

Use `defineCollection()` and `defineBlock()` to preserve literal TypeScript types without `as const satisfies` boilerplate:

```typescript
import {
  defineBlock,
  defineCms,
  defineCollection,
} from '@tanstack/cms-core'

const collections = {
  settings: defineCollection({
    name: 'settings',
    label: 'Site Settings',
    titleField: 'siteTitle',
    isSingleton: true,
    fields: [
      { name: 'siteTitle', label: 'Site Title', type: 'text', required: true },
      { name: 'footerNote', label: 'Footer Note', type: 'text' },
    ],
  }),
  page: defineCollection({
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    slugField: 'slug',
    blocksField: 'blocks',
    imageField: 'hero',
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'slug', label: 'Slug', type: 'text', description: 'URL path' },
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean', defaultValue: false },
    ],
  }),
  post: defineCollection({
    name: 'post',
    label: 'Blog posts',
    titleField: 'title',
    hooks: {
      beforeChange: ({ doc, id }) => {
        // Normalize or enrich fields before saving
        return { ...doc, slug: doc.slug || id }
      },
      afterChange: ({ doc, id, operation, actor }) => {
        // Trigger webhooks, cache invalidation, or indexing
      },
      afterRead: ({ doc }) => doc,
      beforeDelete: ({ id, actor }) => {
        // Validate or log before document deletion
      },
    },
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'author', label: 'Author', type: 'text', defaultValue: 'Staff' },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea', required: false },
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'body', label: 'Body', type: 'markdown' },
      { name: 'metadata', label: 'SEO Metadata', type: 'json' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  }),
}

export const cms = defineCms({
  collections,
  blockTypes: [
    defineBlock({
      type: 'richText',
      label: 'Rich text',
      fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'markdown' }],
    }),
  ],
})
```

## Field Types

`@tanstack/cms-core` supports 13 built-in `FieldType` values:

| `FieldType` | Default Value (`emptyDoc`) | Derived Zod Schema (`schemaFor`) | Admin / On-Page Editor Control |
|---|---|---|---|
| `'text'` | `''` | `z.string().describe(...)` | Single-line `<input type="text">` |
| `'textarea'` | `''` | `z.string().describe(...)` | `MarkdownEditor` (Write / Split / Preview + toolbar + AI) |
| `'markdown'` | `''` | `z.string().describe(...)` | `MarkdownEditor` (full GFM editor with live preview + AI) |
| `'number'` | `0` | `z.number().describe(...)` | Numeric `<input type="number">` |
| `'boolean'` | `false` | `z.boolean().describe(...)` | Checkbox `<input type="checkbox">` |
| `'image'` | `''` | `z.string().optional().default('').describe('<label> (image URL)')` | `ImageField` (file upload + Gemini AI generate/edit) |
| `'select'` | First option or `''` | `z.enum([...options]).optional().default(...)` | Native `<select>` dropdown (`field.options`) |
| `'multiselect'` | `[]` | `z.array(z.enum([...options])).optional().default([])` | Multi-select tag pills (`field.options`) |
| `'relation'` | `''` (or `[]` if `many: true`) | `z.string()` or `z.array(z.string())` | Document relation picker targeting `field.collection` |
| `'date'` | `''` | `z.string().optional().default('')` | `<input type="date">` (`YYYY-MM-DD`) |
| `'datetime'` | `''` | `z.string().optional().default('')` | `<input type="datetime-local">` (ISO datetime) |
| `'json'` | `{}` | `z.union([record, array, string, number, boolean, null]).optional().default({})` | Structured JSON textarea with live syntax validation |
| `'blocks'` | `[]` | `blocksSchema().describe(...)` | `BlockEditor` (ordered list of typed blocks) |

> [!NOTE]
> For `textarea` fields named `'excerpt'` or `'description'`, the admin editor opens `MarkdownEditor` in compact `'write'` mode (`rows={4}`). All `'markdown'` fields and other `'textarea'` fields open in `'split'` mode (`rows={10}`) with a live GFM preview.

### Field Properties (`Field`)

Every `Field` descriptor supports the following properties:

- `name: string` — Key stored on the document or block JSON object.
- `label: string` — Human-readable label shown in forms and AI descriptions.
- `type: FieldType` — One of the 13 field types above.
- `required?: boolean` — Controls validation strictness:
  - When `required: false` (or when `defaultValue` is provided) on scalar fields (`text`, `textarea`, `markdown`, `number`, `boolean`), `schemaFor` marks the field `.optional().default(...)`.
  - When `required: true` on `image`, `date`, `datetime`, `relation`, or `select`, `schemaFor` requires a non-empty value (`z.string().min(1)` or strict `z.enum(opts)`).
- `defaultValue?: JsonValue` — Explicit default value used by `emptyDoc()`, `emptyBlock()`, and Zod `.default(...)` when a field is omitted.
- `description?: string` — Additional guidance appended to the Zod `.describe()` string (`"<label> — <description>"`) and injected into the Content Agent's system prompt.
- `options?: ReadonlyArray<FieldOption>` — Allowed options for `'select'` and `'multiselect'` fields. Accepts plain strings (`'draft'`) or `{ value: string, label: string }` pairs (normalized via `normalizeFieldOptions(field.options)`).
- `collection?: string` — Target collection key for `'relation'` fields.
- `many?: boolean` — When `true` on a `'relation'` field, stores an array of related document IDs (`Array<string>`).

### System Metadata Fields (`SystemMetadata`)

Every collection schema returned by `schemaFor(collection)` automatically includes optional system metadata fields (`SystemMetadata`):

- `published?: boolean` — Whether the document is publicly visible (`true`) or a draft (`false`)
- `slug?: string` — URL slug for the document (resolved by `readDocumentBySlug` and `/p/$id` / `/post/$id`)
- `publishAt?: string` — ISO 8601 datetime when a draft document should automatically publish (`scheduleDocument` / `runScheduledPublishing`)
- `locale?: string` — BCP-47 locale tag (e.g., `'en'`, `'es'`, `'fr'`, `'de'`, `'ja'`)
- `translationOf?: string` — ID of the canonical document that this localized document translates
- `translations?: Record<string, string>` — Map of locale code to translated document ID
- `_revision?: number` — Monotonic revision counter incremented on every commit
- `_updatedAt?: string` — ISO timestamp of the most recent commit

## End-to-End TypeScript Inference (`InferDoc`, `InferBlock`, `Register`)

Because `defineCms<const TConfig extends CmsConfig>(config: TConfig): TConfig` uses a `const` generic parameter, TypeScript preserves the exact literal names, field types, `select` option values, and `relation` cardinality (`many: true`) of your schema without requiring code generation.

You can extract strongly typed document and block interfaces directly from your config using `InferDoc<TCollection>` and `InferBlock<TBlock>`, and register your CMS instance globally via module augmentation on `Register`:

```typescript
import { defineCms } from '@tanstack/cms-core'
import type { InferBlock, InferDoc } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: {
    post: {
      name: 'post',
      label: 'Blog posts',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        {
          name: 'category',
          label: 'Category',
          type: 'select',
          options: [
            { value: 'engineering', label: 'Engineering' },
            { value: 'design', label: 'Design' },
          ],
        },
        { name: 'tags', label: 'Tags', type: 'multiselect' },
        { name: 'relatedPosts', label: 'Related', type: 'relation', collection: 'post', many: true },
        { name: 'body', label: 'Body', type: 'markdown' },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    },
  },
  blockTypes: [
    {
      type: 'callout',
      label: 'Callout',
      fields: [
        { name: 'tone', label: 'Tone', type: 'select', options: ['info', 'warning', 'tip'] },
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'markdown', label: 'Body', type: 'markdown' },
      ],
    },
  ],
})

// 1. Infer a strongly typed document:
export type PostDoc = InferDoc<(typeof cms.collections)['post']>
// PostDoc is:
// {
//   title: string
//   category: 'engineering' | 'design'
//   tags: Array<string>
//   relatedPosts: Array<string>
//   body: string
//   published: boolean
// } & SystemMetadata

// 2. Infer a strongly typed block:
export type CalloutBlock = InferBlock<(typeof cms.blockTypes)[0]>
// CalloutBlock is:
// {
//   _type: 'callout'
//   tone: 'info' | 'warning' | 'tip'
//   title: string
//   markdown: string
// }

// 3. Register your CMS config for global type augmentation:
declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
```

## Built-In Collection Conventions

While you can define any collection name and fields for `/content`, `/edit/$collection/$id`, `/agent`, `/review`, and MCP/WebMCP, the public reader routes recognize two conventions:

1. **`page` collection** — Rendered at `/p/$id` (and at `/` when `theme.variant === 'docs'` and a page has `slug: '/'`). Supports `title`, `slug`, `blocks` (rendered via `BlockView` and `InteractivePageContent`), `published`, and optional docs-navigation fields `sidebarLabel` (`text`) and `sidebarOrder` (`number`).
2. **`post` collection** — Rendered at `/post/$id` and featured in card grids on `/` when `theme.variant === 'blog'`. Supports `title`, `author`, `excerpt`, `hero` (`image`), `body` (`markdown` or `textarea`), and `published` via `InteractivePostContent`.

Additionally, in `/content` (the admin collection list), if any collection includes an `image` field (`getImageField(collection)`) and a document has a non-empty image URL, `MediaImg` renders a thumbnail preview in the row.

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
// { title: '', author: 'Staff', excerpt: '', hero: '', body: '', metadata: {}, published: false }

// Validate a full document (including blocks and SystemMetadata)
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

When the server opens `<dataDir>/cms.db` (defaulting to `.data/cms.db`) for the first time, it checks for any legacy `.data/cms.json` file to auto-import, or otherwise initializes the SQLite `documents` and `revisions` tables from `seed.documents` inside a single ACID transaction.

## Next Steps

- [Blocks & Rendering](./blocks-and-rendering) - Configure the block palette and public block renderer
- [Building Pages & Custom Routes](./building-pages) - Query collections, populate relations, read singletons, and render custom routes
- [Theming & Layout Variants](./theming-and-variants) - Customize colors, fonts, and `default` / `blog` / `docs` layouts
- [Storage & Persistence](../architecture/storage) - Understand how `.data/cms.db` persists documents, revisions, and pending writes
