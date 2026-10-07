---
title: Overview
id: overview
order: 1
description: "TanStack CMS is an agent-native, schema-as-code CMS built on TanStack Start and TanStack AI where developers, editors, and AI agents share one content model and one review queue."
keywords:
  - tanstack cms
  - "@tanstack/cms-core"
  - agent-native cms
  - tanstack start
  - tanstack ai
  - mcp
  - webmcp
  - schema as code
  - headless cms
---

TanStack CMS (`@tanstack/cms-core`) is an agent-native CMS engine built on TanStack Start and TanStack AI. Three kinds of user — developers, editors, and AI agents — operate on the same schema-driven content model, and every agent write flows through a single human-approval review queue.

Build a blog and page CMS from one config file in [Build a Blog & Page CMS](../tutorials/blog-cms).

Edit blocks in place with `Ctrl` / `⌥ Option` + click and generate images with Gemini in [On-Page AI Editing & Images](../tutorials/on-page-ai-editing).

Connect Claude Desktop over HTTP MCP or an in-browser agent over WebMCP in [Connect MCP & WebMCP Agents](../tutorials/mcp-and-webmcp).

Port an existing Payload, Astro Starlight, EmDash, or WordPress project with a migration skill in [Migration Overview](../migration/overview).

## Key Features

- ✅ **Schema-as-Code** - One field and block definition drives Zod validation, admin forms, the block editor, the public renderer, and agent tool schemas
- ✅ **Routes in a Package** - `@tanstack/cms-core` ships the engine, the admin UI, *and* the TanStack Start route tree; a consumer app supplies only `cms.config.ts`
- ✅ **On-Page Visual & AI Editing** - Hold `Ctrl` or `⌥ Option` and click any title, field, or block on the rendered page to edit inline or ask AI for a scoped rewrite
- ✅ **Three Agent Surfaces, One Registry** - Operations are defined once in `opSchemas` and exposed to the in-app content agent, an HTTP MCP server (`/api/mcp`), and in-page WebMCP (`WebMcpBadge`)
- ✅ **Human-in-the-Loop Governance** - Every agent write stages into `/review` with a field-by-field diff and an audit trail; nothing publishes without human approval
- ✅ **AI Image Generation & Editing** - Upload images or generate and edit them in place with Google Gemini (`gemini-3.1-flash-image`) via `@tanstack/ai-gemini`
- ✅ **Themeable Public Layouts** - Switch between `default`, `blog`, and `docs` layout variants and override `--cms-*` design tokens without forking routes
- ✅ **Skills-Based Migrations** - Automated Claude Code skills port schemas and content from Payload v3, Astro Starlight, EmDash, and WordPress

## One Config File Per App

A consuming TanStack Start application does not copy admin components or route files into its own `src/`. Instead, it registers its content model once with `defineCms()` and points the TanStack Start router generator at `@tanstack/cms-core/src/routes`:

```typescript
import {
  createMockAuth,
  defineBlock,
  defineCms,
  defineCollection,
} from '@tanstack/cms-core'

export const cms = defineCms({
  collections: {
    page: defineCollection({
      name: 'page',
      label: 'Pages',
      titleField: 'title',
      fields: [
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'slug', label: 'Slug', type: 'text' },
        { name: 'blocks', label: 'Content', type: 'blocks' },
        { name: 'published', label: 'Published', type: 'boolean' },
      ],
    }),
  },
  blockTypes: [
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
  ],
  auth: createMockAuth(),
})
```

From that single declaration, `@tanstack/cms-core` derives:

1. **Runtime Zod schemas & TypeScript types** (`schemaFor`, `scalarSchemaFor`, `blocksSchema`, `aiBlocksSchema`, `InferDoc`, `InferBlock`)
2. **Public reader routes** (`/`, `/p/$id`, `/post/$id`) with SEO metadata (`cmsHead`) and live on-page editing for admins
3. **Admin authoring routes** (`/content`, `/edit/$collection/$id`, `/agent`, `/review`)
4. **Agent & media endpoints** (`/api/cms`, `/api/mcp`, `/api/media/$name`)

## Architecture & Entry Points

`@tanstack/cms-core` separates client-safe definitions from the server-only runtime so browser bundles never pull in `node:fs` or provider SDKs:

### `@tanstack/cms-core`

The client-safe barrel exported from the package root:

- `defineCms()`, `defineCollection()`, `defineBlock()`, and `getCmsConfig()` for registering and reading the content model
- Schema utilities (`collections`, `blockTypes`, `schemaFor`, `scalarSchemaFor`, `blocksSchema`, `aiBlocksSchema`, `normalizeBlocks`, `emptyDoc`, `emptyBlock`)
- `opSchemas` operation registry (names, descriptions, and Zod input schemas for all 12 CMS tools)
- Shared UI & layout components (`BlocksView`, `BlockView`, `SiteShell`, `AdminShell`, `DocsLayout`, `MarkdownEditor`, `InteractivePageContent`, `InteractivePostContent`, `MediaImg`, `WebMcpBadge`)
- Pluggable auth (`CmsAuthProvider`, `useCmsAuth`, `AuthHeaderSlot`, `createMockAuth`)
- Theme & SEO helpers (`getTheme`, `themeCss`, `DEFAULT_TOKENS`, `cmsHead`)

### `@tanstack/cms-core/server`

The server-only runtime (never imported in client code):

- Content store, query engine, and review queue (`listDocuments`, `readDocument`, `readDocumentBySlug`, `readSingleton`, `populateRelations`, `queryDocuments`, `stageWrite`, `approve`, `reject`, `commitDocument`, `listPending`, `listAudit`)
- `runOp(name, input, actor)` — the single execution funnel for every agent surface
- `cmsTools(actor)` — `opSchemas` wrapped with `@tanstack/ai`'s `toolDefinition().server()`
- `cmsMcp` — HTTP MCP server built with `createMCPServer` from `@tanstack/ai-mcp/server`
- TanStack Start server functions (`listDocs`, `listPublicDocs`, `getDoc`, `saveDoc`, `proposeEdit`, `reviewSnapshot`, `approveChange`, `rejectChange`, `agentChat`, `editPageBlocks`, `editBlockWithAi`, `editFieldWithAi`, `savePageBlocks`)
- Media & AI image handlers (`uploadImage`, `aiImage`, `saveImage`, `readImage`, `listMedia`, `deleteMedia`, `listUploadedMedia`, `deleteUploadedMedia`)
- Session & MCP guards (`resolveSession`, `requireAuthenticated`, `requireEditor`, `requireAdmin`, `verifyMcpAccess`)

### `@tanstack/cms-core/styles.css`

The stylesheet defining default `--cms-*` CSS custom properties and `.prose-cms` typography rules.

## Built on TanStack AI

TanStack CMS uses TanStack AI primitives across its authoring and agent surfaces:

- **`@tanstack/ai`** - `chat()` with `outputSchema` for structured field and block rewrites, `toolDefinition()` for CMS operations, `maxIterations()` for the multi-step content agent, and `generateImage()` for media generation
- **`@tanstack/ai-anthropic`** - `anthropicText('claude-sonnet-4-6')` for the conversational content agent, inline field editor, and on-page block editor
- **`@tanstack/ai-gemini`** - `geminiImage('gemini-3.1-flash-image')` ("Nano Banana") for text-to-image generation and image-conditioned in-place editing
- **`@tanstack/ai-mcp`** - `createMCPServer()` serving `cmsTools('mcp')` over Streamable HTTP at `/api/mcp`
- **`@mcp-b/transports`** - `TabServerTransport` exposing the same `opSchemas` to in-browser agents over `postMessage`

## Next Steps

- [Quick Start](./quick-start) - Wire a thin consumer app in five minutes
- [Collections & Fields](../schema/collections-and-fields) - Model your collections, singletons, relations, and field types
- [Building Pages & Custom Routes](../schema/building-pages) - Build custom TanStack Router routes with `BlocksView`, `cmsHead`, and server loaders
- [Agent Skills (Migrations)](./agent-skills) - Port a Payload, Starlight, EmDash, or WordPress site
- [Review Queue & Governance](../agents/review-queue) - Understand how agent writes are staged and approved
- [API Reference](../api/cms-core) - Explore the full `@tanstack/cms-core` API
