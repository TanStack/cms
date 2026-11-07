---
title: Build a Blog & Page CMS
id: blog-cms
order: 1
description: "Build a full-featured blog and block-page CMS on TanStack Start with TanStack CMS with a cms.definition.ts content model and a cms.config.ts runtime config."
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

You want a site with block-built landing pages, Markdown blog posts, an admin editor, roles, an AI content agent, and a review queue — without writing a single route file.

This tutorial builds [`examples/blog`](https://github.com/TanStack/tanstack-cms/tree/main/examples/blog): a TanStack Start app whose only app-specific CMS files are `src/cms.definition.ts` and `src/cms.config.ts`. The engine comes from `@tanstack/cms-core`, the operations and API from `@tanstack/cms-api`, and the admin, public pages, and routes from `@tanstack/cms-ui-react`.

## 1. Install the dependencies

Start from a TanStack Start app (or a new directory) and install the CMS packages, TanStack Start, and the AI adapters this example uses:

<!-- ::start:tabs variant="package-manager" mode="install" -->

react: @tanstack/cms-core @tanstack/cms-api @tanstack/cms-ui-react @tanstack/react-router @tanstack/react-start nitro react react-dom @tanstack/ai @tanstack/ai-anthropic @tanstack/ai-gemini sharp

<!-- ::end:tabs -->

`sharp` is optional; with it installed, `/api/media/<id>?w=640&format=auto` serves resized WebP/AVIF variants.

Install the build tooling and the CLI as dev dependencies:

```bash
pnpm add -D @tanstack/cms-cli @tailwindcss/vite @vitejs/plugin-react tailwindcss vite typescript @types/node @types/react @types/react-dom
```

You can run `npx tanstack-cms init` to generate a starter config and patch the files below automatically (see [Quick Start](../getting-started/quick-start)). This tutorial writes each file by hand so you can see every piece.

## 2. Configure Vite

Create `vite.config.ts`. Add the `tanstackCms()` plugin and pass `createRoutes(definition)` to TanStack Start's `virtualRouteConfig`:

```ts validate=type
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'
import { definition } from './src/cms.definition'

export default defineConfig({
  plugins: [
    tanstackCms(),
    tailwindcss(),
    tanstackStart({
      router: {
        virtualRouteConfig: createRoutes(definition),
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
})
```

`tanstackCms()` keeps the CMS packages and `@tanstack/ai*` out of Vite's SSR externals so TanStack Start can compile the server functions they ship. `createRoutes(definition)` mounts the public, admin, and API routes from `@tanstack/cms-ui-react` next to any routes in your own `src/routes`. `definition` is the content model you write in the next step.

## 3. Define the content model and the runtime config

The CMS setup is two files. `src/cms.definition.ts` is the content model: plain data that imports only `@tanstack/cms-core/definition`, so `vite.config.ts` and client code can load it. `src/cms.config.ts` adds everything that runs: block types, seed data, AI, and auth.

Create `src/cms.definition.ts` with three collections built with `defineCollection()` (`page`, `post`, and a `redirect` collection from `redirectsCollection()`):

```ts
import {
  defineCmsDefinition,
  defineCollection,
  redirectsCollection,
  seoField,
} from '@tanstack/cms-core/definition'

const collections = [
  defineCollection({
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    imageField: 'hero',
    path: (doc, id) => (doc.slug === '/' ? '/' : `/p/${id}`),
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'slug', label: 'Slug', type: 'text' },
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean' },
      seoField(),
    ],
  }),
  defineCollection({
    name: 'post',
    label: 'Blog posts',
    titleField: 'title',
    summaryField: 'excerpt',
    bylineField: 'author',
    bodyField: 'body',
    dateField: 'publishedDate',
    path: (_doc, id) => `/post/${id}`,
    admin: { columns: ['author', 'category'] },
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'author', label: 'Author', type: 'text' },
      {
        name: 'category',
        label: 'Category',
        type: 'select',
        options: ['announcement', 'tutorial', 'architecture', 'release'],
      },
      {
        name: 'tags',
        label: 'Tags',
        type: 'multiselect',
        options: ['tanstack', 'sqlite', 'mcp', 'ai', 'migrations'],
      },
      { name: 'publishedDate', label: 'Published date', type: 'date' },
      {
        name: 'relatedPosts',
        label: 'Related posts',
        type: 'relation',
        collection: 'post',
        many: true,
      },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
      { name: 'body', label: 'Body', type: 'markdown' },
      { name: 'published', label: 'Published', type: 'boolean' },
      seoField(),
    ],
  }),
  redirectsCollection(),
]

export const definition = defineCmsDefinition({ collections })
```

Create `src/cms.config.ts`. It extends the definition with six block types built with `defineBlock()`, a first-run `seed`, AI adapters, and `createMockAuth()`:

```ts
import { defineBlock, defineCms } from '@tanstack/cms-core'
import { createMockAuth } from '@tanstack/cms-ui-react'
import type { SeedStore } from '@tanstack/cms-core'
import { definition } from './cms.definition'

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
  defineBlock({
    type: 'image',
    label: 'Image',
    fields: [
      { name: 'image', label: 'Image', type: 'image' },
      { name: 'caption', label: 'Caption', type: 'text' },
    ],
  }),
  defineBlock({
    type: 'cta',
    label: 'Call to action',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'label', label: 'Button label', type: 'text' },
      { name: 'href', label: 'Button link', type: 'text' },
    ],
  }),
  defineBlock({
    type: 'callout',
    label: 'Callout',
    fields: [
      {
        name: 'tone',
        label: 'Tone',
        type: 'select',
        options: ['note', 'tip', 'important', 'warning', 'caution'],
      },
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'markdown', label: 'Body (markdown)', type: 'markdown' },
    ],
  }),
  defineBlock({
    type: 'code',
    label: 'Code block',
    fields: [
      { name: 'language', label: 'Language', type: 'text' },
      { name: 'filename', label: 'Filename', type: 'text' },
      { name: 'code', label: 'Code', type: 'textarea' },
    ],
  }),
]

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
        category: 'announcement',
        tags: ['tanstack', 'sqlite', 'mcp'],
        publishedDate: '2026-10-07',
        relatedPosts: [],
        excerpt: 'Our first post.',
        body: 'There is not much here yet.',
        published: true,
      },
    },
  },
}

const ai = {
  textAdapter: async () => {
    if (!process.env.ANTHROPIC_API_KEY) return null
    const { anthropicText } = await import('@tanstack/ai-anthropic')
    return anthropicText('claude-sonnet-4-6')
  },
  imageAdapter: async () => {
    if (!process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY) return null
    const { geminiImage } = await import('@tanstack/ai-gemini')
    return geminiImage('gemini-3.1-flash-image')
  },
}

export const cms = defineCms(definition, {
  blockTypes,
  ai,
  seed,
  auth: createMockAuth(),
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof definition
  }
}
```

A few things to notice:

- **`path`** gives each collection a public URL. The sitemap at `/sitemap.xml` and the admin's "View" links use it.
- **`seoField()`** adds an SEO group (title, description, image, noindex, canonical) that the public routes turn into `<head>` tags.
- **`redirectsCollection()`** adds a `redirect` collection; the public catch-all route follows matching redirects.
- **`admin.columns`** chooses the extra columns shown for posts in the content list.
- **`ai`** is opt-in. The CMS never reads `ANTHROPIC_API_KEY` or `GEMINI_API_KEY` itself; this app's factories do, and return `null` when the key is missing so the AI features stay hidden. The dynamic `import()` keeps the provider SDKs on the server.
- **`createMockAuth()`** adds a persona switcher for trying roles in development. It signs no one in when `NODE_ENV` is `production`.
- **`Register`** points at the definition, which makes `RegisteredDoc<'post'>`, the typed client, and `adminPath()` aware of these collections.

## 4. Wire the router

Create `src/router.tsx`. Import `./cms.config` before `./routeTree.gen` so `defineCms()` executes before any route loader or server function reads the config:

```tsx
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

Because the router loads on the client too, `cms.config.ts` must not contain secrets at module level. Read them inside functions, as the `ai` factories above do.

## 5. Run the app

1. (Optional) Add `ANTHROPIC_API_KEY` and `GEMINI_API_KEY` to `.env.local` to turn on the AI features through the factories above.
2. Run `pnpm dev`.
3. Open `http://localhost:3003`.

On first run the CMS creates an embedded Postgres (PGlite) database under `.data/pglite`, writes the seed, and stores uploads under `.data/uploads`. Add `.data/` to `.gitignore`.

Try the surfaces:

- **Public site (`/`, `/p/home`, `/post/hello-world`)** - Renders block pages and Markdown posts. Use the persona switcher in the header to act as a Guest, Customer, Viewer, Author, Editor, or Administrator; the default persona is Administrator.
- **Admin content list (`/content`)** - Search, filter by status, sort columns, and run bulk publish, unpublish, or delete.
- **Admin editor (`/edit/page/home`)** - Edit fields and reorder blocks, then save with `Ctrl` / `Cmd` + `S`. On a published document, saves become a draft until you click **Publish changes**. Restore any earlier revision. With a text adapter configured, the **Editing agent** sidebar previews a field-by-field diff before you save.
- **Content agent (`/agent`)** - Appears when a text adapter is configured. Ask it to draft a new page or post; it calls `save_document`, and every write is staged.
- **Review queue (`/review`)** - Inspect staged agent writes and author saves, then click **Approve & publish**, **Approve as draft**, or **Reject**.
- **Settings (`/settings`)** - As an Administrator, mint API keys for the HTTP API and MCP.
- **SEO files (`/sitemap.xml`, `/robots.txt`)** - Generated from collections with a `path`.

Switch to the **Author** persona and edit a post: the save goes to `/review` instead of going live. Switch back to **Editor** or **Administrator** to approve it.

## 6. Manage content from the terminal

Add a script such as `"cms": "tanstack-cms"` to `package.json`, then:

```bash
pnpm cms export --out content.json   # JSON export of every collection
pnpm cms backup --out backups/today  # snapshot the database and media
pnpm cms seed --force                # re-apply the seed documents
```

## Next Steps

- [Building Pages & Custom Routes](../schema/building-pages) - Add custom TanStack Router routes that query collections, render blocks, and emit SEO metadata
- [On-Page AI Editing & Images](./on-page-ai-editing) - Edit blocks and generate images directly on `/p/home`
- [Connect MCP & WebMCP Agents](./mcp-and-webmcp) - Drive the same CMS from Claude Desktop or a browser agent
- [Theming & Layout Variants](../schema/theming-and-variants) - Switch the public shell to `blog` or `docs` mode
- [Production Deployment](../deployment/production.md) - Real auth, storage, media, and security settings for going live
