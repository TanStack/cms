---
title: On-Page AI Editing & Images
id: on-page-ai-editing
order: 2
description: "Edit titles, Markdown bodies, and blocks directly on the rendered page, scope AI instructions to a single element or the whole page, and generate or edit images in place."
keywords:
  - tanstack cms
  - tutorial
  - on-page editor
  - visual editing
  - ai image generation
  - unstable_InteractivePageContent
  - unstable_InteractivePostContent
---

You want editors and marketers to update a live page without hunting through form fields — or to point at one block, type a sentence, preview the AI rewrite in place, and approve it.

The public `/p/$id`, `/post/$id`, and `docs`-variant `/` routes render pages through the on-page editor. Readers see a normal page. Users whose role has the `content.write` permission (`author`, `editor`, and `admin` by default) can edit in place.

> [!NOTE]
> The on-page editor is stable for 1.0. In your own routes, import `InteractivePageContent` and `InteractivePostContent` from `@tanstack/cms-ui-react/site`. The `unstable_` aliases remain for compatibility; WebMCP is still experimental.

This tutorial uses the [blog example](./blog-cms). In development with `createMockAuth()`, the default persona is Administrator, so editing works out of the box.

## 1. Reveal editing marks with `Ctrl` or `Option`

Normal clicks on a rendered page navigate links and interact with the page as a reader would.

Hold `Ctrl` or `Option` (`Alt`):

- The header badge changes to **Editing marks active — click any highlighted element**.
- Every editable element (the page title and each block on `/p/$id`; the title, author, excerpt, featured image, and Markdown body on `/post/$id`) shows a dashed accent ring and a label such as **Hero · Click to edit**.
- While holding the key, click a highlighted element to select it.

## 2. Edit in place

Selecting an element opens its controls directly on the page:

- **Plain-text fields** (`title`, `heading`, `subheading`, `author`, `caption`, CTA `label` and `href`) open inline inputs styled with the page's own typography. Press `Enter` to save (`Escape` cancels a title edit).
- **Markdown fields** (`richText` blocks and `post.body`) open the full `MarkdownEditor` in place, with formatting buttons, **Write / Split / Preview** tabs, keyboard shortcuts (`Cmd/Ctrl+B`, `Cmd/Ctrl+I`, `Cmd/Ctrl+K`, `Cmd/Ctrl+Enter`), and list continuation.
- **Block controls** move a block up or down, insert a new block below, or delete it without leaving `/p/$id`.

### What a save does

You are editing the page your visitors see, so on-page saves go live:

- If your role cannot publish in this collection (an `author`, for example), the change is staged in `/review` for an editor to approve.
- Otherwise the change is committed directly and a revision is recorded. On a published page, the new version is live immediately (unlike the admin editor, which saves a draft until you click **Publish changes**). Restore an earlier revision from `/edit/page/<id>` to undo it.

## 3. Scope AI rewrites to one element or the whole page

AI controls appear only when the app configures a text adapter with `defineCms({ ai: { textAdapter } })` and your role has the `agent.use` permission. Setting `ANTHROPIC_API_KEY` alone does nothing; in the blog example, the app's own `textAdapter` factory reads that key. See [Quick Start](../getting-started/quick-start) for the adapter setup.

### Whole-page AI bar

When nothing is selected, the bottom bar shows **Target: Entire page** and applies your instruction to the whole page or post:

```text
Add a customer testimonial block before the call to action and tighten the hero subheading.
```

Submitting calls `editPageBlocks` on `/p/$id` or `proposeEdit` on `/post/$id`. Neither saves anything: changed blocks and fields are marked **AI Proposed** on the rendered page. Click **Approve & publish** to save the proposal (following the save rules above) or **Reject** to discard it.

### Element-scoped AI

When a block or field is selected:

1. The bottom bar scopes to that selection (for example, **Hero (#1)**), or click **Ask AI** in the element's inline toolbar.
2. Type a focused instruction:

```text
Make this heading punchier and under 6 words.
```

3. The editor calls `editBlockWithAi` for a single block or `editFieldWithAi` for a single field, passing the page title as context and leaving every other block untouched. Review the proposal in place, then save or discard it.

## 4. Generate and edit images in place

Image fields (`hero.image`, `image.image`, and `post.hero` in the blog example) always support file uploads. AI generation and editing appear when the app configures an image adapter, for example:

```ts
// src/cms.config.ts
ai: {
  imageAdapter: async () => {
    if (!process.env.GEMINI_API_KEY) return null
    const { geminiImage } = await import('@tanstack/ai-gemini')
    return geminiImage('gemini-3.1-flash-image')
  },
}
```

Generating an image requires both the `media.upload` and `agent.use` permissions.

### Generate a new image from text

1. Hold `Ctrl` or `Option` and click a `Hero` or `Image` block, or a post's featured image.
2. In the image control's AI input, enter a prompt:

```text
A minimalist warm-lit homelab server rack on a wooden desk, editorial illustration
```

3. Click **Generate image**. The `aiImage` server function calls `generateImage()` with your configured adapter, stores the result through the configured media adapter (`.data/uploads` by default, or S3/R2 with `@tanstack/cms-media-s3`), and sets the field to the new `/api/media/<id>` URL. Save the block or field to keep it.

### Edit an existing image

When the field already holds a stored `/api/media/<id>` URL, the same input switches to editing:

1. Type an edit instruction:

```text
Change the lighting to golden hour sunset and add soft fog
```

2. Click **Edit image**. `aiImage` reads the existing image bytes, sends them with your instruction to the image model, and saves the output as a new media item with a new URL. The original stays in the media library, so the edit is non-destructive.

## 5. Use the editor in your own routes

If you replace a CMS route (for example `createRoutes(definition, { public: { page: './my-page.tsx' } })`), render the editor yourself:

```tsx validate=type
import { unstable_InteractivePageContent as InteractivePageContent } from '@tanstack/cms-ui-react/site'
import type { Doc } from '@tanstack/cms-core'

export function EditablePage({ id, doc }: { id: string; doc: Doc }) {
  return <InteractivePageContent id={id} doc={doc} collection="page" />
}
```

`collection` defaults to `page` and can be any collection with a `blocks` field. `unstable_InteractivePostContent` takes `id`, `doc`, and `collection` (default `post`) and edits a flat document: its title, byline (`bylineField`), summary (`summaryField`), featured image (`imageField`), and body (`bodyField`).

## Next Steps

- [On-Page Visual & AI Editor](../agents/on-page-editor) - Deep dive into the on-page editor components
- [Media & AI Images](../agents/ai-images) - How `/api/media`, `MediaImg`, transforms, and `aiImage` work
- [Connect MCP & WebMCP Agents](./mcp-and-webmcp) - Expose CMS operations to external and browser agents
