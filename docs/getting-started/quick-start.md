---
title: Quick Start
id: quick-start
order: 2
description: "Create a TanStack Start app backed by @tanstack/cms-core. Point the router at the core routes directory, define your collections in cms.config.ts, and run."
keywords:
  - tanstack cms
  - quick start
  - "@tanstack/cms-core"
  - defineCms
  - tanstack start
  - routesDirectory
---

You want a schema-driven, agent-native CMS in your TanStack Start app. `@tanstack/cms-core` ships the store, the admin UI, the AI agents, the MCP server, and the routes. Your app supplies `cms.config.ts`.

For a full walkthrough of the blog example, open [Build a Blog & Page CMS](../tutorials/blog-cms).

For live in-place block editing and AI image generation, open [On-Page AI Editing & Images](../tutorials/on-page-ai-editing).

For connecting Claude Desktop or a browser agent, open [Connect MCP & WebMCP Agents](../tutorials/mcp-and-webmcp).

For porting an existing Payload, Starlight, EmDash, or WordPress site, open [Migration Overview](../migration/overview).

## 1. Install

Install `@tanstack/cms-core` alongside TanStack Start, TanStack Router, Nitro, Vite, and Tailwind CSS:

<!-- ::start:tabs variant="package-manager" mode="install" -->

react: @tanstack/cms-core @tanstack/react-router @tanstack/react-start nitro react react-dom @tailwindcss/vite @vitejs/plugin-react tailwindcss vite typescript @types/react @types/react-dom

<!-- ::end:tabs -->

Add the standard TanStack Start scripts to your `package.json`:

```json
{
  "name": "my-cms-app",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite dev",
    "build": "vite build",
    "start": "node .output/server/index.mjs"
  }
}
```

## 2. Mount CMS routes via `virtualRouteConfig`

In `vite.config.ts`, configure TanStack Start's `virtualRouteConfig` using `cmsVirtualRoutes()` and add the CMS and AI packages to `ssr.noExternal`:

```typescript
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'

export default defineConfig({
  plugins: [
    tailwindcss(),
    tanstackStart({
      router: {
        virtualRouteConfig: cmsVirtualRoutes(),
      },
    }),
    nitro(),
    viteReact(),
  ],
  resolve: {
    tsconfigPaths: true,
  },
  ssr: {
    noExternal: [
      '@tanstack/cms-core',
      '@tanstack/ai',
      '@tanstack/ai-anthropic',
      '@tanstack/ai-gemini',
      '@tanstack/ai-mcp',
    ],
  },
  nitro: {},
})
```

`cmsVirtualRoutes()` registers all CMS public, admin, and API routes via `@tanstack/virtual-file-routes` without overriding your app's `routesDirectory`. You can also pass custom child routes or physical route subtrees to `cmsVirtualRoutes({ children: [...] })`. See [Routes in a Package](../architecture/routes-in-a-package) for details on virtual route configuration and type-checking across package boundaries.

## 3. Define your content model

Create `src/cms.config.ts` and call `defineCms()` using `defineBlock()` and `defineCollection()` for full literal TypeScript inference:

```typescript
import {
  createMockAuth,
  defineBlock,
  defineCms,
  defineCollection,
} from '@tanstack/cms-core'
import type { SeedStore } from '@tanstack/cms-core'

const blockTypes = [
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
]

const collections = {
  page: defineCollection({
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'slug', label: 'Slug', type: 'text' },
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  }),
  post: defineCollection({
    name: 'post',
    label: 'Blog posts',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'author', label: 'Author', type: 'text' },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
      { name: 'body', label: 'Body', type: 'markdown' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  }),
}

const seed: SeedStore = {
  documents: {
    page: {
      home: {
        title: 'Welcome',
        slug: '/',
        hero: '',
        blocks: [
          {
            _type: 'hero',
            heading: 'Welcome',
            subheading: 'Edit this page — or ask the agent to.',
            image: '',
          },
        ],
        published: true,
      },
    },
    post: {},
  },
}

export const cms = defineCms({
  collections,
  blockTypes,
  seed,
  auth: createMockAuth(),
})
```

## 4. Register the config in `src/router.tsx`

Import `./cms.config` for its side effect before importing `./routeTree.gen` so the content model is registered before any route loader or server function runs:

```typescript
import { createRouter } from '@tanstack/react-router'
import './cms.config'
import { routeTree } from './routeTree.gen'

export const getRouter = () => {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  })
}
```

## 5. (Optional) Add AI provider keys and run

TanStack CMS is fully functional without any AI keys configured — you can create, edit, organize, publish, and visually manage content out of the box. Adding AI provider keys is optional and unlocks agentic capabilities:

Put your API keys in `.env.local` on the server:

```bash
ANTHROPIC_API_KEY=your-anthropic-api-key
GEMINI_API_KEY=your-gemini-api-key
```

**Why configure AI keys?**

- `ANTHROPIC_API_KEY` (or a custom `ai.textAdapter` in `defineCms`) powers:
  - **Conversational Content Agent (`/agent`)**: Prompt an AI agent to draft entire pages, create blog posts, or batch-edit content staged into the human review queue.
  - **Document Editing Agent**: Request scoped structural rewrites in the document editor (`/edit/...`) with interactive diff comparison.
  - **On-Page AI Rewriter & Block Assistant**: Highlight blocks or headings on live pages to rewrite copy, generate variations, or refine markdown in place with AI Assist.
- `GEMINI_API_KEY` or `GOOGLE_API_KEY` (or a custom `ai.imageAdapter` in `defineCms`) powers:
  - **AI Image Generation & In-Place Editing**: Generate hero/card images directly from text prompts or transform existing images with natural language instructions (`gemini-3.1-flash-image`).

> [!NOTE]
> If AI keys are omitted, TanStack CMS automatically adapts: AI chat, rewriter buttons, prompt bars, and image generation UI controls are gracefully omitted from the interface, leaving a clean, distraction-free CMS experience.

Start the dev server:

```bash
pnpm dev
```

On first run, the store initializes the SQLite database at `.data/cms.db` from `seed` and serves:

- `/` — Public home page
- `/p/home` — Rendered block page (hold `Ctrl` or `⌥ Option` + click to edit in place)
- `/content` — Admin collection and document list
- `/edit/page/home` — Admin form, block editor, revisions, and publishing
- `/agent` — Conversational content agent (when text AI is enabled)
- `/review` — Human approval queue and audit trail
- `/api/mcp` — Streamable HTTP MCP server (accessible to external agents)

## Later

- [Collections & Fields](../schema/collections-and-fields) for field types, singletons, relations, and derived Zod schemas
- [Building Pages & Custom Routes](../schema/building-pages) for custom routes, `BlocksView`, `cmsHead`, and server loaders
- [On-Page Visual & AI Editor](../agents/on-page-editor) for inline selection and scoped AI rewrites
- [Authentication & Authorization](../architecture/authentication) to replace `createMockAuth()` with Better Auth, Clerk, or OAuth
