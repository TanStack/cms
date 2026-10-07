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

Because a `BlockType` uses the exact same `Field` descriptors as a `Collection`, the same form engine, Zod generator, and AI rewriter work on both documents and blocks.

## Defining the Block Palette

Pass `blockTypes` to `defineCms()` in `src/cms.config.ts`:

```typescript
import type { BlockType } from '@tanstack/cms-core'

export const blockTypes: Array<BlockType> = [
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
  {
    type: 'image',
    label: 'Image',
    fields: [
      { name: 'image', label: 'Image', type: 'image' },
      { name: 'caption', label: 'Caption', type: 'text' },
    ],
  },
  {
    type: 'cta',
    label: 'Call to action',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'label', label: 'Button label', type: 'text' },
      { name: 'href', label: 'Button link', type: 'text' },
    ],
  },
]
```

Read the registered block palette anywhere in client or server code:

```typescript
import { blockTypeMap, blockTypes, emptyBlock } from '@tanstack/cms-core'

const palette = blockTypes()        // Array<BlockType>
const map = blockTypeMap()          // Record<string, BlockType>
const hero = emptyBlock('hero')     // { _type: 'hero', heading: '', subheading: '', image: '' }
```

## Public Rendering (`BlockView`)

`BlockView` (`packages/core/src/components/blocks-view.tsx`) renders a `Block` on public routes (`/p/$id` and the `docs` home page) and inside the interactive on-page editor:

```tsx
import { BlockView } from '@tanstack/cms-core'
import type { Block } from '@tanstack/cms-core'

export function PageBody({ blocks }: { blocks: Array<Block> }) {
  return (
    <div className="space-y-6">
      {blocks.map((block, i) => (
        <BlockView key={i} block={block} />
      ))}
    </div>
  )
}
```

### Built-In Block Renderers

`BlockView` ships four built-in block components, styled entirely with `--cms-*` CSS variables:

| `_type` | Fields | Rendered Output |
|---|---|---|
| `'hero'` | `heading`, `subheading`, `image` | Full-width banner (`background: var(--cms-heading)`, `color: var(--cms-bg)`) with optional `MediaImg` background cover |
| `'richText'` | `markdown` | `.prose-cms` container rendered via `react-markdown` + `remark-gfm` |
| `'image'` | `image`, `caption` | `<figure>` with `MediaImg` (`borderRadius: var(--cms-radius)`) and `<figcaption>` |
| `'cta'` | `heading`, `label`, `href` | Callout section (`background: var(--cms-accent-soft)`) with heading and accent button |

When `onSelectField?: (fieldName: string) => void` is passed to `BlockView` (used by `InteractivePageContent` when `Ctrl` or `⌥ Option` is held), clicking a specific element inside the block selects that block and focuses the clicked field immediately.

## `blocksSchema()` vs `aiBlocksSchema()`

`@tanstack/cms-core` provides two Zod schemas for validating `blocks` arrays:

### 1. `blocksSchema()` (Store & Form Validation)

Builds a strict `z.array(z.discriminatedUnion('_type', [...]))` where each block variant requires its exact fields. `schemaFor(collection)` uses `blocksSchema()` when `stageWrite()` or `commitDocument()` validates a document before writing to the store.

### 2. `aiBlocksSchema()` + `normalizeBlocks()` (LLM Structured Output)

Anthropic's structured output API rejects JSON Schemas that contain `oneOf` or `anyOf` (which `z.discriminatedUnion` emits).

To let `chat({ outputSchema })` generate and rewrite block arrays reliably across providers, `aiBlocksSchema()` builds a union-free flat object schema with `_type: z.enum(types)` and every block field across the palette marked `.optional()`. After the model returns, `normalizeBlocks(raw)` strips extraneous keys and fills in missing defaults for each block's actual `_type`:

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

Both the admin editor (`/edit/$collection/$id`) and the on-page editor (`InteractivePageContent`, `InteractivePostContent`) use `MarkdownEditor` for Markdown and `textarea` fields.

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

- [Theming & Layout Variants](./theming-and-variants) - Customize `--cms-*` tokens and `default`, `blog`, and `docs` layouts
- [On-Page Visual & AI Editor](../agents/on-page-editor) - See how `BlockView` and `MarkdownEditor` power live in-place editing
