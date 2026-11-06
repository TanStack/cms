---
title: On-Page Visual & AI Editor
id: on-page-editor
order: 1
description: "Experimental: edit titles, blocks, Markdown bodies, and images directly on the rendered page with unstable_InteractivePageContent and unstable_InteractivePostContent, and scope AI rewrites to the selected element."
keywords:
  - tanstack cms
  - on-page editor
  - visual editing
  - unstable_InteractivePageContent
  - unstable_InteractivePostContent
  - editPageBlocks
  - editBlockWithAi
  - editFieldWithAi
  - savePageBlocks
---

> [!NOTE]
> The on-page editor components are exported from `@tanstack/cms-ui-react/site` both as `InteractiveDocument`, `InteractivePageContent`, and `InteractivePostContent` and with `unstable_` prefixes for backwards compatibility.

The public page routes (`/p/$id`, `/post/$id`, and the `docs` variant home page) double as visual editing canvases. Readers see clean public HTML; users who can edit content get click-to-edit, block controls, and scoped AI rewrites in place.

Three components from `@tanstack/cms-ui-react/site` drive this:

- **`InteractiveDocument({ id, doc, collection })`** (also exported as `unstable_InteractiveDocument`) automatically dispatches to `InteractivePageContent` when the collection defines a `blocks` field (`collection.blocksField` or its first `blocks` field), or `InteractivePostContent` otherwise, and disables inline editing for read-only collections (such as `createMarkdownStorage`).
- **`InteractivePageContent({ id, doc, collection? })`** (also `unstable_InteractivePageContent`) renders and edits a page's title and blocks array (`collection.blocksField`, default `'blocks'`). `collection` defaults to `'page'`.
- **`InteractivePostContent({ id, doc, collection? })`** (also `unstable_InteractivePostContent`) renders and edits a flat document's declared field roles: `titleField`, `bylineField`, `summaryField`, `imageField` (default: the first `image` field), and `bodyField` (default: the first `markdown` or `richtext` field). Undeclared bylines and summaries aren't shown. `collection` defaults to `'post'`.

## Who Sees What

| Session | Experience |
| --- | --- |
| No `content.write` (visitors, viewers) | Plain public rendering, no editing chrome |
| `content.write` | Click-to-edit, inline editors, block controls |
| `content.write` + `agent.use`, with a text adapter configured | Plus the AI bars |
| ...with an image adapter configured | Plus AI image generation and editing |

AI features need adapters from `defineCms({ ai })`; see [Configuring AI Models](./content-agent#configuring-ai-models). Without them, the AI controls are hidden.

## Selecting Elements

So that normal browsing, link clicks, and text selection keep working for editors, editing marks and click-to-select only activate while **Ctrl** or **Option** (Alt) is held:

- Editable regions get a dashed accent outline and a label such as "Hero · Click to edit".
- Clicking a region selects it. Clicking a specific part of a block (a hero's subheading, a call-to-action's label) also focuses that input in the inline editor.
- Modifier state resets when the window loses focus or the tab is hidden.

The selection types are exported as `SelectedPageObject` and `SelectedPostObject` (and `unstable_SelectedPageObject` / `unstable_SelectedPostObject`):

```ts
type SelectedPageObject =
  | { kind: 'title' }
  | { kind: 'block'; index: number; focusField?: string }
  | null

type SelectedPostObject = {
  kind: 'field'
  field: string
} | null
```

## Editing in Place

Once selected, an element's inline editor replaces it on the page:

- **Text fields** (titles, byline, block headings, captions, link labels) become inputs styled like the page. **Enter** saves, **Escape** cancels.
- **Markdown fields** (rich text blocks, summary, and the document body) open the full `MarkdownEditor` with write, split, and preview modes, a formatting toolbar, and **Save** / **Cancel**.
- **Image fields** open an inline control to upload an image or, with an image adapter, generate or edit one with AI.
- **Blocks** can be moved up or down, deleted, or inserted at any position from your block palette.

## Scoped AI Rewrites

A bar at the bottom of the page, and an **Ask AI** action in the selected element's toolbar, send an instruction to the operation that matches the current selection:

| Component | Selection | Operation | Output |
| --- | --- | --- | --- |
| Page | Nothing (whole page) | `editPageBlocks({ id, collection, instruction })` | A complete new blocks array |
| Page | A block | `editBlockWithAi({ block, instruction, pageTitle })` | The block's fields, typed from its block definition |
| Page | The title | `editFieldWithAi({ fieldName: 'title', ... })` | `{ value }` |
| Post | Nothing (whole post) | `proposeEdit({ collection: 'post', id, instruction, current })` | The post's fields |
| Post | A text field | `editFieldWithAi({ fieldName, ... })` | `{ value }` |
| Post | The hero image | `aiImage({ instruction, src })` | A new media item |

All of these return proposals and never save. They require `agent.use` (`editPageBlocks` and `proposeEdit` also check write access to the collection) and count against the `ai` rate limit.

### Reviewing a Proposal on the Page

- The proposed title, fields, or blocks render live in the page layout, with an "AI proposed" marker on each changed element.
- The bottom bar switches to proposal mode with **Approve & publish** and **Discard**.
- Approving saves through `saveDoc` (or `savePageBlocks`), so the [normal workflow](./review-queue) applies: an author's change is staged in the review queue, and a publisher's change is committed and goes live immediately, even on a published document (the admin editor, by contrast, keeps a draft until **Publish changes**). Every commit records a revision you can restore from the editor.

Agents working off the page (the content agent, MCP, WebMCP) never get this direct path: their writes are always staged in `/review`.

## Using the Components in Your Own Routes

If you replace the CMS `page` or `post` route (`createRoutes(definition, { public: { post: './my-post.tsx' } })`), render the interactive components to keep on-page editing:

```tsx validate=type
import {
  InteractiveDocument,
  InteractivePageContent,
  InteractivePostContent,
} from '@tanstack/cms-ui-react/site'
import type { Doc } from '@tanstack/cms-core'

export function AnyDocument({ id, doc, collection }: { id: string; doc: Doc; collection: string }) {
  return <InteractiveDocument id={id} doc={doc} collection={collection} />
}

export function LandingPage({ id, doc }: { id: string; doc: Doc }) {
  return <InteractivePageContent id={id} doc={doc} collection="landing" />
}

export function BlogPost({ id, doc }: { id: string; doc: Doc }) {
  return <InteractivePostContent id={id} doc={doc} />
}
```

Load the document in your route loader (for example with the `getPublicDocument` server function from `@tanstack/cms-api/start`), and render the components inside the CMS root route's `CmsAuthProvider`, which supplies the session they gate on.

## Next Steps

- [Conversational Content Agent](./content-agent) - Configure AI models and use the content agent
- [Media & AI Images](./ai-images) - Image uploads and AI image editing
- [Review Queue & Drafts](./review-queue) - How saves are committed, drafted, or staged
