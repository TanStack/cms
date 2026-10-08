---
title: Building Pages & Custom Routes
id: building-pages
order: 3
description: "Build public pages and custom TanStack Router routes powered by @tanstack/cms-core — query collections and singletons, populate relations, render blocks with BlocksView, add SEO metadata with cmsHead, and enable on-page AI editing."
keywords:
  - tanstack cms
  - building pages
  - custom routes
  - BlocksView
  - BlockView
  - cmsHead
  - SiteShell
  - DocsLayout
  - InteractivePageContent
  - InteractivePostContent
  - readDocumentBySlug
  - queryDocuments
  - readSingleton
  - populateRelations
---

`@tanstack/cms-core` gives you two ways to render public pages in your TanStack Start application:

1. **Built-in Public Routes** — Out of the box, mounting `@tanstack/cms-ui-react/routes` gives you `/`, `/p/$id`, and `/post/$id` with automatic layout adaptation (`default`, `blog`, or `docs`), SEO metadata (`cmsHead`), and live on-page editing (`Ctrl` / `⌥ Option` + click).
2. **Custom TanStack Router Routes** — Because `@tanstack/cms-core` is a library inside your app, you can add any custom route in `src/routes/` (such as `/pricing`, `/changelog`, `/docs/$slug`, or `/products/$id`), load CMS documents via server functions, and render them with `<BlocksView />`, `<SiteShell />`, `<InteractivePageContent />`, and `cmsHead()`.

## 1. How Built-In Public Routes Work

When you mount `@tanstack/cms-ui-react/routes` in `vite.config.ts`, three public reader routes are registered automatically:

| Route | Collection | What It Renders |
|---|---|---|
| `/` | `page`, `post`, and any custom collections | Adapts to `theme.variant`: `'docs'` renders the page with `slug: '/'` inside `DocsLayout`; `'blog'` renders a magazine hero + post grid; `'default'` renders published cards across all collections |
| `/p/$id` | `page` | Resolves a page by ID or `slug` (`getDoc({ data: { collection: 'page', id } })`), renders blocks via `InteractivePageContent`, and wraps in `DocsLayout` when `theme.variant === 'docs'` |
| `/post/$id` | `post` | Resolves a post by ID or `slug` (`getDoc({ data: { collection: 'post', id } })`), renders hero image, author/excerpt, and GFM body via `InteractivePostContent` |

> [!TIP]
> Published status is respected automatically on public routes: unauthenticated visitors and non-admin users only see documents with `published: true` (via `listPublicDocs`), while signed-in administrators and editors can preview drafts and see a `Draft` badge.

## 2. Querying Content in Custom Route Loaders

When building custom routes in `src/routes/`, use TanStack Start's `createServerFn` together with `@tanstack/cms-core/server` helpers (or the pre-built server functions exported from `@tanstack/cms-core`) to fetch documents in your route's `loader`.

### Using Built-In Server Functions (`getDoc`, `listPublicDocs`)

For quick routes that read a single document (by ID or slug) or list visible documents across collections, you can call `getDoc` and `listPublicDocs` directly in your route `loader`:

```tsx
import { createFileRoute } from '@tanstack/react-router'
import { BlocksView, SiteShell, cmsHead, getDoc, listPublicDocs } from '@tanstack/cms-core'

export const Route = createFileRoute('/landing/$slug')({
  loader: async ({ params }) => {
    const [page, docsByCollection] = await Promise.all([
      getDoc({ data: { collection: 'page', id: params.slug } }),
      listPublicDocs(),
    ])
    return { page, pages: docsByCollection.page ?? [] }
  },
  head: ({ loaderData }) =>
    cmsHead(loaderData?.page, { collection: 'page' }),
  component: LandingPage,
})

function LandingPage() {
  const { page, pages } = Route.useLoaderData()
  const nav = pages.map((p) => ({
    to: '/p/$id',
    params: { id: String(p.slug || p.id) },
    label: String(p.title ?? p.id),
  }))

  if (!page) {
    return (
      <SiteShell nav={nav}>
        <p>Page not found.</p>
      </SiteShell>
    )
  }

  return (
    <SiteShell nav={nav}>
      <h1 className="mb-6 text-4xl font-bold">{String(page.title ?? '')}</h1>
      <BlocksView blocks={Array.isArray(page.blocks) ? page.blocks : []} />
    </SiteShell>
  )
}
```

### Writing Custom Server Functions with `queryDocuments`, `readDocumentBySlug`, `readSingleton`, and `populateRelations`

For filtering, sorting, pagination, relation population, or reading a singleton settings collection (`isSingleton: true`), wrap `@tanstack/cms-core/server` functions in `createServerFn`:

```typescript
import { createServerFn } from '@tanstack/react-start'
import {
  queryDocuments,
  readDocumentBySlug,
  readSingleton,
} from '@tanstack/cms-core/server'

export const getChangelogPageData = createServerFn({ method: 'GET' })
  .inputValidator((data: { category?: string; page?: number }) => data)
  .handler(({ data }) => {
    // 1. Read a singleton collection (e.g. global site settings)
    const settings = readSingleton('settings')

    // 2. Query, filter, sort, paginate, and populate relation fields
    const releases = queryDocuments('post', {
      status: 'published',
      where: data.category ? { category: data.category } : undefined,
      sortBy: '_updatedAt',
      sortDir: 'desc',
      limit: 10,
      offset: ((data.page ?? 1) - 1) * 10,
      populate: true, // Resolves relation fields into target Doc objects (e.g. doc._populated.author)
    })

    return { settings, releases }
  })

export const getArticleBySlug = createServerFn({ method: 'GET' })
  .inputValidator((data: { slug: string; locale?: string }) => data)
  .handler(({ data }) => {
    // Resolves by the collection's configured slugField (or ID fallback) and populates relations
    return readDocumentBySlug('post', data.slug, {
      publishedOnly: true,
      locale: data.locale,
      populate: true,
    })
  })
```

### Relation Population (`populate: true` & `populateRelations`)

When a collection defines a `'relation'` field (single ID or `many: true` array of IDs), passing `{ populate: true }` to `readDocumentBySlug` or `queryDocuments` (or calling `populateRelations(collectionName, doc)` directly) attaches a `_populated` map to the returned document:

```typescript
// Given a 'post' collection with:
//   { name: 'author', label: 'Author', type: 'relation', collection: 'author' }
//   { name: 'relatedPosts', label: 'Related', type: 'relation', collection: 'post', many: true }

const post = readDocumentBySlug('post', 'hello-world', { populate: true })

// post.author -> 'jane-doe' (original ID is preserved)
// post._populated?.author -> { id: 'jane-doe', name: 'Jane Doe', bio: '...' }
// post._populated?.relatedPosts -> [{ id: 'intro', title: 'Intro', ... }]
```

## 3. Rendering Blocks (`<BlocksView />` and `<BlockView />`)

For any collection with a `'blocks'` field, use `<BlocksView />` to render an entire block array or `<BlockView />` to render individual blocks:

```tsx
import { BlocksView, BlockView } from '@tanstack/cms-core'
import type { Block } from '@tanstack/cms-core'

export function ArticleBlocks({ blocks }: { blocks: Array<Block> }) {
  return (
    <BlocksView
      blocks={blocks}
      className="space-y-8"
      emptyFallback={<p className="text-neutral-500">No content blocks yet.</p>}
    />
  )
}
```

Every block in `blocks` is rendered using:
1. Your custom React component if `component` is defined on the matching `BlockType` in `defineCms({ blockTypes })`, or
2. One of the 8 built-in block renderers (`hero`, `richText`, `image`, `cta`, `callout`, `code`, `columns`, `embed`), or
3. `GenericBlockView`, which automatically renders any custom block schema based on its field types.

## 4. Enabling Live On-Page Editing on Custom Routes

Want your custom route to support the same `Ctrl` / `⌥ Option` + click inline visual & AI editor as `/p/$id` and `/post/$id`? Render `<InteractivePageContent />` (for block-based documents) or `<InteractivePostContent />` (for markdown/article documents):

```tsx
import { createFileRoute } from '@tanstack/react-router'
import {
  InteractivePageContent,
  SiteShell,
  cmsHead,
  getDoc,
} from '@tanstack/cms-core'

export const Route = createFileRoute('/solutions/$slug')({
  loader: async ({ params }) => {
    const page = await getDoc({
      data: { collection: 'page', id: params.slug },
    })
    return { page }
  },
  head: ({ loaderData }) =>
    cmsHead(loaderData?.page, { collection: 'page' }),
  component: SolutionPage,
})

function SolutionPage() {
  const { page } = Route.useLoaderData()
  if (!page) return <SiteShell><p>Not found</p></SiteShell>

  return (
    <SiteShell>
      {/* Renders the page title, blocks, and Ctrl/Alt+click inline drawer for admins */}
      <InteractivePageContent page={page} collection="page" />
    </SiteShell>
  )
}
```

When an authenticated admin views `/solutions/$slug` and holds `Ctrl` or `⌥ Option`, every block and field highlights in place. Clicking opens the slide-over editor drawer with AI block rewriting, Gemini image generation, and direct save/propose actions.

## 5. SEO & OpenGraph Metadata (`cmsHead`)

Use `cmsHead(doc, options)` inside any TanStack Router route's `head()` function to generate `<title>`, `<meta name="description">`, OpenGraph (`og:title`, `og:description`, `og:type`, `og: site_name`, `og:image`, `og:url`), Twitter Card (`twitter:card`, `twitter:title`, `twitter:description`, `twitter:image`), canonical `<link rel="canonical">`, and automatic `noindex, nofollow` protection for unpublished drafts:

```tsx
import { createFileRoute } from '@tanstack/react-router'
import { cmsHead, getDoc } from '@tanstack/cms-core'

export const Route = createFileRoute('/blog/$slug')({
  loader: async ({ params }) => ({
    post: await getDoc({ data: { collection: 'post', id: params.slug } }),
  }),
  head: ({ loaderData, params }) =>
    cmsHead(loaderData?.post, {
      collection: 'post',
      type: 'article',
      canonicalUrl: `https://example.com/blog/${params.slug}`,
    }),
})
```

`cmsHead` automatically inspects:
- `collection.titleField` (or `doc.title`) and appends your `theme.name` (`"<Page Title> · <Site Name>"`)
- `doc.excerpt`, `doc.description`, `doc.summary`, or the first block `subheading` for the meta description
- `collection.imageField` (or `hero`, `image`, `coverImage`, `featuredImage`, or first block `image`) for `og:image` and `twitter:image` (`summary_large_image`)
- `doc.published === false` to emit `<meta name="robots" content="noindex, nofollow">` unless `noIndexDrafts: false` is set

## 6. Layouts & Navigation (`SiteShell` and `DocsLayout`)

`@tanstack/cms-core` exports its layout shells so custom routes share the same header, theme CSS variables, auth persona switcher, and admin toolbar links as built-in routes:

- **`<SiteShell nav={navItems} actions={...}>`** — Renders the sticky site header (`theme.name`, `theme.tagline`, navigation links, auth `HeaderControl`, and `Content`/`Review`/`Agent` links for admins), injects `themeCss()`, and wraps children in a themed `<main>` container.
- **`<DocsLayout pages={pages} activeId={page.id}>`** — Renders a 3-column documentation layout inside `SiteShell`: left sidebar ordered by `sidebarOrder` and `sidebarLabel`, center content column, and right-hand `"On this page"` table of contents extracted from block headings and markdown `##` / `###` headings.

## Next Steps

- [Blocks & Rendering](./blocks-and-rendering) - Create custom block types and custom React block components
- [Theming & Layout Variants](./theming-and-variants) - Customize colors, typography, and layout variants
- [On-Page Visual & AI Editor](../agents/on-page-editor) - Deep dive into `InteractivePageContent` and `InteractivePostContent`
