---
title: Build a Blog & Page CMS
id: blog-cms
order: 1
description: "Build a full-featured blog and block-page CMS on TanStack Start with @tanstack/cms-core using a single cms.config.ts file."
keywords:
  - tanstack cms
  - tutorial
  - blog cms
  - defineCms
  - collections
  - blockTypes
  - createMockAuth
  - tanstack start
---

You want a site with block-built landing pages, Markdown blog posts, an admin editor, an AI content agent, and a review queue — without writing a single route file.

This tutorial builds [`examples/blog`](https://github.com/TanStack/tanstack-cms/tree/main/examples/blog): a thin consumer of `@tanstack/cms-core` whose only app-specific CMS file is `src/cms.config.ts`.

## 1. Create the project files

Create a new directory `examples/blog` (or a standalone TanStack Start app) and install the dependencies:

<!-- ::start:tabs variant="package-manager" mode="install" -->

react: @tanstack/cms-core @tanstack/react-router @tanstack/react-start nitro react react-dom

<!-- ::end:tabs -->

## 2. Configure Vite to mount `@tanstack/cms-core` routes

Create `vite.config.ts`. Point `tanstackStart`'s `routesDirectory` at `./node_modules/@tanstack/cms-core/src/routes`:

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
  server: {
    port: 3003,
    host: true,
  },
  build: {
    target: 'es2022',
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

## 3. Define the block palette and collections

Create `src/cms.config.ts`. Define four block types (`hero`, `richText`, `image`, `cta`), two collections (`page` and `post`), a first-run `seed`, and `createMockAuth()`:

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
  {
    type: 'image',
    label: 'Image',
    fields: [
      { name: 'image', label: 'Image', type: 'image' },
      { name: 'caption', label: 'Caption', type: 'text' },
    ],
  },
  {
    type: 'cta',
    label: 'Call to action',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'label', label: 'Button label', type: 'text' },
      { name: 'href', label: 'Button link', type: 'text' },
    ],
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
          {
            _type: 'richText',
            markdown:
              'This is the home page. Content is built from **blocks** you can reorder, edit, and let an agent rewrite in place.',
          },
        ],
        published: true,
      },
      about: {
        title: 'About us',
        slug: '/about',
        hero: '',
        blocks: [
          {
            _type: 'richText',
            markdown: 'A short, boring about page waiting for a rewrite.',
          },
        ],
        published: false,
      },
    },
    post: {
      'hello-world': {
        title: 'Hello world',
        author: 'Jane',
        excerpt: 'Our first post.',
        body: 'There is not much here yet.',
        published: true,
      },
    },
  },
}

export const cms = defineCms({
  collections,
  blockTypes,
  seed,
  auth: createMockAuth(),
})
```

## 4. Wire the router

Create `src/router.tsx`. Import `./cms.config` before `./routeTree.gen` so `defineCms()` executes before any route loader or server function calls `getCmsConfig()`:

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

## 5. Run the app

1. Add `ANTHROPIC_API_KEY` and `GEMINI_API_KEY` to `.env.local`.
2. Run `pnpm dev`.
3. Open `http://localhost:3003`.

Try the four surfaces:

- **Public site (`/`, `/p/home`, `/post/hello-world`)** — Lists published documents and renders block pages and Markdown posts. Use the header pill (`Admin · Jane Doe ▾`) to test Guest, Customer, and Administrator personas.
- **Admin editor (`/content` → `/edit/page/home`)** — Edit fields, reorder blocks, or type an instruction into the **Editing agent** sidebar to preview a field-by-field diff before saving.
- **Content agent (`/agent`)** — Ask the conversational agent to draft a new page or post. It calls `create_document` or `update_document` and stages the change.
- **Review queue (`/review`)** — Inspect the diff of staged agent writes and click **Approve & publish** or **Reject**.

## Next Steps

- [On-Page AI Editing & Images](./on-page-ai-editing) - Edit blocks and generate images directly on `/p/home`
- [Connect MCP & WebMCP Agents](./mcp-and-webmcp) - Drive the same CMS from Claude Desktop or a browser agent
- [Theming & Layout Variants](../schema/theming-and-variants) - Switch the public shell to `blog` or `docs` mode
