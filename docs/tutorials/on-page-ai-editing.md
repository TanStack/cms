---
title: On-Page AI Editing & Images
id: on-page-ai-editing
order: 2
description: "Edit titles, Markdown bodies, and blocks directly on the rendered page, scope AI instructions to a single element or the whole page, and generate or edit images in place with Google Gemini."
keywords:
  - tanstack cms
  - tutorial
  - on-page editor
  - visual editing
  - ai image generation
  - gemini nano banana
  - InteractivePageContent
  - InteractivePostContent
---

You want editors and marketers to update a live page without hunting through form fields — or to point at one block, type a sentence, preview the AI rewrite in place, and approve it.

When signed in as an administrator (`isAdmin: true`), `/p/$id`, `/post/$id`, and the `docs`-variant `/` home page mount `InteractivePageContent` or `InteractivePostContent`.

## 1. Reveal editing marks with `Ctrl` or `⌥ Option`

Normal clicks on a rendered page navigate links and interact with the page as a reader would.

Hold `Ctrl` or `⌥ Option` (`Alt`):

- The header badge changes to **✦ Editing marks active — click any highlighted element**.
- Every editable element on the page (the page title, each block on `/p/$id`, or the title, author, excerpt, featured image, and Markdown body on `/post/$id`) shows a dashed accent ring and a floating label pill (`✎ Hero · Click to edit`).
- While holding `Ctrl` or `⌥ Option`, click any highlighted element to select it.

## 2. Edit in place (WYSIWYG, Markdown, and block controls)

Selecting an element opens its contextual toolbar directly on the page:

- **Plain-text fields** (`title`, `heading`, `subheading`, `author`, `caption`, CTA `label` and `href`) open inline inputs styled with the page's exact heading and body typography. Press `Enter` to save or `Escape` to cancel.
- **Markdown fields** (`richText` blocks and `post.body`) open the full `MarkdownEditor` in place — complete with formatting buttons, **Write / Split / Preview** tabs, keyboard shortcuts (`Cmd/Ctrl+B`, `Cmd/Ctrl+I`, `Cmd/Ctrl+K`, `Cmd/Ctrl+Enter`), smart list continuation, and quick AI prompts.
- **Block controls** let you move a block up (`↑`), move it down (`↓`), insert a new block below (`+`), or delete it (`🗑`) without leaving `/p/$id`.

## 3. Scope AI rewrites to one object or the whole page

You can invoke the on-page AI assistant at two levels:

### Whole-page AI bar (bottom of the screen)

When no object is selected, the floating bottom bar targets the **entire page or post**:

```text
Add a customer testimonial block before the call to action and tighten the hero subheading.
```

Submitting calls `editPageBlocks` (on `/p/$id`) or `proposeEdit` (on `/post/$id`). Changed blocks and fields highlight with an **✨ AI Proposed** badge directly on the rendered page. Click **Approve & save** to commit or **Discard** to revert.

### Object-scoped AI (`✨ Ask AI`)

When a specific block or field is selected:

1. The bottom AI bar automatically scopes to that selection (for example, `✦ Target: Hero (#1)`), or you can click **✨ Ask AI** in the selected element's inline toolbar.
2. Type a focused instruction:

```text
Make this heading punchier and under 6 words.
```

3. `@tanstack/cms-core` calls `editBlockWithAi` (for a single block) or `editFieldWithAi` (for a single field), passing the page title as context while keeping every other block on the page untouched.

## 4. Generate and edit images in place with Gemini

Image fields (`hero.image`, `image.image`, and `post.hero`) support both file uploads and AI generation/editing powered by Google Gemini (`gemini-3.1-flash-image`, "Nano Banana") via `@tanstack/ai-gemini`.

Make sure `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) is set in `.env.local`.

### Generate a new image from text

1. Hold `Ctrl` or `⌥ Option` and click a `Hero` or `Image` block (or a post's featured image area).
2. In the image control's AI input, enter a prompt:

```text
A minimalist warm-lit homelab server rack on a wooden desk, editorial illustration
```

3. Click **Generate**. The `aiImage` server function calls `generateImage({ adapter: geminiImage('gemini-3.1-flash-image'), prompt })`, stores the PNG under `.data/uploads/<uuid>.png`, and previews the proposed image with **Approve** and **Discard** buttons.

### Edit an existing image in place

When an image field already has a stored `/api/media/<id>` URL, the same input switches to **Edit with AI**:

1. Type an edit instruction:

```text
Change the lighting to golden hour sunset and add soft fog
```

2. Click **Edit**. `aiImage` reads the existing image bytes from `.data/uploads`, sends both the base64 image part and your text instruction to `gemini-3.1-flash-image`, and saves the newly generated image as a fresh `/api/media/<new-uuid>` URL so you can preview and approve or discard it non-destructively.

## Next Steps

- [On-Page Visual & AI Editor](../agents/on-page-editor) - Deep dive into `InteractivePageContent` and `InteractivePostContent`
- [Media & AI Images](../agents/ai-images) - How `/api/media/$name`, `MediaImg`, and `aiImage` work
- [Connect MCP & WebMCP Agents](./mcp-and-webmcp) - Expose CMS operations to external and browser agents
