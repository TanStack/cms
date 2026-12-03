---
title: Building Pages & Custom Routes
id: building-pages
order: 3
description: "Render CMS content in TanStack Start: the built-in public routes, loading documents with @tanstack/cms-api/start server functions or cmsAs(cms, ctx) reads from @tanstack/cms-core/server, adding custom routes next to createRoutes(), overriding or dropping package routes, SEO with cmsHead, and moving the admin under a base path."
keywords:
  - tanstack cms
  - building pages
  - custom routes
  - createRoutes
  - BlocksView
  - cmsHead
  - cmsJsonLd
  - get
  - list
  - related
  - getPublicDocument
  - readSingleton
  - cmsAs
  - access context
  - admin basePath
---

TanStack CMS runs inside your TanStack Start app. You can use the public routes it ships, replace any of them, and add your own routes that read CMS content.

## The built-in public routes

`createRoutes(definition)` from `@tanstack/cms-ui-react/virtual-routes` mounts these public routes (the full list, including admin and API routes, is in [Routes & HTTP Endpoints](../api/routes-and-endpoints)):

| Key | Path | Renders |
| --- | --- | --- |
| `index` | `/` | Home page for the theme variant: published documents (`default`), a post grid (`blog`), or the page with slug `/` in the docs layout (`docs`). |
| `page` | `/p/$id` | A document by id or slug, preferring the `page` collection, rendered with its blocks. |
| `post` | `/post/$id` | A document by id or slug, preferring the `post` collection, rendered as an article. |
| `preview` | `/preview/$collection/$id` | A draft, behind a preview token. |
| `sitemap` | `/sitemap.xml` | Published documents of collections that define `path`. |
| `robots` | `/robots.txt` | Allows everything except admin and API paths; links the sitemap. |
| `notFound` | `/$` | Follows the redirects collection, else renders a 404. |

Readers see published documents only. Sessions with `content.read` (viewers and up) also see drafts, with a draft notice, and editors get on-page editing. `/p/$id` and `/post/$id` fall back to the redirects collection when nothing matches, and every page sets its `<head>` with `cmsHead()`.

## Loading content

There are three ways to read content from a route loader. All of them respect drafts, field access rules, and `postRead` hooks.

### 1. The CMS server functions

`@tanstack/cms-api/start` exports one TanStack Start server function per CMS operation. Call them with `{ data }`; they run in-process on the server and over RPC from the client, and resolve the caller's session from the request. The public reads are:

- `get({ data: { collection, id | locator, locale?, populate? } })` → `{ id, collection, doc, relations? } | null`: one document by `id`, or by `locator` (its slug, or the id of a document without one).
- `list({ data: { collection?, where?, sort?, limit?, offset?, cursor?, locale?, populate? } })` → `{ items: Array<{ id, collection, doc, relations? }>, total, nextCursor? }`: one page of documents (`limit` default 100, max 500).
- `resolveRedirect({ data: { path } })` → `{ to, status } | null`.

Visitors read published documents; sessions that may read drafts get the working copy. Both reads populate relations by default (see below); pass `populate: false` for ids only. `get` reads one collection; to look a key up in several, call it once per collection.

```ts validate=type
import { get, list } from '@tanstack/cms-api/start'

export async function loadLanding(slug: string) {
  const [page, posts] = await Promise.all([
    get({ data: { collection: 'page', locator: slug } }),
    list({
      data: {
        collection: 'post',
        sort: { field: 'updatedAt', dir: 'desc' },
        limit: 5,
        populate: false,
      },
    }),
  ])
  return { page, posts: posts.items }
}
```

See [`@tanstack/cms-api`](../api/cms-api#tanstackcms-apistart) for every server function.

### 2. Your own server function over the store

For singletons, full-text search, or anything the built-in operations don't cover, write your own `createServerFn` that reads through `cmsAs(cms, ctx)` from `@tanstack/cms-core/server`. It binds the store's read verbs (`get`, `list`, `search`, `readSingleton`, `populateRelations`, …) to an **access context**: who is reading, and in which mode. Every read returns only what that context may see. Documents it can't read come back as missing, and fields it can't read are removed. All reads are async.

```ts validate=type
import { createServerFn } from '@tanstack/react-start'
import { getCmsAccessContext } from '@tanstack/cms-api/start'
import { cmsAs, publicContext } from '@tanstack/cms-core/server'
import { cms } from './cms.config'

export const getChangelog = createServerFn({ method: 'GET' })
  .validator((data: { category?: string; page?: number }) => data)
  .handler(async ({ data }) => {
    const db = cmsAs(cms, publicContext())
    const settings = await db.readSingleton('settings')
    const releases = await db.list({
      collection: 'post',
      where: data.category ? { category: data.category } : undefined,
      sort: { field: 'publishedDate', dir: 'desc' },
      limit: 10,
      offset: ((data.page ?? 1) - 1) * 10,
    })
    return { settings: settings?.doc ?? null, releases }
  })

export const getArticle = createServerFn({ method: 'GET' })
  .validator((data: { slug: string }) => data)
  .handler(async ({ data }) => {
    // The visitor's own session: editors see the working copy of drafts they may read.
    const db = cmsAs(cms, await getCmsAccessContext({ mode: 'edit' }))
    return db.get({ collection: 'post', locator: data.slug })
  })
```

Pick the context that matches the reader:

- `publicContext()` is an anonymous visitor. It sees published documents and the fields anyone may read.
- `getCmsAccessContext()` from `@tanstack/cms-api/start` reads as the current request's session. It defaults to `live` (published only), and `{ mode: 'edit' }` adds the drafts that session may read. Outside TanStack Start, build it yourself with `accessContext({ session: await resolveSession(request), mode })`.
- `systemContext(reason)` bypasses every access rule. Use it for trusted jobs such as build scripts, sitemaps and imports, never with a visitor's input. The `reason` is required, so each bypass says why it exists.

In `edit` and `preview` mode, `get` returns the working copy, with staged changes overlaid; `list` returns the stored documents.

Each verb also exists in argument form (`getAs(ctx, …)`, `listAs(ctx, …)`, `readSingletonAs(ctx, …)`) for code that passes the context along. `queryDocuments` and `readDocument` (and their `…As` forms) are deprecated and removed in the next alpha; `pnpm codemod read-verbs` moves them onto `get`, `list` and `search`.

`get` and `list` populate relations by default: each result carries `relations`, keyed by relation field path (`author`, `blocks.2.author`), holding the target document (or an array for `many: true`). The stored ids stay in `doc`, and a target the reader can't see is `null`. Read them with `related(result, 'author')` from `@tanstack/cms-core`. Pass `populate: false` for ids only, or a list of paths (`['author']`). `db.populateRelations(collection, doc)` does the same for a document you already have.

### 3. The HTTP client

From another app, a script, or a mobile client, use [`@tanstack/cms-client`](../api/cms-client), which calls the same operations over `/api/cms/v1`:

```ts validate=type
import { createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({ baseUrl: 'https://cms.example.com' })
const { items } = await cms.list({ collection: 'post', limit: 10 })
```

## Adding custom routes

`createRoutes()` produces the whole virtual route tree, so route files in `src/routes` are not discovered on their own. Add your routes with `custom`, using the builders from `@tanstack/virtual-file-routes` (paths are relative to `src/routes`):

```ts validate=type
// vite.config.ts
import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { physical, route } from '@tanstack/virtual-file-routes'
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'
import { definition } from './src/cms.definition'

export default defineConfig({
  plugins: [
    tanstackCms(),
    tailwindcss(),
    tanstackStart({
      router: {
        virtualRouteConfig: createRoutes(definition, {
          custom: [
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
import { get } from '@tanstack/cms-api/start'
import { BlocksView, SiteShell } from '@tanstack/cms-ui-react/site'
import type { Block } from '@tanstack/cms-core'

export const Route = createFileRoute('/blog/$slug')({
  loader: async ({ params }) => {
    const found = await get({
      data: { collection: 'post', locator: params.slug, populate: false },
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

Replace any built-in route with your own file, or leave it out, under its surface (`public`, `admin`, or `api`). Keys are listed in [Routes & HTTP Endpoints](../api/routes-and-endpoints#route-table). A replacement path is relative to `src/routes` (or absolute), and the file must call `createFileRoute` with the same path:

```ts validate=type
import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { definition } from './src/cms.definition'

export const routeConfig = createRoutes(definition, {
  public: { index: './home.tsx', post: './my-post.tsx' },
  admin: { agent: false },
})
```

A surface also takes `false` or a list of keys. `createRoutes(definition, { public: false })` mounts only the admin and API routes, for example when your site has its own public routes, and `admin: ['content', 'edit']` mounts just those two admin routes.

## Moving the admin under a base path

Mount the admin at `/admin/content`, `/admin/edit/…`, and so on by setting the prefix in the definition. `createRoutes(definition)` reads it from there:

```ts
// src/cms.definition.ts
defineCmsDefinition({ collections, admin: { basePath: '/admin' } })
```

Package components build admin links with `adminPath('/content')`, which reads `admin.basePath` (and is typed from it when you register your config). `/robots.txt` disallows the prefix. Public and API routes do not move.

## SEO: `cmsHead()` and `cmsJsonLd()`

`cmsHead(doc, options)` returns `{ meta, links, scripts }` for a route's `head()`:

- `<title>` as `"<title> · <site name>"`, from the collection's `titleField`.
- `description`, from the collection's `summaryField`.
- OpenGraph and Twitter tags, with the image from the collection's `imageField` (default: its first `image` field). Root-relative images become absolute against `canonicalUrl`.

Nothing else stands in: a page built only from blocks has no description or image unless it declares a `summaryField`/`imageField` or fills its `seo` group.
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

## Persistent code-mode pages and reports

CMS also supports interfaces whose component trees, TypeScript data sources,
and button handlers are stored in the database. Enable the feature by adding
its content collection and installing the optional runtime peers:

```sh
pnpm add @tanstack/ai@^0.64.1 @tanstack/ai-code-mode@0.4.20 @tanstack/ai-isolate-quickjs@0.3.1
```

```ts validate=type
import { defineCms, defineInterfaceCollection } from '@tanstack/cms-core'
import { quickjsInterfaceRuntime } from '@tanstack/cms-core/interfaces-quickjs'

export const cms = defineCms({
  collections: [defineInterfaceCollection()],
  interfaces: {
    collection: 'interfaces',
    runtime: quickjsInterfaceRuntime(),
  },
  blockTypes: [],
})
```

Mount the shared builder in an authenticated admin route and the viewer in a
route for published pages or reports. Base does this at `/interfaces`,
`/p/$page`, and `/r/$report`.

```tsx validate=type
import { InterfaceBuilder, InterfaceView } from '@tanstack/cms-ui-react'

export function PageBuilder() {
  return <InterfaceBuilder />
}

export function RecipePage({ id }: { id: string }) {
  return <InterfaceView id={id} kind="page" />
}
```

An unscoped administrator can describe an interface, preview it, request
changes, and submit it for review. The builder uses the configured
`ai.textAdapter` and code mode to produce and test a definition. Collection
templates and the JSON definition editor also work without an AI key.
Approval publishes the staged definition; rejected changes leave the live
interface intact. Existing CMS revisions can restore an earlier definition.

### Definitions and saved code

`interfaceDefinitionSchema` validates a versioned, JSON-compatible definition:

```ts validate=type
import { interfaceDefinitionSchema } from '@tanstack/cms-core'

export const definition = interfaceDefinitionSchema.parse({
  version: 1,
  initialState: {},
  rootIds: ['total'],
  nodes: [{
    id: 'total',
    type: 'metric',
    props: { label: 'Recipes' },
    dataSource: `
      const data = await cms_query({ collection: 'recipes', limit: 1 })
      return { value: data.total }
    `,
  }],
})
```

Components include stack, grid, card, text, Markdown, metric, table, bar chart,
input, select, and button. IDs are unique; every node belongs to one root tree.
Definitions allow up to 100 nodes, 12 levels, and 256 KB. Data-source and handler
code is limited to 16 KB per component.

Data sources return component props. They receive `state` and may call
`cms_query({ collection, where?, sort?, limit?, offset? })`, which returns
`{ items, total }`. Queries enforce the caller's collection, document, and field
access, including filter and sort restrictions. Record data belongs in data
sources so the saved interface uses current data when opened.

Inputs and selects use a `stateKey`. A table with `selectionKey` writes its
selected record ID into state. State changes rerun the sources. A button's
`handlers.onPress` receives `state` and `event` and returns
`{ state?: object, message?: string }`.

Handlers may call
`cms_stage_update({ collection, id, patch, expectedRevision, expectedPendingVersion? })`.
This proposes one record update per action for human approval. It requires
content write permission and defaults the expected pending version to zero,
so it cannot silently replace an existing proposal. Data-source refreshes have
no write binding; draft previews simulate button proposals without saving them.

Saved code runs server-side in fresh QuickJS isolates with a two-second timeout
and 32 MB memory limit per component. A render permits 30 queries and 2,000
returned rows, with a 15-second render budget. There is no filesystem, network,
DOM, React evaluation, or direct storage binding. Opening a published interface,
refreshing it, or pressing a saved button does not call a model.

### Live reports and snapshots

Pages use live mode. Reports may use live mode or a saved snapshot. Live views
refresh on state changes and on demand. Each component subscribes to the
collections its data source actually queries. The viewer debounces CMS events
and reruns only affected components. Reconnecting or publishing a new interface
revision triggers a full read, with a 30-second fallback read to recover missed
events and recheck authorization. Subscriptions use the existing authenticated
SSE endpoint; the event bus is local to one server process.

Snapshot results and source evidence live in private database metadata, with
an immutable reference in the versioned content document. They are captured
when submitted for review. Approval publishes that captured result. Submit a
new revision to capture current data. Snapshots survive full database backups
and revision restores; a document-only export does not include their metadata.

Reading a snapshot rechecks source collection, document, and field access.
A snapshot created with broader field access is refused for a restricted
viewer. Collections with per-document read predicates require live mode,
because a saved aggregate cannot prove the viewer's current visibility.
Ordinary document and revision APIs expose the reference, not the snapshot
payload.

### Scheduled snapshots

Administrators can enable **Schedule snapshot refreshes** on a snapshot report,
choose hourly, daily, weekly, or custom five-field UTC cron timing, and submit
it for review. Approving the schedule authorizes automatic publication of new
snapshot revisions from that approved definition. Runs execute saved sources
without calling a model or allowing source code to write records.

Applications opt in to a current-access resolver and the shared handlers:

```ts validate=type
import { defineCms, defineInterfaceCollection, interfaceScheduleHandlers } from '@tanstack/cms-core'
import type { CmsSession } from '@tanstack/cms-core'
import { quickjsInterfaceRuntime } from '@tanstack/cms-core/interfaces-quickjs'
import { handleInterfaceScheduleEvent } from '@tanstack/cms-core/server'

export function scheduledCms(resolveCurrentAdmin: (userId: string) => Promise<CmsSession | null>) {
  return defineCms({
    collections: [defineInterfaceCollection()],
    blockTypes: [],
    interfaces: {
      collection: 'interfaces',
      runtime: quickjsInterfaceRuntime(),
      scheduleSession: resolveCurrentAdmin,
    },
    eventHandlers: interfaceScheduleHandlers('interfaces', handleInterfaceScheduleEvent),
  })
}
```

Keep the resolver and handler callback server-only in framework applications.
The resolver must load the owner's current account and role, returning null for
a disabled, missing, or expired account. Each run requires that owner to remain
an unscoped administrator and rechecks source access. Never save a session or
privileged token with a schedule.

The CMS dispatcher runs a shared minutely tick. Base starts its worker on server
boot and reloads the DB schema registry before dispatch, so schedules run even
when nobody has a browser open. After downtime, missed runs coalesce into one
current snapshot. A receipt commits with each snapshot revision, preventing a
retry from publishing that run twice.

The builder shows the next run, last successful revision, and latest error.
**Pause schedule** and **Resume schedule** take effect immediately and are
audited. **Run approved snapshot now** refreshes the approved definition; it
preserves pending edits. Any pending report edits defer refreshes until review
finishes. Permission failures also wait for access to be restored. Execution
failures preserve the last good snapshot, retry with increasing delays, and
pause the schedule after five failures. A revised definition clears a failure
pause; an administrator's pause stays in place. Full backups preserve schedule
status as well as snapshots.

## Next steps

- [Blocks & Rendering](./blocks-and-rendering) — custom block renderers.
- [Theming & Layout Variants](./theming-and-variants) — colors, fonts, and layout variants.
- [Routes & HTTP Endpoints](../api/routes-and-endpoints) — every route key and API endpoint.
