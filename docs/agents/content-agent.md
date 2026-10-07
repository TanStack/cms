---
title: Conversational Content Agent
id: content-agent
order: 2
description: "Use the conversational content agent at /agent and the inline editing agent at /edit/$collection/$id to draft and revise documents with @tanstack/ai and Anthropic Claude."
keywords:
  - tanstack cms
  - content agent
  - agentChat
  - proposeEdit
  - cmsTools
  - anthropicText
  - structured output
---

Beyond the [On-Page Visual & AI Editor](./on-page-editor), `@tanstack/cms-core` ships two admin authoring surfaces powered by `@tanstack/ai` and `@tanstack/ai-anthropic` (`claude-sonnet-4-6`):

1. **The Conversational Content Agent (`/agent`)** — A multi-turn, tool-calling chat agent (`agentChat`) that inspects your collections, reads existing documents, and stages new or updated documents into the `/review` queue.
2. **The Admin Inline Editor (`/edit/$collection/$id`)** — A side-by-side form and block editor paired with a single-document **Editing agent** (`proposeEdit`) that previews field diffs inline.

Both require `ANTHROPIC_API_KEY` in the server environment and administrator permissions (`requireAdmin()`).

## 1. Conversational Content Agent (`/agent`)

The `/agent` route calls the `agentChat` server function (`packages/core/src/server/api.ts`), which runs `chat()` from `@tanstack/ai` with `cmsTools('content-agent')` and `maxIterations(10)`:

```typescript
import { chat, maxIterations } from '@tanstack/ai'
import { anthropicText } from '@tanstack/ai-anthropic'
import { cmsTools } from '@tanstack/cms-core/server'

const reply = await chat({
  adapter: anthropicText('claude-sonnet-4-6'),
  tools: cmsTools('content-agent'),
  systemPrompts: [contentAgentSystem()],
  agentLoopStrategy: maxIterations(10),
  messages: data.messages,
  stream: false,
})
```

### Dynamic Schema-Driven System Prompt

`contentAgentSystem()` is built lazily at request time from `getCmsConfig()` so the model always sees your exact registered collections and block palette:

- Every collection's `name`, `label`, and `field:type` list (`collectionsBrief()`)
- Every block type's `_type` and field shape (`blocksBrief()`)
- Explicit operational rules:
  - Call `create_document` with a URL-safe ID (`lowercase-hyphenated`) and every field for new documents.
  - Call `read_document` first before calling `update_document` with the complete updated document.
  - Leave `image` fields as `""` unless given an explicit URL (never invent image URLs).
  - Write real, specific copy — never lorem ipsum or placeholders.
  - Inform the user that every write is **staged** in the review queue awaiting human approval.

### Tools Available to the Content Agent

`cmsTools('content-agent')` exposes all 12 operations from `opSchemas` (`list_collections`, `list_documents`, `read_document`, `create_document`, `update_document`, `delete_document`, `unpublish_document`, `search_documents`, `list_revisions`, `restore_revision`, `schedule_document`, `list_translations`) with the actor set to `'content-agent'`.

When the agent stages a document, the `/agent` UI displays a **Review changes →** button linking directly to `/review`.

## 2. Admin Inline Editor (`/edit/$collection/$id`)

The `/edit/$collection/$id` route provides a traditional two-column CMS editor:

- **Left column**: Schema-generated form inputs for every field in the collection (`FieldInput`), including `BlockEditor` for `blocks` fields, `MarkdownEditor` for `textarea` fields, and `ImageField` for `image` fields.
- **Right column (`Editing agent`)**: A prompt box that calls `proposeEdit` against the current in-memory document state.

### How `proposeEdit` Works

```typescript
import { chat } from '@tanstack/ai'
import { anthropicText } from '@tanstack/ai-anthropic'
import { scalarSchemaFor } from '@tanstack/cms-core'

const proposed = await chat({
  adapter: anthropicText('claude-sonnet-4-6'),
  outputSchema: scalarSchemaFor(collection),
  systemPrompts: [
    `You edit the fields of a "${collection.label}" document in a CMS. ` +
      `Return the COMPLETE set of fields, not just the changed ones. Keep ` +
      `fields the instruction does not mention unchanged. Preserve existing ` +
      `voice unless asked to change it. Slugs are URL-safe, lowercase, hyphenated.`,
  ],
  messages: [
    {
      role: 'user',
      content:
        `Current document:\n${JSON.stringify(current, null, 2)}\n\n` +
        `Instruction:\n${data.instruction}`,
    },
  ],
})
```

When `proposeEdit` returns:

1. Modified fields highlight with an indigo ring in the form.
2. A **Proposed changes** diff card appears below the prompt box showing old values (struck through in red) and new values (in green).
3. Clicking **Approve** applies `proposed` into the editor's form state; clicking **Save** in the header commits the document via `saveDoc`.

## Next Steps

- [Review Queue & Governance](./review-queue) - Approve or reject staged changes from `/agent`, MCP, and WebMCP
- [Shared Operation Registry](../mcp/operations-registry) - See how `cmsTools` wraps `opSchemas`
- [Media & AI Images](./ai-images) - Generate and edit images inside `/edit/$collection/$id`
