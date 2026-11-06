---
title: Blocks & Rendering
id: blocks-and-rendering
order: 2
description: "Model structured page layouts with block types, render them with BlocksView and BlockView from @tanstack/cms-ui-react, bind custom block renderers with defineRenderers and createRoutes, and generate blocks with AI using aiBlocksSchema() and normalizeBlocks()."
keywords:
  - tanstack cms
  - blocks
  - BlockType
  - BlockView
  - BlocksView
  - defineRenderers
  - blocksSchema
  - aiBlocksSchema
  - normalizeBlocks
  - MarkdownEditor
---

A `blocks` field stores an ordered array of typed blocks. Each block is a plain JSON object with a `_type` discriminant plus the fields its block type declares:

```ts
type Block = { _type: string } & { [key: string]: JsonValue }
```

A block type uses the same `Field` descriptors as a collection, so the same form engine, validation, type inference (`InferBlock`), and AI tooling work for both.

## Defining the block palette

Pass `blockTypes` to `defineCms()`. `defineBlock()` keeps literal types for `InferBlock`:

```ts validate=type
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
    fields: [{ name: 'markdown', label: 'Text', type: 'markdown' }],
  }),
  defineBlock({
    type: 'cta',
    label: 'Call to action',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'label', label: 'Button label', type: 'text' },
      { name: 'href', label: 'Button link', type: 'url' },
    ],
  }),
]
```

Read the palette anywhere, client or server:

```ts validate=type
import { blockTypeMap, blockTypes, emptyBlock } from '@tanstack/cms-core'

const palette = blockTypes() // Array<BlockType>
const byType = blockTypeMap() // Record<string, BlockType>
const hero = emptyBlock('hero') // { _type: 'hero', heading: '', subheading: '', image: '' }
```

A collection's page body is its first `blocks` field, or the one named by `blocksField`.

## Rendering blocks

`BlocksView` and `BlockView` come from `@tanstack/cms-ui-react/site`. The built-in public routes use them, and so can your own routes.

```tsx validate=type
import { BlockView, BlocksView } from '@tanstack/cms-ui-react/site'
import type { Block } from '@tanstack/cms-core'

export function PageBody({ blocks }: { blocks: Array<Block> }) {
  return <BlocksView blocks={blocks} className="space-y-6" />
}

export function FirstBlock({ blocks }: { blocks: Array<Block> }) {
  const first = blocks[0]
  return first ? <BlockView block={first} /> : null
}
```

| Component | Props |
| --- | --- |
| `BlocksView` | `blocks: ReadonlyArray<Block>`, `className?` (default `'space-y-8'`), `onSelectBlockField?: (blockIndex, fieldName) => void`, `renderers?: CmsRenderers`. Renders nothing for an empty array. |
| `BlockView` | `block: Block`, `onSelectField?: (fieldName) => void`, `renderers?: CmsRenderers`. |

`onSelectField` / `onSelectBlockField` make fields clickable; the on-page editor uses them to select the field an editor clicked.

### Resolution order

For each block, `BlockView` renders:

1. `renderers.blocks[_type]` from its `renderers` prop, when there is one;
2. otherwise the same from the renderers module named in `createRoutes(definition, { renderers })` (see [Custom block renderers](#custom-block-renderers));
3. otherwise one of the built-in renderers below, matched by `_type`;
4. otherwise a schema-driven fallback that renders the block type's fields in order: `image` fields as `MediaImg`, `markdown`/`textarea` as GFM prose, `boolean` as Yes/No, heading-like fields (`heading`, `title`, `quote`) as headings, and everything else as text.

### Built-in renderers

All built-ins are styled with the `--cms-*` theme tokens (see [Theming](./theming-and-variants)).

| `_type` | Fields read | Output |
| --- | --- | --- |
| `hero` | `heading`, `subheading`, `image` | Full-width banner with an optional background image. |
| `richText` | `markdown` | GFM prose. |
| `image` | `image`, `caption` | Figure with caption. |
| `cta` | `heading`, `label`, `href` | Call-to-action panel with an accent button. |
| `callout` | `tone`, `title`, `markdown` | Bordered aside with a tone badge. |
| `code` | `code`, `language`, `filename` | Code panel with a filename/language header. |
| `columns` | `left`, `right` | Two responsive Markdown columns. |
| `embed` | `url`, `title`, `caption` | Link card for external content. |

The built-in renderers only apply when your palette defines a block type with that name; the field names above are what they read.

### Custom block renderers

A block type is data only: `type`, `label`, and `fields`. Its React renderer lives in a renderers module, so `cms.definition.ts` and `cms.config.ts` never import React. Export `renderers` from it with `defineRenderers()`. Each renderer receives `{ block, onSelectField? }`, and can replace a built-in renderer too:

```tsx validate=type
// src/cms.renderers.tsx
import { defineRenderers } from '@tanstack/cms-ui-react/site'
import type { BlockRendererProps } from '@tanstack/cms-ui-react/site'

function Testimonial({ block, onSelectField }: BlockRendererProps) {
  return (
    <blockquote className="rounded-[var(--cms-radius)] border border-[var(--cms-border)] p-6">
      <p
        className="text-lg italic"
        onClick={onSelectField ? () => onSelectField('quote') : undefined}
      >
        {String(block.quote ?? '')}
      </p>
      <footer
        className="mt-3 text-sm text-[var(--cms-muted)]"
        onClick={onSelectField ? () => onSelectField('author') : undefined}
      >
        {String(block.author ?? '')}
      </footer>
    </blockquote>
  )
}

export const renderers = defineRenderers({
  blocks: { testimonial: Testimonial },
})
```

The block type itself stays in the palette:

```ts validate=type
import { defineBlock } from '@tanstack/cms-core'

export const testimonial = defineBlock({
  type: 'testimonial',
  label: 'Testimonial',
  fields: [
    { name: 'quote', label: 'Quote', type: 'textarea' },
    { name: 'author', label: 'Author', type: 'text' },
  ],
})
```

Name the module's path, relative to your routes directory, in `createRoutes`, and the CMS's own routes (the public pages, the preview, and the on-page editor) render blocks with it. `vite.config.ts` only passes the path, never imports it; the `tanstackCms()` Vite plugin hands it to the routes:

```ts validate=type
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { definition } from './src/cms.definition'

// vite.config.ts: src/routes/../cms.renderers.tsx
export const virtualRouteConfig = createRoutes(definition, {
  renderers: '../cms.renderers.tsx',
})
```

In your own routes, pass the same object to `BlocksView`, `BlockView`, or `InteractiveDocument` as the `renderers` prop:

```tsx validate=type
import { BlocksView } from '@tanstack/cms-ui-react/site'
import type { Block } from '@tanstack/cms-core'
import { renderers } from '../cms.renderers'

export function PageBody({ blocks }: { blocks: Array<Block> }) {
  return <BlocksView blocks={blocks} renderers={renderers} />
}
```

`defineBlock`, `defineCms`, and plugins throw when a block type still has a `component`; the error names the renderers module to move it to. The renderers module runs in the browser and on the server, so keep it free of server-only imports.

## Validating blocks: `blocksSchema()` and `aiBlocksSchema()`

`blocksSchema()` is the strict schema the store uses: `z.array(z.discriminatedUnion('_type', …))`, one variant per block type with its exact fields. `schemaFor(collection)` uses it for `blocks` fields.

A discriminated union compiles to JSON Schema `oneOf`, which some providers' structured output rejects. For AI generation use `aiBlocksSchema()` instead: a flat array of objects with `_type` as an enum and every field from every block type optional. When two block types share a field name, `select`/`multiselect` options are merged; different field types become a union. Then reshape the model's output with `normalizeBlocks()`, which drops unknown types and extra keys, coerces values, and fills defaults:

```ts
import { chat } from '@tanstack/ai'
import { anthropicText } from '@tanstack/ai-anthropic'
import { aiBlocksSchema, normalizeBlocks } from '@tanstack/cms-core'
import { z } from 'zod'

const result = await chat({
  adapter: anthropicText('claude-sonnet-4-6'),
  outputSchema: z.object({ blocks: aiBlocksSchema() }),
  messages: [{ role: 'user', content: 'A hero and two paragraphs about our launch.' }],
})

const blocks = normalizeBlocks(result.blocks)
```

The built-in on-page agent (`editPageBlocks`) does exactly this with the app's configured `ai.textAdapter`.

## `MarkdownEditor`

The admin editor and the on-page editor use `MarkdownEditor` (from `@tanstack/cms-ui-react`) for `markdown` and `textarea` fields. You can use it in your own UI:

```tsx validate=type
import { useState } from 'react'
import { MarkdownEditor } from '@tanstack/cms-ui-react'

export function BodyEditor() {
  const [markdown, setMarkdown] = useState('# Hello\n\nWrite **GFM** here.')
  return (
    <MarkdownEditor
      value={markdown}
      onChange={setMarkdown}
      label="Body"
      fieldName="body"
      defaultMode="split"
      rows={12}
    />
  )
}
```

It has a formatting toolbar (headings, bold, italic, lists, task lists, quotes, code, links, images, tables), `write` / `split` / `preview` modes, list continuation on Enter, and an "Ask AI" bar backed by `editFieldWithAi` when the session has `agent.use` and a text adapter is configured. See the [`@tanstack/cms-ui-react` reference](../api/cms-ui-react#markdowneditor) for every prop.

## Next steps

- [Building Pages & Custom Routes](./building-pages) — render blocks in your own routes.
- [Theming & Layout Variants](./theming-and-variants) — the `--cms-*` tokens the renderers use.
- [On-Page Visual & AI Editor](../agents/on-page-editor) — click-to-edit on public pages.
