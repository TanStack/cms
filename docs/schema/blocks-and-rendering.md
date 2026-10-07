---
title: Blocks & Rendering
id: blocks-and-rendering
order: 2
description: "Model structured page layouts with BlockType, validate blocks with blocksSchema() and aiBlocksSchema(), and render them with BlockView and MarkdownEditor."
keywords:
  - tanstack cms
  - blocks
  - BlockType
  - BlockView
  - blocksSchema
  - aiBlocksSchema
  - normalizeBlocks
  - MarkdownEditor
---

A `blocks` field stores an ordered array of typed block objects (`Array<Block>`). Every block is a plain JSON object with a `_type` discriminant and the fields declared for that `BlockType`:

```typescript
export type Block = { _type: string } & { [key: string]: JsonValue }
```

Because a `BlockType` uses the exact same `Field` descriptors as a `Collection`, the same form engine, Zod generator, TypeScript inference (`InferBlock`), and AI rewriter work on both documents and blocks.

## Defining the Block Palette

Pass `blockTypes` to `defineCms()` in `src/cms.config.ts` using `defineBlock()` for literal type inference:

```typescript
import { defineBlock } from '@tanstack/cms-core'

export const blockTypes = [
  defineBlock({
    type: 'hero',
    label: 'Hero',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'subheading', label: 'Subheading', type: 'text' },
      { name: 'image', label: 'Background image', type: 'image' },
    ],
  }),
  defineBlock({
    type: 'richText',
    label: 'Rich text',
    fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'markdown' }],
  }),
  defineBlock({
    type: 'image',
    label: 'Image',
    fields: [
      { name: 'image', label: 'Image', type: 'image' },
      { name: 'caption', label: 'Caption', type: 'text' },
    ],
  }),
  defineBlock({
    type: 'cta',
    label: 'Call to action',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'label', label: 'Button label', type: 'text' },
      { name: 'href', label: 'Button link', type: 'text' },
    ],
  }),
]
```

Read the registered block palette anywhere in client or server code:

```typescript
import { blockTypeMap, blockTypes, emptyBlock } from '@tanstack/cms-core'

const palette = blockTypes()        // Array<BlockType>
const map = blockTypeMap()          // Record<string, BlockType>
const hero = emptyBlock('hero')     // { _type: 'hero', heading: '', subheading: '', image: '' }
```

## Public Rendering (`BlocksView` & `BlockView`)

`BlocksView` and `BlockView` (`packages/core/src/components/blocks-view.tsx`) render `Block` arrays and individual blocks on public routes (`/p/$id`, the `docs` home page, and custom routes) as well as inside the interactive on-page editor:

```tsx
import { BlockView, BlocksView } from '@tanstack/cms-core'
import type { Block } from '@tanstack/cms-core'

export function PageBody({ blocks }: { blocks: Array<Block> }) {
  // Render an entire array of blocks with <BlocksView />:
  return <BlocksView blocks={blocks} className="space-y-6" />
}
```

### Built-In Block Renderers

`BlockView` ships **8 built-in block components**, styled with `--cms-*` CSS variables:

| `_type` | Fields | Rendered Output |
|---|---|---|
| `'hero'` | `heading`, `subheading`, `image` | Full-width banner (`background: var(--cms-heading)`, `color: var(--cms-bg)`) with optional `MediaImg` background cover |
| `'richText'` | `markdown` | `.prose-cms` container rendered via `react-markdown` + `remark-gfm` |
| `'image'` | `image`, `caption` | `<figure>` with `MediaImg` (`borderRadius: var(--cms-radius)`) and `<figcaption>` |
| `'cta'` | `heading`, `label`, `href` | Callout section (`background: var(--cms-accent-soft)`) with heading and accent button |
| `'callout'` | `tone`, `title`, `markdown` (or `body`) | Left-bordered `<aside>` (`borderColor: var(--cms-accent)`) with uppercase title/tone badge and rendered GFM body |
| `'code'` | `code`, `language`, `filename` | Dark syntax container (`bg-neutral-950`) with optional filename/language header bar |
| `'columns'` | `left`, `right` | Two-column responsive grid (`sm:grid-cols-2`) rendering `left` and `right` as GFM prose cards |
| `'embed'` | `url`, `title`, `caption` | `<figure>` card displaying embedded link title, external URL, and optional `<figcaption>` |

When `onSelectField?: (fieldName: string) => void` is passed to `BlockView` (used by `InteractivePageContent` when `Ctrl` or `⌥ Option` is held), clicking a specific element inside the block selects that block and focuses the clicked field immediately.

### Custom Block Components (`BlockType.component`) & Schema-Driven Fallback (`GenericBlockView`)

You can define any custom block type in `defineCms({ blockTypes })`. `BlockView` resolves custom blocks in two ways:

1. **Custom React Component (`component` on `BlockType`)** — Attach a custom renderer function directly to a `BlockType` definition. When present, `BlockView` delegates rendering to your component (even if the block's `type` matches one of the built-in names):

```tsx
import type { BlockType } from '@tanstack/cms-core'

export const testimonialBlock: BlockType = {
  type: 'testimonial',
  label: 'Testimonial',
  fields: [
    { name: 'quote', label: 'Quote', type: 'textarea' },
    { name: 'author', label: 'Author', type: 'text' },
    { name: 'role', label: 'Role', type: 'text' },
  ],
  component: ({ block, onSelectField }) => (
    <blockquote className="rounded-xl border border-[var(--cms-border)] bg-[var(--cms-surface)] p-6">
      <p
        onClick={
          onSelectField
            ? (e) => {
                e.stopPropagation()
                onSelectField('quote')
              }
            : undefined
        }
        className="text-lg italic"
      >
        “{String(block.quote ?? '')}”
      </p>
      <footer
        onClick={
          onSelectField
            ? (e) => {
                e.stopPropagation()
                onSelectField('author')
              }
            : undefined
        }
        className="mt-3 text-sm font-medium text-[var(--cms-muted)]"
      >
        — {String(block.author ?? '')}, {String(block.role ?? '')}
      </footer>
    </blockquote>
  ),
}
```

2. **Automatic Schema-Driven Fallback (`GenericBlockView`)** — If a custom block type does not specify a `component` and is not one of the 8 built-in types, `BlockView` automatically renders it with `GenericBlockView`. `GenericBlockView` inspects `blockType.fields` in order and renders:
   - `'image'` fields with `<MediaImg />` (or an interactive upload placeholder when `onSelectField` is active)
   - `'markdown'` and `'textarea'` fields with `ReactMarkdown` + `remark-gfm` inside `.prose-cms`
   - `'boolean'` fields as `<label>: Yes | No`
   - Heading-like fields (`heading`, `title`, `quote`) with `text-xl font-semibold` and `var(--cms-heading)`
   - All other scalar and array fields with click-to-edit field selection wired to `onSelectField(field.name)`

## `blocksSchema()` vs `aiBlocksSchema()`

`@tanstack/cms-core` provides two Zod schemas for validating `blocks` arrays:

### 1. `blocksSchema()` (Store & Form Validation)

Builds a strict `z.array(z.discriminatedUnion('_type', [...]))` where each block variant requires its exact fields. `schemaFor(collection)` uses `blocksSchema()` when `stageWrite()` or `commitDocument()` validates a document before writing to the SQLite store.

### 2. `aiBlocksSchema()` + `normalizeBlocks()` (LLM Structured Output)

Anthropic's structured output API rejects top-level JSON Schemas that rely on `oneOf` discriminated unions.

To let `chat({ outputSchema })` generate and rewrite block arrays reliably across providers, `aiBlocksSchema()` builds a union-free flat object schema (`z.array(z.object(shape))`) with `_type: z.enum(types)` and every block field across the palette marked `.optional()`.

#### Handling Field Name Collisions Across Block Types

Multiple block types in a palette often share field names (for example, two blocks both defining a `variant` or `tone` select field with different options, or one block defining `content` as `'text'` and another defining `content` as `'json'`). `aiBlocksSchema()` resolves collisions automatically:

- **Same field type (`select` / `multiselect`)**: Deduplicates and merges all `options` across every block type that declares that field name so the enum accepts valid options for any block variant.
- **Different field types**: Groups the colliding fields by `FieldType` (distinguishing single vs `many: true` relations) and emits a property-level `z.union([...typeSchemas]).optional()`.

After the model returns, `normalizeBlocks(raw)` reshapes the flat output into strict typed `Block` objects — stripping extraneous keys, coercing field values (`number`, `boolean`, `select`, `multiselect`, strings), and filling in missing defaults for each block's actual `_type`:

```typescript
import { chat } from '@tanstack/ai'
import { anthropicText } from '@tanstack/ai-anthropic'
import { aiBlocksSchema, normalizeBlocks } from '@tanstack/cms-core'
import { z } from 'zod'

const result = await chat({
  adapter: anthropicText('claude-sonnet-4-6'),
  outputSchema: z.object({ blocks: aiBlocksSchema() }),
  messages: [
    {
      role: 'user',
      content: 'Create a hero block and a richText introduction block.',
    },
  ],
})

// Reshape flat AI output into strict typed Block objects
const blocks = normalizeBlocks(result.blocks)
```

## Full-Featured `MarkdownEditor`

Both the admin editor (`/edit/$collection/$id`) and the on-page editor (`InteractivePageContent`, `InteractivePostContent`) use `MarkdownEditor` for `'markdown'` and `'textarea'` fields.

```tsx
import { useState } from 'react'
import { MarkdownEditor } from '@tanstack/cms-core'

export function BodyEditor() {
  const [markdown, setMarkdown] = useState('# Hello\n\nWrite **GFM** here.')

  return (
    <MarkdownEditor
      value={markdown}
      onChange={setMarkdown}
      label="Article Body"
      fieldName="body"
      contextTitle="Hello"
      defaultMode="split"
      rows={12}
    />
  )
}
```

### Capabilities

- **Formatting Toolbar** — `H1`, `H2`, `H3`, Bold (`Cmd/Ctrl+B`), Italic (`Cmd/Ctrl+I`), Strikethrough, Bullet list, Numbered list, Task list (`- [ ] `), Blockquote, Inline code, Code block, Link (`Cmd/Ctrl+K`), Image, GFM Table, and Horizontal divider
- **Three View Modes** — `write` (editor only), `split` (side-by-side editor and live `.prose-cms` preview), and `preview` (rendered GFM only)
- **Smart List Continuation** — Pressing `Enter` on a bullet, numbered, or task-list line automatically continues the list or exits on an empty item
- **Built-in AI Assistant (`✨ Ask AI`)** — Includes one-click quick prompts (*"Improve clarity and flow"*, *"Make it more concise"*, *"Expand with concrete examples"*, *"Format key points as a bullet list"*, *"Add a comparison table"*) and custom instructions backed by `editFieldWithAi`, with an inline diff preview before applying

## Next Steps

- [Building Pages & Custom Routes](./building-pages) - Render blocks and documents in custom TanStack Router routes
- [Theming & Layout Variants](./theming-and-variants) - Customize `--cms-*` tokens and `default`, `blog`, and `docs` layouts
- [On-Page Visual & AI Editor](../agents/on-page-editor) - See how `BlockView` and `MarkdownEditor` power live in-place editing
