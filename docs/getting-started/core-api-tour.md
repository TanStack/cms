---
title: The Core API, by Task
id: core-api-tour
order: 3
description: "A cookbook tour of the TanStack CMS core APIs: for each job — model content, mount the CMS, read, write, render, customize, react, authenticate, connect agents, search, and swap adapters — here is the API you reach for, in the order you reach for it."
keywords:
  - tanstack cms
  - core api
  - cookbook
  - defineCms
  - defineCollection
  - seams
  - createCmsClient
  - cms-ui-react tools
---

The API reference lists everything TanStack CMS exports, alphabetically, package by package. This page is the opposite cut: **by task**. For each job you actually sit down to do, it names the one or two APIs that do it, shows the shape of the call, and links to the deep documentation.

Read it top to bottom once to get the shape of the system. After that, use it as an index: find your task, follow the link.

Each task also names the **seam** it exercises (see [The Eight Seams](../architecture/seams)). A seam is a boundary where a shortcut on one side silently breaks the other — knowing which seam a task touches tells you which shortcuts not to take.

## 1. Model content — `defineCms`, `defineCollection`, `defineBlock`

You need a content model, then everything else is derived from it. Define each collection once, with `defineCollection()`, and register them all with `defineCms()`:

```ts validate=type
import { defineBlock, defineCms, defineCollection, seoField } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [
    defineCollection({
      name: 'post',
      label: 'Blog posts',
      titleField: 'title',
      publicPrefix: '/post',
      fields: [
        { name: 'title', label: 'Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
        { name: 'body', label: 'Body', type: 'markdown' },
        seoField(),
      ],
    }),
  ],
  blockTypes: [
    defineBlock({
      type: 'hero',
      label: 'Hero',
      fields: [{ name: 'heading', label: 'Heading', type: 'text' }],
    }),
  ],
})
```

Register that config so its types flow everywhere else:

```ts
declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
```

That one definition drives validation (a Zod schema per collection), the admin forms, the public renderer, the HTTP API, the agent tool schemas, and search indexing. The `Register` declaration is what makes document types — `RegisteredDoc<'post'>` — flow into the client and your routes. Never redefine a collection's shape downstream to suit one surface; configure presentation instead.

- **Seam:** S2 — Schema ↔ everything downstream
- **Deep dive:** [Collections & Fields](../schema/collections-and-fields)

> Two styles appear in these docs and both produce the same registered config. `tanstack-cms init` writes collections as plain inline objects to keep the generated file short. The guides use `defineCollection()` / `defineBlock()` because the helpers preserve literal field names and option values, which is what makes `InferDoc` and `RegisteredDoc` precise — prefer them once a collection is shared, reused, or typed on its own.

## 2. Mount the CMS in your app — `init`, `tanstackCms()`, `cmsVirtualRoutes()`

You need the CMS inside a TanStack Start app you already have. The CMS mounts as routes from a package; it does not take over your app:

```bash
npx tanstack-cms init
```

`init` writes `src/cms.config.ts`, adds two things to `vite.config.ts`, and makes your router import the config:

```ts
// vite.config.ts — the two additions
import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'
import { tanstackCms } from '@tanstack/cms-ui-react/vite'

tanstackStart({ router: { virtualRouteConfig: cmsVirtualRoutes() } })
// plugins: [tanstackCms(), /* ... */]
```

Your own routes keep working alongside the CMS routes, and you can replace, drop, or prefix individual CMS routes (`cmsVirtualRoutes({ routes: { agent: false }, adminBasePath: '/admin' })`). Removing the CMS leaves a working app.

- **Seam:** S7 — The non-colonizing boundary (CMS inside a host app)
- **Deep dive:** [Quick Start](./quick-start), [Routes in a Package](../architecture/routes-in-a-package), [Building Pages & Custom Routes](../schema/building-pages)

## 3. Read content — server functions, the store, or the client

You need content in a route, a script, or another app. There are three read paths, and they enforce the same access rules — pick by where your code runs:

**In a TanStack Start app** — one server function per operation, from `@tanstack/cms-api/start`:

```ts validate=type
import { get, list } from '@tanstack/cms-api/start'

const found = await get({ data: { collection: 'post', locator: 'hello-world' } })
const posts = await list({ data: { collection: 'post', limit: 5 } })
```

**Filters, relations, or singletons the operations don't cover** — wrap the store in your own server function. Store reads do not check the caller's session, so pass `publishedOnly: true` for public pages:

```ts
import { queryDocuments, readSingleton } from '@tanstack/cms-core/server'

const settings = await readSingleton('settings', { publishedOnly: true })
const releases = await queryDocuments({ collection: 'post', publishedOnly: true, populate: true })
```

**Outside the app** (another service, a script, a mobile client) — the typed client over the HTTP API:

```ts validate=type
import { createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({ baseUrl: 'https://cms.example.com' })
const { items } = await cms.list({ collection: 'post', limit: 10 })
```

For a live, writable TanStack DB collection backed by a CMS collection, use `createCmsCollectionOptions()` from `@tanstack/cms-client/db` instead of polling the client.

- **Seams:** S5 — API = MCP = Client; S2 — the reads are shaped by the one schema
- **Deep dive:** [Building Pages & Custom Routes](../schema/building-pages#loading-content), [`@tanstack/cms-client`](../api/cms-client), [Data Layer with TanStack DB](../architecture/data-layer)

## 4. Write content — and let governance do its job

You need to create or change a document from code. Use the same operations the admin and the agents use — a collection handle on the client, or the equivalent server functions in-process:

```ts validate=type
import { CmsApiError, createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({
  baseUrl: 'https://cms.example.com',
  getAuthHeader: () => `Bearer ${process.env.CMS_API_KEY}`,
})

try {
  const result = await cms.save({ collection: 'post', id: 'hello-world', doc: { title: 'Hello, world' }, publish: true, expectedRevision: 3 })
  console.log(result.state.changeSet ? 'Sent for review' : 'Published')
} catch (e) {
  if (e instanceof CmsApiError && e.code === 'CONFLICT') console.log('Someone else saved first')
  else throw e
}
```

What happens next is not up to the caller. Changes to a published document become a draft; callers without publish rights are staged into `/review` with a field-by-field diff and an audit trail (`result.staged`); `expectedRevision` gives you optimistic concurrency. There is no supported direct-write path around this — for humans, agents, imports, or your own code.

- **Seam:** S3 — Every write passes governance
- **Deep dive:** [Review Queue & Governance](../agents/review-queue), [`@tanstack/cms-client`](../api/cms-client#collectionname)

## 5. Render pages — `BlocksView`, `SiteShell`, `cmsHead()`

You need to show a document on a public route. Load it (task 3), render its blocks, and let the CMS build the head tags:

```tsx
import { cmsHead } from '@tanstack/cms-core'
import type { Block } from '@tanstack/cms-core'
import { BlocksView, SiteShell } from '@tanstack/cms-ui-react/site'

// in a route: head: ({ loaderData }) => cmsHead(loaderData?.doc, { collection: 'post', jsonLd: true })
export function PostBody({ doc }: { doc: { title?: unknown; blocks?: Array<Block> } }) {
  return (
    <SiteShell>
      <h1>{String(doc.title ?? '')}</h1>
      <BlocksView blocks={doc.blocks ?? []} />
    </SiteShell>
  )
}
```

Themed public rendering is one of three kinds of rendering. Bespoke app shells and generated views share the data layer with it — fetching, caching, actor context — but not its component model (task 6).

- **Seam:** S6 — Rendering is three things
- **Deep dive:** [Building Pages & Custom Routes](../schema/building-pages), [Blocks & Rendering](../schema/blocks-and-rendering)

## 6. Build custom screens — the Headless UI Tools

You need a screen the canned admin doesn't have — a card view, a timeline, a domain-specific form. Do not fork the admin and do not rebuild its editors. The canned admin is itself built from a public tools entry point, and you import the same primitives:

```tsx
import { AdminShell, CommentsPanel, Diff, FieldInput } from '@tanstack/cms-ui-react/tools'
```

`@tanstack/cms-ui-react/tools` exports the field editors (`FieldInput`, `RelationPicker`, `ImageField`), the list building blocks (`CollectionSection`), the review primitives (`Diff`, `CommentsPanel`, `AssigneePanel`), `AdminShell`, `MarkdownEditor`, and more. The pattern is: your route owns the layout and the domain logic; the tools own every field editor and review surface — generated from the same collection definition as the admin's.

If a screen needs a primitive that doesn't exist yet, the primitive belongs in the tools first, and the canned admin adopts it second. A private admin-only component is how this seam breaks.

- **Seam:** S1 — Canned Admin ↔ Headless UI Tools (the dogfood seam)
- **Deep dive:** [Build a Bespoke Domain App](../tutorials/bespoke-app), [`@tanstack/cms-ui-react`](../api/cms-ui-react#headless-ui-tools-tanstackcms-ui-reacttools)

## 7. React to changes — hooks before commit, events after

You need something to happen when content changes. Decide which side of the commit it belongs on:

- **Must be fast, deterministic, and part of the write itself** (normalize, derive a field, enforce an invariant, veto) — a **hook** on the collection. Hooks run inside the write; throwing vetoes it.
- **Can be slow, networked, or allowed to fail** (send mail, call an API, recompute something) — an **event handler**. Handlers run after commit, at-least-once from a durable outbox, so they must be idempotent.

```ts
import { defineCms, defineEventHandler } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: { /* ... */ },
  blockTypes: [],
  eventHandlers: [
    defineEventHandler({
      on: 'document.published',
      collection: 'post',
      run: async ({ event }) => { /* notify, reindex, sync — never undo the publish */ },
    }),
  ],
})
```

Rule of thumb: if it can be slow or fail, it is an event, not a hook.

- **Seam:** S3 — handlers that write still enter through governance
- **Deep dive:** [Events & Hooks](../architecture/events-and-hooks)

## 8. Authenticate people — and keep actors separate

You need sign-in. In development there is nothing to do: with no `auth`, every request is a local admin under `vite dev`, and admin access is disabled in production. To try the built-in roles (`viewer`, `author`, `editor`, `admin`) before wiring a provider, use mock auth:

```ts
import { createMockAuth } from '@tanstack/cms-ui-react'
// defineCms({ auth: createMockAuth(), /* ... */ })
```

For production, pass `auth: { getUser }` backed by your provider and return a session with a CMS role. Custom roles are just more keys: `defineCms({ roles: { 'agent-actor': ['content.read', 'content.write', 'agent.use'] } })`.

One modelling rule matters more than any setting: **actors are not one user.** Staff run the CMS. Site members, store customers, and directory submitters are users of your site, not low-privilege staff — give them their own sessions and no CMS permissions, so admin surfaces fail closed for them. Agents act as named, per-agent actors whose writes are attributable and revocable.

- **Seam:** S4 — Actors are not one "user"
- **Deep dive:** [Authentication & Authorization](../architecture/authentication), [Actor Model & Surface Matrix](../architecture/actors)

## 9. Connect agents — one registry, three surfaces

You need an AI agent (or any external tool) to work with content. You don't build it a special API. Content operations are defined once — the built-ins, plus your own with `defineOp()` in `defineCms({ ops })` — and exposed identically to the in-app content agent (`/agent`), the HTTP MCP server (`/api/mcp`), and in-page WebMCP. Agent writes are governed exactly like human writes (task 4): staged, attributed to a per-agent actor, never self-approved.

AI itself is opt-in and adapter-shaped: pass factories to `defineCms({ ai: { textAdapter, imageAdapter } })`. With no text adapter there is no `/agent` and the AI controls are hidden; the CMS works as a conventional editor.

- **Seams:** S5 — API = MCP = Client; S3 — governance; S4 — per-agent actors
- **Deep dive:** [Connect MCP & WebMCP Agents](../tutorials/mcp-and-webmcp), [Shared Operation Registry](../mcp/operations-registry), [Review Queue & Governance](../agents/review-queue)

## 10. Search content — `@tanstack/search-*`

You need text search with facets. The search packages are optional and work standalone, outside the CMS and outside React:

```ts
import { createMemoryQueryable, createSearchEngine } from '@tanstack/search-core'

const engine = createSearchEngine({ fields, queryable: createMemoryQueryable(documents, fields) })
const result = await engine.search({ text: 'warm strumming', facets: ['vendor', 'material'], limit: 20, offset: 0 })
```

Define a field registry (which fields are `searchable`, which are facets), pick a queryable adapter — in the CMS that is `@tanstack/search-cms`, which builds the registry from your collection definitions and queries the CMS store — and render with `@tanstack/search-headless` state plus `@tanstack/search-ui-react`, or your own components.

- **Seam:** S2 — the registry is generated from the schema, never redefined by hand
- **Deep dive:** [Faceted Search](../tutorials/faceted-search)

## 11. Swap storage or media — adapters

You need a different database or file store. Pass an adapter at the config, globally or per collection — application code doesn't change:

```ts
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import { createLocalMedia } from '@tanstack/cms-core/media'
// defineCms({ storage: createPgliteStorage({ dataDir: '.data/pglite' }), media: createLocalMedia({ dir: '.data/uploads' }), /* ... */ })
```

Embedded Postgres (PGlite) and local disk are the defaults; a Postgres server (`@tanstack/cms-store-postgres`) and S3/R2/MinIO (`@tanstack/cms-media-s3`) ship as optional packages for production. Markdown content can be loaded from the repo with `loadMarkdownDir()` from `@tanstack/cms-api/markdown`. Custom adapters implement the `StorageAdapter` / `MediaAdapter` contracts and can be checked with the exported conformance suites.

- **Seams:** S7 — the host app's database is shared, not replaced; S8 — tenant partitioning applies to stores and indexes alike
- **Deep dive:** [Storage & Persistence](../architecture/storage), [Storage & Media Adapters](../api/adapters)

## 12. Operate it — the CLI

You need to inspect, move, or back up data without opening the admin:

```bash
npx tanstack-cms migrate --status
npx tanstack-cms seed
npx tanstack-cms export --out content.json
npx tanstack-cms import content.json --mode merge
npx tanstack-cms backup --out backups/today
```

- **Deep dive:** [CLI](../api/cli), [Deploying to Production](../deployment/production)

## Where to go next

- Just starting? [Quick Start](./quick-start), then the [Blog tutorial](../tutorials/blog-cms).
- Building something the canned admin can't express? [Build a Bespoke Domain App](../tutorials/bespoke-app).
- No site at all — just the data? [Use TanStack CMS Headlessly](../tutorials/headless).
- Checking a boundary before you build on it? [The Eight Seams](../architecture/seams).
- Looking up an exact signature? The [API reference](../api/cms-core).
