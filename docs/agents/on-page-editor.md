---
title: On-Page Visual & AI Editor
id: on-page-editor
order: 1
description: "Edit blocks, titles, Markdown bodies, and images directly on the rendered page with InteractivePageContent and InteractivePostContent, or scope AI rewrites to a single selected object."
keywords:
  - tanstack cms
  - on-page editor
  - visual editing
  - InteractivePageContent
  - InteractivePostContent
  - editPageBlocks
  - editBlockWithAi
  - editFieldWithAi
  - savePageBlocks
---

Public reader routes in `@tanstack/cms-core` (`/p/$id`, `/post/$id`, and the `docs`-variant `/` home page) double as live visual and AI editing canvases when the current session has `isAdmin: true`.

Two components in `packages/core/src/components/on-page-editor.tsx` drive this experience:

- **`InteractivePageContent({ id, doc })`** — Renders and edits a `page` document's `title` and `blocks` array.
- **`InteractivePostContent({ id, doc })`** — Renders and edits a `post` document's `title`, `author`, `excerpt`, `hero` image, and `body` Markdown.

When `isAdmin` is `false`, both components render clean, zero-chrome public HTML.

## Modifier-Gated Selection (`Ctrl` / `⌥ Option`)

To keep normal site browsing, link clicking, and text selection uninterrupted for signed-in administrators, editing marks and click-to-select only activate while holding `Ctrl` or `⌥ Option` (`Alt`):

1. `useEditModifierHeld(isAdmin)` listens for `keydown`, `keyup`, and `mousemove` modifier state and resets automatically on window `blur` or `visibilitychange`.
2. While `Ctrl` or `⌥ Option` is held (`showEditMarks === true`):
   - Editable regions highlight with a dashed `--cms-accent` ring and a floating badge (`✎ Hero · Click to edit`, `✎ Post Body · Click to edit`).
   - Clicking a region selects it (`SelectedPageObject` or `SelectedPostObject`).
   - Clicking a specific sub-element inside a `BlockView` (such as a `hero`'s `subheading` or a `cta`'s `label`) passes `focusField` so the inline editor immediately focuses that input.

```typescript
export type SelectedPageObject =
  | { kind: 'title' }
  | { kind: 'block'; index: number; focusField?: string }
  | null

export type SelectedPostObject =
  | { kind: 'field'; field: 'title' | 'author' | 'excerpt' | 'hero' | 'body' }
  | null
```

## Direct In-Place Editing

Once an object is selected on the page, its inline editor replaces the static display:

- **Scalar text fields** (`title`, `author`, block `heading`, `subheading`, `caption`, CTA `label` / `href`) render typography-matched `<input>` controls. Pressing `Enter` commits immediately via `saveDoc` or `savePageBlocks`; `Escape` cancels and restores the original value.
- **Markdown fields** (`richText.markdown` and `post.body`) mount the full `MarkdownEditor` in place with `Write`, `Split`, and `Preview` modes, GFM toolbar, and inline **Save** / **Cancel** actions.
- **Image fields** (`hero.image`, `image.image`, `post.hero`) open an inline uploader and Gemini AI generator/editor (`uploadImage`, `aiImage`).
- **Block list operations** (`SelectedBlockEditor` and `AddBlockPicker`) let admins move blocks up (`↑`) or down (`↓`), delete a block (`🗑`), or insert a new block from `blockTypes()` at any position (`+`).

## Scoped AI Rewrites

Every interactive page and post renders a floating `BottomOnPageAiBar` at the bottom of the viewport, plus an optional `InlineObjectAiBar` inside the currently selected object's toolbar (`✨ Ask AI`).

Both bars route instructions based on the current selection state:

| Surface | Selection State | Server Function Called | Output Schema |
|---|---|---|---|
| `InteractivePageContent` | `null` (Whole page) | `editPageBlocks({ id, instruction })` | `z.object({ blocks: aiBlocksSchema() })` → `normalizeBlocks()` |
| `InteractivePageContent` | `{ kind: 'block', index }` | `editBlockWithAi({ block, instruction, pageTitle })` | Dynamic `z.object(shape)` for that `BlockType`'s fields |
| `InteractivePageContent` | `{ kind: 'title' }` | `editFieldWithAi({ fieldName: 'title', ... })` | `z.object({ value: z.string() })` |
| `InteractivePostContent` | `null` (Whole post) | `proposeEdit({ collection: 'post', id, instruction, current })` | `scalarSchemaFor(collection)` |
| `InteractivePostContent` | `{ kind: 'field', field }` | `editFieldWithAi({ fieldName: field, ... })` | `z.object({ value: z.string() })` |
| `InteractivePostContent` | `{ kind: 'field', field: 'hero' }` | `aiImage({ instruction, src })` | Gemini `generateImage()` → `/api/media/<uuid>` |

### Live Diff & Approval on the Page

When any of the AI functions above returns a proposal:

- The proposed title, field, or block array renders **live in the page layout** with an `✨ AI Proposed` ring and badge on every modified element.
- The bottom bar switches to **Proposal ready** mode with **Approve & save** and **Discard** buttons.
- Clicking **Approve & save** calls `saveDoc` (or `savePageBlocks`), committing the change directly because an admin explicitly reviewed and approved the live visual diff in front of them.

> [!IMPORTANT]
> Why do on-page approvals commit directly via `saveDoc` while `/agent`, `/api/mcp`, and WebMCP stage to `/review`?
> Because on the page (and in `/edit/$collection/$id`), the human administrator is already looking at the visual diff and clicking **Approve**. Autonomous or conversational tool calls (`create_document`, `update_document`) happen off-page, so they always stage to `/review` first.

## Using the Interactive Editors in Custom Routes

Both components are exported from `@tanstack/cms-core`:

```tsx
import {
  InteractivePageContent,
  InteractivePostContent,
} from '@tanstack/cms-core'
import type { Doc } from '@tanstack/cms-core'

export function CustomPageRoute({ id, doc }: { id: string; doc: Doc }) {
  return <InteractivePageContent id={id} doc={doc} />
}

export function CustomPostRoute({ id, doc }: { id: string; doc: Doc }) {
  return <InteractivePostContent id={id} doc={doc} />
}
```

## Next Steps

- [Conversational Content Agent](./content-agent) - Multi-step content creation and editing at `/agent`
- [Media & AI Images](./ai-images) - How image uploads and Gemini in-place image edits work
- [Review Queue & Governance](./review-queue) - How off-page agent writes are staged and audited
