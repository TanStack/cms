---
title: Building Pages & Custom Routes
id: building-pages
order: 3
description: "Render CMS content in TanStack Start: the built-in public routes, loading documents with @tanstack/cms-api/start server functions or @tanstack/cms-core/server queries, adding custom routes next to cmsVirtualRoutes(), overriding or dropping package routes, SEO with cmsHead, and moving the admin under a base path."
keywords:
  - tanstack cms
  - building pages
  - custom routes
  - cmsVirtualRoutes
  - BlocksView
  - cmsHead
  - cmsJsonLd
  - getPublicDocument
  - listPublishedDocuments
  - queryDocuments
  - readDocumentBySlug
  - readSingleton
  - adminBasePath
---

TanStack CMS runs inside your TanStack Start app. You can use the public routes it ships, replace any of them, and add your own routes that read CMS content.

## The built-in public routes

`cmsVirtualRoutes()` from `@tanstack/cms-ui-react/virtual-routes` mounts these public routes (the full list, including admin and API routes, is in [Routes & HTTP Endpoints](../api/routes-and-endpoints)):

| Key | Path | Renders |
| --- | --- | --- |
| `index` | `/` | Home page for the theme variant: published documents (`default`), a post grid (`blog`), or the page with slug `/` in the docs layout (`docs`). |
| `page` | `/p/$id` | A document by id or slug, preferring the `page` collection, rendered with its blocks. |
| `post` | `/post/$id` | A document by id or slug, preferring the `post` collection, rendered as an article. |
| `sitemap` | `/sitemap.xml` | Published documents of collections that define `path`. |
| `robots` | `/robots.txt` | Allows everything except admin and API paths; links the sitemap. |
| `notFound` | `/$` | Follows the redirects collection, else renders a 404. |

Readers see published documents only. Sessions with `content.read` (viewers and up) also see drafts, with a draft notice, and editors get on-page editing. `/p/$id` and `/post/$id` fall back to the redirects collection when nothing matches, and every page sets its `<head>` with `cmsHead()`.

## Loading content

There are three ways to read content from a route loader. All of them respect drafts, field access rules, and `afterRead` hooks.

### 1. The CMS server functions

`@tanstack/cms-api/start` exports one TanStack Start server function per CMS operation. Call them with `{ data }`; they run in-process on the server and over RPC from the client, and resolve the caller's session from the request. The public ones are:

- `getPublicDocument({ data: { slugOrId, preferred? } })` → `{ collection, id, doc } | null` — find a document by id or slug across collections, trying `preferred` collections first.
- `listPublishedDocuments({ data: { collection, sort?, limit?, offset? } })` → `{ items: Array<{ id, doc }>, total }` — one collection, paginated (`limit` default 100, max 500).
- `resolveRedirect({ data: { path } })` → `{ to, status } | null`.

```ts validate=type
import { getPublicDocument, listPublishedDocuments } from '@tanstack/cms-api/start'

export async function loadLanding(slug: string) {
  const [page, posts] = await Promise.all([
    getPublicDocument({ data: { slugOrId: slug, preferred: ['page'] } }),
    listPublishedDocuments({
      data: { collection: 'post', sort: { field: 'updatedAt', dir: 'desc' }, limit: 5 },
    }),
  ])
  return { page, posts: posts.items }
}
```

See [`@tanstack/cms-api`](../api/cms-api#tanstackcms-apistart) for every server function.

### 2. Your own server function over the store

For filters, relations, singletons, or anything the built-in operations don't cover, wrap the `@tanstack/cms-core/server` queries in your own `createServerFn`. All store functions are async.

```ts validate=type
import { createServerFn } from '@tanstack/react-start'
import {
  queryDocuments,
  readDocumentBySlug,
  readSingleton,
} from '@tanstack/cms-core/server'

export const getChangelog = createServerFn({ method: 'GET' })
  .validator((data: { category?: string; page?: number }) => data)
  .handler(async ({ data }) => {
    const settings = await readSingleton('settings', { publishedOnly: true })
    const releases = await queryDocuments({
      collection: 'post',
      publishedOnly: true,
      where: data.category ? { category: data.category } : undefined,
      sort: { field: 'publishedDate', dir: 'desc' },
      limit: 10,
      offset: ((data.page ?? 1) - 1) * 10,
      populate: true,
    })
    return { settings: settings?.doc ?? null, releases }
  })

export const getArticle = createServerFn({ method: 'GET' })
  .validator((data: { slug: string }) => data)
  .handler(({ data }) =>
    readDocumentBySlug('post', data.slug, { publishedOnly: true, populate: true }),
  )
```

These functions talk to the store directly and do **not** check the caller's session, so pass `publishedOnly: true` for public pages. Use `assertCollectionAccess()` and `redactDoc()` from `@tanstack/cms-core/server` if you expose non-public data.

With `populate: true`, each result carries `relations`: a map from each `relation` field name to the target document (or array of documents for `many: true`). The stored IDs are left as they are. `populateRelations(collection, doc)` does the same for a document you already have.

### 3. The HTTP client

From another app, a script, or a mobile client, use [`@tanstack/cms-client`](../api/cms-client), which calls the same operations over `/api/cms/v1`:

```ts validate=type
import { createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({ baseUrl: 'https://cms.example.com' })
const { items } = await cms.collection('post').published({ limit: 10 })
```

## Adding custom routes

`cmsVirtualRoutes()` produces the whole virtual route tree, so route files in `src/routes` are not discovered on their own. Add your routes with `children`, using the builders from `@tanstack/virtual-file-routes` (paths are relative to `src/routes`):

```ts validate=type
// vite.config.ts
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { physical, route } from '@tanstack/virtual-file-routes'
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'

export default defineConfig({
  plugins: [
    tanstackCms(),
    tailwindcss(),
    tanstackStart({
      router: {
        virtualRouteConfig: cmsVirtualRoutes({
          children: [
            route('/pricing', './pricing.tsx'),
            route('/blog/$slug', './blog.$slug.tsx'),
            physical('/shop', 'shop'), // every file in src/routes/shop
          ],
        }),
      },
    }),
    nitro(),
    viteReact(),
  ],
})
```

A custom route is an ordinary TanStack Router file. This one renders a page's blocks inside the site shell, with SEO tags:

```tsx
// src/routes/blog.$slug.tsx
import { createFileRoute, notFound } from '@tanstack/react-router'
import { cmsHead } from '@tanstack/cms-core'
import { getPublicDocument } from '@tanstack/cms-api/start'
import { BlocksView, SiteShell } from '@tanstack/cms-ui-react/site'
import type { Block } from '@tanstack/cms-core'

export const Route = createFileRoute('/blog/$slug')({
  loader: async ({ params }) => {
    const found = await getPublicDocument({
      data: { slugOrId: params.slug, preferred: ['post'] },
    })
    if (!found) throw notFound()
    return found
  },
  head: ({ loaderData, params }) =>
    cmsHead(loaderData?.doc, {
      collection: 'post',
      canonicalUrl: `https://example.com/blog/${params.slug}`,
      jsonLd: true,
    }),
  component: BlogPost,
})

function BlogPost() {
  const { doc } = Route.useLoaderData()
  const blocks = Array.isArray(doc.blocks) ? (doc.blocks as Array<Block>) : []
  return (
    <SiteShell>
      <h1 className="mb-6 text-4xl font-bold">{String(doc.title ?? '')}</h1>
      <BlocksView blocks={blocks} />
    </SiteShell>
  )
}
```

## Overriding or dropping package routes

Replace any built-in route with your own file, or leave it out, with `routes`. Keys are listed in [Routes & HTTP Endpoints](../api/routes-and-endpoints#route-table). A replacement path is relative to `src/routes` (or absolute), and the file must call `createFileRoute` with the same path:

```ts validate=type
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'

export const routeConfig = cmsVirtualRoutes({
  routes: {
    index: './home.tsx', // your own home page at '/'
    post: './my-post.tsx', // must be createFileRoute('/post/$id')
    agent: false, // no content agent page
  },
})
```

To leave out a whole group, use `include`: `cmsVirtualRoutes({ include: { public: false } })` mounts only the admin and API routes, for example when your site has its own public routes.

## Moving the admin under a base path

Mount the admin at `/admin/content`, `/admin/edit/…`, and so on by setting the same prefix in both places:

```ts
// vite.config.ts
cmsVirtualRoutes({ adminBasePath: '/admin' })

// src/cms.config.ts
defineCms({ collections, blockTypes, admin: { basePath: '/admin' } })
```

Package components build admin links with `adminPath('/content')`, which reads `admin.basePath` (and is typed from it when you register your config). `/robots.txt` disallows the prefix. Public and API routes do not move.

## SEO: `cmsHead()` and `cmsJsonLd()`

`cmsHead(doc, options)` returns `{ meta, links, scripts }` for a route's `head()`:

- `<title>` as `"<title> · <site name>"`, from the collection's `titleField`.
- `description`, from `excerpt`, `description`, `summary`, `subheading`, or the first block's `subheading`.
- OpenGraph and Twitter tags, with the image from the collection's `imageField` (or `hero`, `image`, `coverImage`, `featuredImage`, `cover`, or the first block image). Root-relative images become absolute against `canonicalUrl`.
- `<link rel="canonical">` and `og:url` from `canonicalUrl`.
- `noindex, nofollow` for unpublished documents (disable with `noIndexDrafts: false`) and for `seo.noindex`.
- A JSON-LD `<script>` with `jsonLd: true` (derived with `cmsJsonLd`) or `jsonLd: { … }` (used as-is).

A document's `seo` group (from `seoField()`) overrides the title, description, image, and canonical URL. Options: `collection`, `siteName`, `title`, `description`, `image`, `canonicalUrl`, `type` (`'website' | 'article'`), `noIndexDrafts`, `jsonLd`.

```ts validate=type
import { cmsHead, cmsJsonLd } from '@tanstack/cms-core'

const doc = { title: 'Launch day', excerpt: 'We shipped.', published: true }

const head = cmsHead(doc, {
  collection: 'post',
  canonicalUrl: 'https://example.com/blog/launch-day',
  jsonLd: true,
})

const structured = cmsJsonLd(doc, { type: 'NewsArticle', url: 'https://example.com/blog/launch-day' })
```

## Layout components

`@tanstack/cms-ui-react/site` exports the shells the built-in routes use, so custom routes look the same:

- **`SiteShell`** — header with the site name, tagline, page nav, the auth header control, and an "Admin" link for sessions with `content.read`; theme-aware `<main>` and footer. Props: `nav?: Array<{ id, label }>` (links to `/p/$id`), `children`.
- **`DocsLayout`** — the docs variant's three columns: a sidebar grouped by the first slug segment and ordered by `sidebarOrder`, the content, and an "On this page" outline. Props: `pages: Array<DocPage>` (`{ id, title, slug, sidebarLabel, sidebarOrder, published }`), `currentId?`, `children`.

## On-page editing in custom routes

The built-in `/p/$id` and `/post/$id` routes let editors Ctrl/Option-click any field to edit it in place, with AI assistance. The same components are exported from `@tanstack/cms-ui-react/site` (with `unstable_*` aliases for backwards compatibility):

```tsx
import {
  InteractiveDocument,
  InteractivePageContent,
  InteractivePostContent,
  SiteShell,
} from '@tanstack/cms-ui-react/site'

function SolutionPage() {
  const { id, doc } = Route.useLoaderData()
  return (
    <SiteShell>
      <InteractivePageContent id={id} doc={doc} collection="page" />
    </SiteShell>
  )
}
```

- **`InteractiveDocument({ id, doc, collection })`** (or `unstable_InteractiveDocument`) automatically dispatches to `InteractivePageContent` when the collection defines a `blocks` field (`collection.blocksField` or its first `blocks` field) or to `InteractivePostContent` otherwise, and disables inline editing for read-only collections.
- **`InteractivePageContent({ id, doc, collection? })`** (or `unstable_InteractivePageContent`) defaults `collection` to `'page'` and edits the collection's `blocksField` (default `'blocks'`).
- **`InteractivePostContent({ id, doc, collection? })`** (or `unstable_InteractivePostContent`) defaults `collection` to `'post'` and edits the collection's configured `titleField`, `bylineField`, `summaryField`, `imageField`, and `bodyField`.

Editing requires `content.write`; changes from users without publish rights go to the review queue. See [On-Page Visual & AI Editor](../agents/on-page-editor).

## Next steps

- [Blocks & Rendering](./blocks-and-rendering) — custom block components.
- [Theming & Layout Variants](./theming-and-variants) — colors, fonts, and layout variants.
- [Routes & HTTP Endpoints](../api/routes-and-endpoints) — every route key and API endpoint.
