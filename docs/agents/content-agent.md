---
title: Conversational Content Agent
id: content-agent
order: 2
description: "Configure AI models for TanStack CMS with defineCms({ ai }), then draft and revise content with the conversational agent at /agent and the editing agent in the document editor."
keywords:
  - tanstack cms
  - content agent
  - ai adapters
  - textAdapter
  - agentChat
  - proposeEdit
  - cmsTools
  - "@tanstack/ai"
---

TanStack CMS has two text-AI authoring surfaces, both built on [`@tanstack/ai`](https://tanstack.com/ai):

1. **The content agent (`/agent`)**: a multi-turn, tool-calling chat that inspects your collections, reads and searches documents, and stages new or updated documents in the review queue.
2. **The editing agent (`/edit/$collection/$id`)**: a prompt box in the document editor that proposes field changes for the open document and shows them as a diff before anything is applied.

## Configuring AI Models

The CMS has **no built-in AI provider**. Your app supplies `@tanstack/ai` adapters in `defineCms({ ai })`, so you choose the provider and model (Anthropic, OpenAI, Gemini, Ollama, or any other `@tanstack/ai` adapter). Setting an environment variable such as `ANTHROPIC_API_KEY` does nothing by itself.

`@tanstack/ai` is an optional peer dependency, so install it next to your adapter:

```bash
pnpm add @tanstack/ai @tanstack/ai-anthropic
```

```ts
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  collections,
  blockTypes,
  ai: {
    // Text model: content agent, editing agent, on-page AI.
    textAdapter: async () => {
      if (!process.env.ANTHROPIC_API_KEY) return null
      const { anthropicText } = await import('@tanstack/ai-anthropic')
      return anthropicText('claude-sonnet-4-6')
    },
    // Image model: AI image generation and editing (see Media & AI Images).
    imageAdapter: async () => {
      if (!process.env.GEMINI_API_KEY) return null
      const { geminiImage } = await import('@tanstack/ai-gemini')
      return geminiImage('gemini-3.1-flash-image')
    },
  },
})
```

- `textAdapter` and `imageAdapter` are **factories**, sync or async, called on the server only. Returning `null` (for example when an API key is missing) means "not configured".
- `cms.config.ts` is bundled for the browser too, so read secrets and load provider SDKs **inside** the factory (with `import()`), as above. That keeps keys and SDK code out of the client bundle.

### Without an Adapter

When no text adapter is configured:

- The admin hides AI controls: the **Agent** navigation link, the editing agent, and the on-page AI bars. `/agent` explains how to configure `ai.textAdapter`.
- The AI operations (`agentChat`, `proposeEdit`, `editPageBlocks`, `editBlockWithAi`, `editFieldWithAi`) fail with `NOT_CONFIGURED` (HTTP 501).

The UI learns what is available from the session: `getAuthSession()` returns `ai: { text, image }`, and components read it with `useCmsAi()` (or `useCmsAuth().ai`) from `@tanstack/cms-ui-react`.

### Who Can Use AI

AI features require the `agent.use` permission (built-in roles `author`, `editor`, and `admin`), and AI operations count against the `ai` rate limit (30 requests per minute per client by default). See [Authentication & Access Control](../architecture/authentication).

## The Content Agent (`/agent`)

The `/agent` page calls the `agentChat` operation, which runs `chat()` from `@tanstack/ai` with your text adapter, the CMS agent tools, and up to ten tool-calling iterations:

```ts
import { chat, maxIterations } from '@tanstack/ai'
import {
  cmsTools,
  accessContext,
  resolveSession,
} from '@tanstack/cms-core/server'

// Build the tools with an explicit access context — the agent reads and writes
// as this identity, and a tool call with no context is refused.
const access = accessContext({
  session: await resolveSession(request),
  agent: 'content-agent',
  mode: 'edit',
})
const reply = await chat({
  adapter, // from defineCms({ ai: { textAdapter } })
  tools: await cmsTools('content-agent', { access }),
  systemPrompts: [contentAgentSystem()],
  agentLoopStrategy: maxIterations(10),
  messages: input.messages,
  stream: false,
})
```

### Tools and Permissions

The agent uses the [agent tools](../mcp/operations-registry#the-agent-tool-registry-opschemas): `list_collections`, `list_documents`, `get_document`, `search_documents`, `list_revisions`, `list_translations`, and the write tools `save_document`, `delete_document`, `unpublish_document`, `restore_revision`, and `schedule_document`.

The tools run with the access context you build, so the agent sees only the collections and fields that identity may read, and preserves fields it may not write. Whether a write is **staged or committed is decided by each collection's [document state strategy](./review-queue)**, not a universal rule: the default `reviewStrategy` stages author/agent writes to the review queue (`actor: 'content-agent'`), while `directStrategy` commits them at once. Publish is actor-neutral — an agent publishes exactly where the strategy and its permissions allow (no agent floor). When the agent stages something, the page shows a **Review changes** link to `/review`.

### The System Prompt

The system prompt is built at request time from your registered config, so the model always sees your actual content model:

- every collection's name, label, and fields (`name:type`, plus each field's `description`),
- every block type and its fields,
- rules: create documents with a URL-safe id and every field; read before updating and send the complete document; leave image fields empty unless given a URL; write real copy rather than placeholders; tell the user that writes are staged for approval.

Field `description`s are the best way to steer the agent toward your conventions.

### Named Agents (`ai.agents`)

Apps that need additional conversational surfaces alongside `/agent` — for example a read-only Q&A assistant or a specialized enrichment agent with custom tools and its own actor in the review queue — can declare named agents under `defineCms({ ai: { agents } })`:

```ts
export const cms = defineCms({
  collections,
  blockTypes,
  ai: {
    textAdapter,
    agents: {
      ask: {
        actor: 'crm-chat',
        toolset: 'read', // read operations only
        maxIterations: 12,
        instructions: 'Answer questions from the CRM with cited document links.',
      },
      enrich: {
        actor: 'enrichment-agent',
        toolset: 'all',
        maxIterations: 30,
        instructions: enrichmentPrompt,
        tools: async () => [webSearchTool, fetchUrlTool],
      },
    },
  },
})
```

Pass `agent: '<name>'` to `agentChat({ agent: 'ask', messages })` (or call `runAgent('enrich', messages)` from server code such as an event handler).

## The Editing Agent (`/edit/$collection/$id`)

The document editor shows the collection's form (generated from its fields) next to an **Editing agent** prompt box. Submitting an instruction calls `proposeEdit` with the current, unsaved form state:

```ts
import { chat } from '@tanstack/ai'
import { scalarSchemaFor } from '@tanstack/cms-core'

const proposed = await chat({
  adapter,
  outputSchema: scalarSchemaFor(collection),
  systemPrompts: [
    `You edit the fields of a "${collection.label}" document in a CMS. ` +
      `Return the COMPLETE set of fields, not just the changed ones. ...`,
  ],
  messages: [
    {
      role: 'user',
      content: `Current document:\n${JSON.stringify(current, null, 2)}\n\nInstruction:\n${instruction}`,
    },
  ],
})
```

`proposeEdit` uses structured output over the collection's scalar fields (blocks are edited by the [on-page editor](./on-page-editor)) and merges the result over the current document. It requires `agent.use` and write access to the collection, and it **never saves**:

1. Changed fields are highlighted in the form, and a **Proposed changes** card shows old and new values.
2. **Approve** applies the proposal to the form; **Reject** drops it.
3. Saving then follows the normal workflow: a publisher's save commits (or becomes a draft of a published document), and an author's save is staged for review. See [Review Queue & Drafts](./review-queue).

## Next Steps

- [Review Queue & Drafts](./review-queue) - Approve or reject what the agent staged
- [On-Page Visual & AI Editor](./on-page-editor) - AI editing on the rendered page
- [Media & AI Images](./ai-images) - Configure an image model
- [Operations Registry](../mcp/operations-registry) - How `cmsTools` wraps the agent tools
