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

Install `@tanstack/cms-core` alongside TanStack Start, TanStack Router, Nitro, and Tailwind CSS:

<!-- ::start:tabs variant="package-manager" mode="install" -->

react: @tanstack/cms-core @tanstack/react-router @tanstack/react-start nitro react react-dom

<!-- ::end:tabs -->

## 2. Point the router at `@tanstack/cms-core`

In `vite.config.ts`, point the TanStack Start router generator's `routesDirectory` at `@tanstack/cms-core/src/routes` and add the CMS and AI packages to `ssr.noExternal`:

```typescript
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const env = loadEnv(process.env.NODE_ENV ?? 'development', process.cwd(), '')
for (const [key, value] of Object.entries(env)) {
  if (process.env[key] === undefined) process.env[key] = value
}

const coreRoutesDir = fileURLToPath(
  new URL('./node_modules/@tanstack/cms-core/src/routes', import.meta.url),
)

export default defineConfig({
  plugins: [
    tailwindcss(),
    tanstackStart({
      router: {
        routesDirectory: coreRoutesDir,
        generatedRouteTree: fileURLToPath(
          new URL('./src/routeTree.gen.ts', import.meta.url),
        ),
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

The router generator scans `@tanstack/cms-core/src/routes` and writes `./src/routeTree.gen.ts` in your app. See [Routes in a Package](../architecture/routes-in-a-package) for how route generation and type-checking work across the package boundary.

## 3. Define your content model

Create `src/cms.config.ts` and call `defineCms()`:

```typescript
import { createMockAuth, defineCms } from '@tanstack/cms-core'
import type { BlockType, Collection, SeedStore } from '@tanstack/cms-core'

const blockTypes: Array<BlockType> = [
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
]

const collections: Record<string, Collection> = {
  page: {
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
  },
  post: {
    name: 'post',
    label: 'Blog posts',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'author', label: 'Author', type: 'text' },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
      { name: 'body', label: 'Body', type: 'textarea' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  },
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

## 5. Add provider keys and run

Put your API keys in `.env.local` on the server:

```bash
ANTHROPIC_API_KEY=your-anthropic-api-key
GEMINI_API_KEY=your-gemini-api-key
```

- `ANTHROPIC_API_KEY` powers the conversational content agent (`/agent`), the inline editor's editing agent, and the on-page AI rewriter (`claude-sonnet-4-6`).
- `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) powers AI image generation and in-place image editing (`gemini-3.1-flash-image`).

Start the dev server:

```bash
pnpm dev
```

On first run, the store writes `seed` to `.data/cms.json` and serves:

- `/` — Public home page
- `/p/home` — Rendered block page (hold `Ctrl` or `⌥ Option` + click to edit in place)
- `/content` — Admin collection and document list
- `/edit/page/home` — Admin form, block editor, and side-by-side AI diff
- `/agent` — Conversational content agent
- `/review` — Human approval queue and audit trail
- `/api/mcp` — Streamable HTTP MCP server

## Later

- [Collections & Fields](../schema/collections-and-fields) for field types and derived Zod schemas
- [On-Page Visual & AI Editor](../agents/on-page-editor) for inline selection and scoped AI rewrites
- [Authentication & Authorization](../architecture/authentication) to replace `createMockAuth()` with Better Auth, Clerk, or OAuth
