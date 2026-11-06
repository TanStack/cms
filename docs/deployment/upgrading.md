---
title: Upgrading & Versioning
id: upgrading
order: 2
description: "Breaking changes between TanStack CMS 0.x and 1.0, how to upgrade an existing app, and the semantic versioning and support policy for the 1.x line."
keywords:
  - tanstack cms
  - upgrade
  - migration guide
  - breaking changes
  - semver
  - support policy
---

This page lists every change you need to make to move an app from the 0.x
releases to 1.0, followed by the versioning policy that applies from 1.0 on.

## Upgrading from 0.x to 1.0

Update every `@tanstack/cms-*` package together; they are released as one
version.

```bash
pnpm add @tanstack/cms-core@latest @tanstack/cms-api@latest @tanstack/cms-ui-react@latest
```

Your existing data upgrades itself. On first start, the store runs its
migrations on `<dataDir>/cms.db`. If you still have a legacy
`<dataDir>/cms.json` and no `cms.db`, it is imported once. Take a copy of
`.data/` before upgrading anyway.

### 1. Production now requires `auth`

0.x treated every request as an admin when no `auth` was configured. In 1.0
that only happens when `NODE_ENV` is `development` or `test`, or with
`dev: true`. An unset `NODE_ENV` counts as production. A production build without `auth` has no admin access and logs a
warning. Add `auth.getUser` (see
[Authentication & Authorization](../architecture/authentication.md)) or, for a
demo deployment only, set `dev: true`.

The same applies to MCP: `/api/mcp` requires a CMS API key, a signed-in session
with `agent.use`, or `CMS_MCP_API_KEY`.

### 2. Roles and permissions replace admin/editor checks

Users carry a `role`: `viewer`, `author`, `editor`, `admin`, or a custom role
from `defineCms({ roles })`. `requireAdmin` and `requireEditor` still exist, but
new code should check permissions:

```ts
import {
  assertCollectionAccess,
  requirePermission,
} from '@tanstack/cms-core/server'

export async function onPublish(request: Request) {
  const session = await requirePermission('content.publish', request)
  assertCollectionAccess(session, 'post', 'publish')
}
```

Authors' saves are now staged in the review queue rather than committed.

### 3. Virtual routes moved and the Vite plugin is required

```diff
-import { cmsVirtualRoutes } from '@tanstack/cms-core/virtual-routes'
+import { createRoutes } from '@tanstack/cms-ui-react/virtual-routes'
+import { tanstackCms } from '@tanstack/cms-ui-react/vite'
+import { definition } from './src/cms.definition'

 export default defineConfig({
   plugins: [
+    tanstackCms(),
     tailwindcss(),
-    tanstackStart({ router: { virtualRouteConfig: cmsVirtualRoutes() } }),
+    tanstackStart({ router: { virtualRouteConfig: createRoutes(definition) } }),
     nitro(),
     viteReact(),
   ],
 })
```

The route builder is `createRoutes(definition, spec?)` from
`@tanstack/cms-ui-react/virtual-routes` (see [section 21](#21-createroutes-replaces-cmsvirtualroutes)),
and `definition` comes from `src/cms.definition.ts` (see
[section 20](#20-the-content-model-moves-to-cmsdefinitionts)). `tanstackCms()`
keeps the CMS packages out of SSR externals and dependency pre-bundling, which
the published packages need. Regenerate `routeTree.gen.ts` after upgrading
(start the dev server once).

### 4. The HTTP API is versioned

| 0.x | 1.0 |
| --- | --- |
| `GET /api/ops` | `GET /api/cms/v1` (catalog) |
| `POST /api/ops/:name` | `POST /api/cms/v1/ops/:name` |
| (none) | `GET /api/cms/v1/openapi.json` |

Read operations also accept `GET /api/cms/v1/ops/:name?input=<json>`. Replace
hand-written fetch calls with `createCmsClient` from `@tanstack/cms-client`.

Errors have a stable shape and HTTP status:

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "…", "details": {} } }
```

Codes come from `CMS_ERROR_CODES` (`BAD_REQUEST`, `VALIDATION_FAILED`,
`UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `METHOD_NOT_ALLOWED`, `CONFLICT`,
`RATE_LIMITED`, `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`, `NOT_CONFIGURED`,
`INTERNAL`). Server code can throw `CmsError` and test with `isCmsError`.

### 5. Store reads are async and paginated

`getStore()` and `listDocs()` are gone, because they loaded the whole store
into memory. Use the query functions from `@tanstack/cms-core/server`, with
the access context to read as (see [step 25](#25-reads-take-an-access-context)):

| 0.x | 1.0 |
| --- | --- |
| `getStore().documents.post` | `listAs(ctx, { collection: 'post', where, sort, limit, cursor })` |
| `listDocs('post')` | `queryDocumentSummariesAs(ctx, { collection: 'post', status, search, limit, offset })` |
| `getStore().documents.post[id]` | `getAs(ctx, { collection: 'post', id })` |
| find by slug in one collection | `getAs(publicContext(), { collection: 'post', locator: slug })` |
| find by slug across collections | `getAs` per collection, by `id` then by `locator` (see [step 31](#31-the-deprecated-verbs-are-removed)) |

All of them return promises, and the list queries return a page plus a
`total`. `getAs` and `listAs` resolve to `{ id, collection, doc, relations }`
results, so read the document from `.doc`.

### 6. AI adapters are passed in

0.x picked Claude and Gemini models itself when `ANTHROPIC_API_KEY` or
`GEMINI_API_KEY` was set. 1.0 has no built-in provider. Pass
`@tanstack/ai` adapters, and read keys inside the factory:

```ts
import { defineCms } from '@tanstack/cms-core'
import { anthropicText } from '@tanstack/ai-anthropic'
import { collections, blockTypes } from './schema'

export const cms = defineCms({
  collections,
  blockTypes,
  ai: {
    textAdapter: () => {
      if (!process.env.ANTHROPIC_API_KEY) return null
      return anthropicText('claude-sonnet-4-6')
    },
  },
})
```

Without an adapter, the AI UI is hidden and AI operations return
`NOT_CONFIGURED`.

### 7. On-page editor and WebMCP export names

`WebMcpBadge` (from `@tanstack/cms-ui-react`) and `InteractiveDocument`,
`InteractivePageContent`, and `InteractivePostContent` (from
`@tanstack/cms-ui-react/site`, see section 10) keep their 0.x names. Each is
also exported with an `unstable_` prefix (`unstable_WebMcpBadge`, …) for code
written against the pre-1.0 previews; the two names are the same component.
The on-page editor is covered by semver; WebMCP is still experimental (see
[Versioning policy](#versioning-policy)).

### 8. Storage and media are pluggable

Nothing changes if you keep the defaults (`<dataDir>/cms.db` and
`<dataDir>/uploads`). `dataDir` now also defaults from `$CMS_DATA_DIR`. To move
to Turso or S3/R2, see [Deploying to Production](./production.md); use
`tanstack-cms export` and `tanstack-cms import` to move content between stores.

### 9. Published documents keep a draft

Saving a published document now stores a draft and leaves the live version in
place until "Publish changes". Code that called `saveDoc` expecting the live
page to change immediately should pass `publish: true`. Saves can also pass
`expectedRevision` and get `CONFLICT` when someone else saved first.

### 10. Site components moved to `@tanstack/cms-ui-react/site`

`SiteShell`, `DocsLayout`, `BlocksView`, `BlockView`, and the on-page editor
(`InteractiveDocument`, `InteractivePageContent`, `InteractivePostContent`) are
no longer exported from the package root, so importing `createMockAuth` into
`cms.config.ts` no longer loads the public site:

```ts
// before
import { BlocksView, SiteShell } from '@tanstack/cms-ui-react'
// after
import { BlocksView, SiteShell } from '@tanstack/cms-ui-react/site'
```

### 11. No behavior is keyed on collection names

- **JSON-LD and `og:type`.** These used to switch on a collection named `post`. Set `schemaType: 'BlogPosting'` (or `'Article'`, …) on the collection instead. Without it, documents are a `WebPage` with `og:type` `website`.
- **The "View" link.** The admin's "View page" and "View post" links are replaced by one "View on site" link, which appears for any collection that defines `path`.
- **The on-page editor, starter home page, and `cmsHead`.** These read the collection's declared roles: `titleField`, `bylineField`, `summaryField`, `imageField`, `bodyField`, and `dateField`. Nothing is guessed from field names (`author`, `excerpt`, `hero`, `publishedDate`, …) or from the first block. Declare the roles; `pnpm codemod explicit-roles <path-to-your-app>` (from a TanStack CMS checkout) sets them to what the old fallbacks picked.

### 12. AI, MCP, and Start are optional peers

Install only the packages for the features you use:

- `@tanstack/ai` for AI features and the content agent.
- `@tanstack/ai-mcp` for `/api/mcp`.
- `@modelcontextprotocol/sdk` and `@mcp-b/transports` for the WebMCP badge.

`@tanstack/cms-api` no longer imports TanStack Start outside `/start`. If a package is missing, the features that need it fail with `NOT_CONFIGURED`, and the message names the package.

`cmsTools(actor)` now returns a promise:

```ts
// before
chat({ adapter, tools: cmsTools('my-agent'), messages })
// after
chat({ adapter, tools: await cmsTools('my-agent'), messages })
```

### 13. Content migrations

Collections can declare `migrations: [{ version, up(doc) }]` to reshape stored documents after a schema change. Documents are stamped with `_contentVersion`, upgraded on read, and rewritten by `tanstack-cms migrate` (now also `--dry-run`). Collections without `migrations` are unaffected. See [Content migrations](../schema/collections-and-fields#content-migrations).

### 14. The event stream requires `content.read`

`GET /api/cms/v1/events` used to be open to anyone and streamed changes to drafts. It now needs a session with `content.read`, drops events for collections and documents the session can't read, and caps open streams (`security.eventStreams`). With `createCmsCollectionOptions({ live: true })`, pass credentials through `createCmsClient({ getAuthHeader })` or a cookie. See [Event stream](../api/routes-and-endpoints#event-stream).

### 15. Field access reaches nested fields and sees the document

`access` on `group` and `array` sub-fields is now enforced. Before, it was ignored. Field rule predicates now receive `doc`: the returned document for `read`, and the stored document for `write`. A predicate that assumed `doc` was always `undefined` should be checked.

### 16. Tighter defaults for implicit admin and the shared MCP key

- With no `auth`, the implicit local admin now requires `NODE_ENV=development` or `test` (or `dev: true`). A server started without `NODE_ENV` used to count as development; it no longer does.
- The shared MCP key (`mcp.apiKey` / `CMS_MCP_API_KEY`) acts as an `author` instead of an admin. Set `mcp: { apiKeyRole: 'admin' }` to keep the old behavior, or better, switch to per-client API keys.
- Built-in operations describe their results in the OpenAPI document, which now also lists `/api/media`, `/api/media/{name}`, `/api/mcp`, `/api/cms/v1/events`, `/sitemap.xml`, and `/robots.txt`. App ops can do the same with `defineOp({ output })`.

### 17. One content event bus

`lifecycle.on` and `subscribeCmsEvents` are replaced by `onCmsEvent`, which receives one `CmsEvent` (`{ event, collection, id, actor, at, doc? }`) for every change. Webhooks and the SSE endpoint consume the same events.

```ts
// before
lifecycle.on((event, { collection, id }) => purge(event, collection, id))
// after
onCmsEvent(({ event, collection, id }) => purge(event, collection, id))
```

### 18. Plugins

New: `definePlugin({ definition, runtime })` bundles collections, admin nav links, and routes (the `definition`, built with `definePluginDefinition`) with block types, field types, ops, event handlers, and an `onEvent` hook (the `runtime`). Nothing changes for apps that don't use it. A plugin written in the flat 0.x alpha form, `definePlugin({ name, collections, ops, … })`, now throws; `pnpm codemod definition-split <path-to-your-app>`, run from a TanStack CMS checkout, splits it:

```ts
// before
definePlugin({ name: 'analytics', collections: [pageview], ops: [topPages] })
// after
definePlugin({
  definition: definePluginDefinition({ name: 'analytics', collections: [pageview] }),
  runtime: { ops: [topPages] },
})
```

`@tanstack/cms-core/definition` exports `definePluginDefinition` instead of `definePlugin`. See [Plugins](../api/cms-core#plugins).

### 19. Request hardening

- **CSRF exemption.** Only requests that carry a CMS API key (`tscms_…`) or the shared MCP key skip the origin check. Before, any `Authorization` header did, even on cookie-authenticated requests.
- **`X-Forwarded-Host`.** The origin check ignores it unless `security.trustForwardedHost: true`. Set that if your proxy rewrites `Host` and same-origin admin saves start failing with `FORBIDDEN`.
- **Client IP.** Rate limits still read `X-Forwarded-For` and friends; set `security.clientIp` when your edge doesn't overwrite them.
- **Image transforms.** `?q=` snaps to 30, 50, 65, 80, 90, or 100, and uncached transforms count against a new `transform` rate limit (120 per minute).
- **Caching.** Operation responses send `Cache-Control: private, no-store`.
- **Unique fields.** SQL stores enforce `unique: true` with database indexes. `tanstack-cms migrate` fails if existing documents already share a value; fix them and rerun.
- **Redirects.** `redirect.to` must be a site path (`/…`) or an `http(s)` URL; other stored values are ignored.

### 20. The content model moves to `cms.definition.ts`

Optional, and recommended. `defineCms(config)` with one config keeps working. The recommended shape splits it: `src/cms.definition.ts` holds `defineCmsDefinition({ collections, admin, plugins })` and imports only `@tanstack/cms-core/definition`, so `vite.config.ts` and client code can load it. `src/cms.config.ts` calls `defineCms(definition, runtime)` with everything else. In the runtime config, `collections` is an object keyed by collection name that attaches the server-bound `hooks`, `access`, and `storage` to the definition's collections. `Register` points at the definition: `cms: typeof definition`.

`pnpm codemod definition-split <path-to-your-app>`, run from a TanStack CMS checkout, writes `cms.definition.ts` next to each `cms.config.ts` and rewrites the config. It leaves hooks and access on the collections; move any that import server code into the runtime `collections` by hand. `tanstack-cms init` scaffolds both files. See [`defineCmsDefinition()`](../api/cms-core#the-cms-definition-definecmsdefinition).

### 21. `createRoutes` replaces `cmsVirtualRoutes`

`cmsVirtualRoutes(options)` is removed. `createRoutes(definition, spec?)` takes the app's definition and reads the admin base path and plugin routes from it, so they're set once instead of in both the definition and `vite.config.ts`. The spec names routes by surface (`public`, `admin`, `api`), and each surface takes `true`, `false`, a list of route keys, or an object that drops (`false`) or replaces (a file path) single keys. A surface you leave out is mounted.

| `cmsVirtualRoutes` option | `createRoutes` |
| --- | --- |
| `include: { public: false }` | `public: false` |
| `routes: { post: './post.tsx', agent: false }` | `public: { post: './post.tsx' }, admin: { agent: false }` |
| `adminBasePath: '/admin'` | `defineCmsDefinition({ admin: { basePath: '/admin' } })` |
| `plugins: [analytics]` | `defineCmsDefinition({ plugins: [analytics] })` |
| `children: [...]` | `custom: [...]` |
| `rootFile` | `rootFile` |
| `routesDirectory`, `generatedDirectory` | `tanstackCms({ routesDirectory, generatedDirectory })` |
| type `CmsVirtualRoutesOptions` | type `CreateRoutesSpec` |

```ts
// before
cmsVirtualRoutes({
  adminBasePath: '/admin',
  include: { public: false },
  routes: { agent: false },
  children: [route('/pricing', 'pricing.tsx')],
})
// after
createRoutes(definition, {
  public: false,
  admin: { agent: false },
  custom: [route('/pricing', 'pricing.tsx')],
})
```

`pnpm codemod create-routes <path-to-your-app>`, run from a TanStack CMS checkout, rewrites the calls and imports in `vite.config.ts` and Markdown code blocks, and adds `import { definition } from './src/cms.definition'`. It warns where you have to finish by hand: an `adminBasePath` or `plugins` value has to be in the definition, and options it can't read statically are left for you. Run `pnpm codemod definition-split` first if the app has no `cms.definition.ts`. A leftover old option throws with its replacement in the message.

`tanstackCms()` has to come before `tanstackStart()` in `plugins`, because `createRoutes()` reads its `routesDirectory` and `generatedDirectory` when Start loads the router config. The route keys (`CmsRouteKey`, and `CMS_ROUTE_KEYS` from `@tanstack/cms-core/definition`) are stable public API.

### 22. Block renderers move out of `blockTypes`

`BlockType.component` is removed, so block types are data only and the config never imports React. `defineBlock`, `defineCms`, and plugins throw when a block type still has a `component`. Move each component into a renderers module and name its path in `createRoutes`; the CMS's own routes (public pages, preview, on-page editor) render with it. In your own routes, pass the same object to `BlocksView`, `BlockView`, or `InteractiveDocument` as `renderers`.

```tsx
// before: src/cms.config.ts
defineBlock({ type: 'quote', label: 'Quote', fields, component: Quote })

// after: src/cms.config.ts
defineBlock({ type: 'quote', label: 'Quote', fields })

// after: src/cms.renderers.tsx
import { defineRenderers } from '@tanstack/cms-ui-react/site'
export const renderers = defineRenderers({ blocks: { quote: Quote } })

// after: vite.config.ts (a path, relative to src/routes)
createRoutes(definition, { renderers: '../cms.renderers.tsx' })
```

There's no codemod: the components usually sit inline in the config and need their imports moved with them. The built-in renderers (`hero`, `richText`, …) are unchanged, and a `renderers.blocks` entry with the same `_type` replaces one. See [Custom block renderers](../schema/blocks-and-rendering#custom-block-renderers).

### 23. Field inputs and cells move out of the config

Field components move to the same renderers module. `Field.input` is now a string, the name of an input in `defineRenderers({ inputs })`. `defineFieldType` no longer takes `input` or `cell`; they go under `defineRenderers({ fieldTypes: { <type>: { input, cell } } })`. `defineCollection`, `defineBlock`, `defineFieldType`, `defineCms`, and plugins throw on the old forms, naming the replacement.

```tsx
// before
defineFieldType({ name: 'rating', schema, input: RatingInput, cell: RatingCell })
{ name: 'sku', label: 'SKU', type: 'text', input: SkuInput }

// after: the config
defineFieldType({ name: 'rating', schema })
{ name: 'sku', label: 'SKU', type: 'text', input: 'sku' }

// after: src/cms.renderers.tsx
export const renderers = defineRenderers({
  fieldTypes: { rating: { input: RatingInput, cell: RatingCell } },
  inputs: { sku: SkuInput },
})
```

The admin routes use the module named in `createRoutes(definition, { renderers })`. A bespoke admin passes the same object to `FieldInput`, `CollectionSection`, and `columnFields(collection, session, renderers)`. A custom field type is offered as a list column only when a cell is bound for it, as before. See [Custom inputs and cells](../schema/collections-and-fields#custom-inputs-and-cells).

### 24. Content events, pending changes and scheduling

- **One event vocabulary.** The bus (`onCmsEvent`, plugin `onEvent`), webhooks and the event stream use the durable event names: `document.created` or `document.updated` on every commit, `document.published` only when a document goes from unpublished to published, `document.unpublished`, and `document.deleted`. Payloads, `x-cms-event` and the stream's `event` carry the new name. A save of a live document is `document.updated`; it no longer fires `publish`.
  - The short names (`publish`, `unpublish`, `delete`, `change`, `update`) were deprecated aliases in this release and are now removed; see [step 31](#31-the-deprecated-verbs-are-removed).
  - Default webhooks (no `events`) still fire for what a public site shows changing: publishes, unpublishes, deletes, and updates of a live document.
  - Code that compares `event.event` with a short name, and webhook receivers that read `payload.event` or `x-cms-event`, must switch to the new names:

  ```ts
  // before
  onCmsEvent(({ event, collection, id }) => {
    if (event === 'publish' || event === 'unpublish') purge(collection, id)
  })
  // after
  onCmsEvent(
    ['document.published', 'document.updated', 'document.unpublished', 'document.deleted'],
    ({ collection, id }) => purge(collection, id),
  )
  ```

- **One source per pending change.** While an agent proposal, an author's save or a publisher's draft is open, a write through another of those doors fails with `CONFLICT` (`details: { pendingId, source }`) instead of taking it over. Resolve the open change first.
- **Commits update open proposals.** A commit that changes other fields moves an open proposal onto the new revision; one that changes the same field invalidates it (audited `discarded` with reason `stale`, and a `review.discarded` event). Approving such a proposal no longer returns `CONFLICT`.
- **Scheduling a published document** schedules its open draft or proposal and keeps the live version up, instead of unpublishing it until `publishAt`. With nothing pending it fails with `BAD_REQUEST`.
- **Storage.** Migrations add change-set workflow and schedule columns and audit transition columns (SQLite/libsql v16, Postgres v8); run `tanstack-cms migrate`. Custom `StorageAdapter`s should persist the new `PendingRecord` (`workflow`, `publishAt`) and `AuditRecord` (`changeSet`, `from`, `to`, `effects`, `reason`) fields and may implement `findDuePendingPublish`.

### 25. Reads take an access context

Every read says who is reading: `publicContext()` for a visitor,
`getCmsAccessContext()` (TanStack Start) or `accessContext({ session })` for
the request's user, and `systemContext(reason)` for trusted jobs. Read with
`cmsAs(cms, ctx)` or the `…As(ctx, …)` functions. See
[Access contexts](../api/cms-core-server#access-contexts).

- **The plain read functions fail closed.** `queryDocuments`, `readDocument`,
  `readDocumentBySlug`, `findDocumentBySlug`, `readSingleton`,
  `populateRelations`, `listDocuments`, `queryDocumentSummaries`,
  `groupDocuments`, `findReferences`, `listTranslations`, `listRevisions` and
  `readDocumentWithPending` are deprecated and read as `publicContext()`:
  published documents only, redacted for an anonymous visitor. They used to
  read everything, drafts included.
- **Their `session`, `publishedOnly` and `publicRead` options are gone**, as
  are the same options on `createCmsSearch` (pass `access`).
- **No ambient session.** `runWithSession` and `currentSession` are removed.
  `runOp(name, input, actor, access)` and `cmsMcp.fetch(request, access)`
  require a context, and `cmsTools` refuses a call without one. `afterChange`
  and `afterDelete` hooks receive the writer's `session`; `postRead` hooks
  receive `access`. `createApiKey`, `revokeApiKey` and `recordAdminAudit`
  take the acting `session` as an option.
- **`search_documents`** takes `mode` (`live`, `preview`, `edit`) instead of
  `publishedOnly`. A mode wider than the caller's is ignored.
- **Fixed leaks.** Slug reads check access on the matched document, populated
  relations follow the reading context (including `publicRead`), and a
  preview token's document is redacted as for an anonymous visitor.

Run the codemod, then review each `systemContext` it adds:

```bash
pnpm codemod access-context
```

It rewrites the calls to the `…As` form. A call that passed a `session`
becomes `accessContext({ session, mode })`, `publishedOnly: true` becomes
`publicContext()`, and an unscoped read becomes
`systemContext('access-context codemod: was an unscoped read')` with a
warning. Replace that reason with a real one, or with the visitor's context
where the read serves the public.

### 26. One read vocabulary: `get` and `list`

`get` and `list` are the canonical reads, with one bag each at every layer:
`cmsAs(cms, ctx).get/list` (or `getAs`/`listAs`) on the server, the `get`
and `list` operations over HTTP and Start, `client.get/list`, and the agent
tools `get_document` and `list_documents`. See
[`getAs` and `listAs`](../api/cms-core-server#getasctx-options-and-listasctx-options).

```ts
const post = await cmsAs(cms, ctx).get({ collection: 'post', locator: 'hello' })
const { items, nextCursor } = await cmsAs(cms, ctx).list({ collection: 'post', limit: 20 })
```

The older verbs were deprecated in this release. Most are now removed, and
`queryDocumentsAs`, `readDocumentAs` and `getPublicDocument` are removed in
the next alpha; see [step 31](#31-the-deprecated-verbs-are-removed). The
starters, examples and docs read with `get` and `list`.

`pnpm codemod read-verbs` rewrites `queryDocumentsAs`, `readDocumentAs` and
`readDocumentBySlugAs` (their `cmsAs` methods, and the deprecated forms without
a context) to `listAs` and `getAs`. A slug read becomes `get` by `id`, then
by `locator` when that is `null`, the same id-first lookup. It pins
`populate: false` so results keep their relation ids, and leaves a
`TODO(read-verbs)` comment where the result can still differ:

- `list` returns at most 100 items unless `limit` is set. The older verb
  returned every match. Page with `nextCursor`.
- `list` items are `{ id, collection, doc, relations? }`, without `title` or
  `published`.
- In a `preview` or `edit` context, `get` returns the working copy, with staged
  changes overlaid. `readDocumentAs` returns the committed row. A read that
  feeds `commitDocument` or `stageWrite` reads with `get({ staged: false })`
  (see [step 27](#27-one-write-vocabulary-save-and-act)).
- A slug read whose key isn't a plain name, member or literal (or that isn't
  awaited) becomes one `locator` read, which isn't sure to find a slugged
  document by its id.

It leaves full-text `query` reads (use `searchAs`) and multi-collection
`collections` reads as they are, with a warning. `findDocumentBySlugAs` (a
cross-collection lookup) is removed; the codemod warns on it, and
[step 31](#31-the-deprecated-verbs-are-removed) has the recipe.

- **`list_documents` is the canonical `list`.** It takes the `list` bag
  (`where`, `sort`, `cursor` and `populate` are new; `limit` defaults to 100)
  and returns `{ items: [{ id, collection, doc }], total, nextCursor? }`
  instead of an array of summaries. Staged creates are no longer listed;
  `get_document` still reads them.
- **`read_document` is deprecated** in favour of `get_document`, which takes
  `id` or `locator` and returns `{ id, collection, doc }` or `null`.
  `read_document` still returns the bare document and is removed in the next
  alpha.
- **`get` and `list` are reserved operation names**: an app op with either
  name now fails as a duplicate.

### 27. One write vocabulary: `save` and `act`

`save` and `act` are the canonical writes, rooted in the operations registry
beside `get` and `list`: `cmsAs(cms, ctx).save/act` (or `saveAs`/`actAs`) on
the server, the `save` and `act` operations over HTTP and Start,
`client.save/act`, and the agent tool `save_document`. Every write is an
action of the collection's document state strategy, and both return
`{ id, collection, doc, state, availableActions }`. See
[`saveAs` and `actAs`](../api/cms-core-server#saveasctx-options-and-actasctx-options).

```ts
const { doc, state } = await cmsAs(cms, ctx).save({
  collection: 'post',
  id: 'hello',
  doc: { title: 'Hello again' }, // only the fields to change
  expectedRevision: 3,
})
```

The older writes were deprecated in this release and are now removed (see
[step 31](#31-the-deprecated-verbs-are-removed)):

- **`saveDoc`, `createDoc` and `actOnChange`** give way to `save`, `save`
  with `create: true`, and `act`, as do `client.collection(name).save/create`.
- **`create_document` and `update_document`** give way to `save_document`,
  which takes only the changed fields and returns the document's state.
- **`save`, `act` and `save_document` are reserved operation names**: an app
  op with one of these names now fails as a duplicate.

A read that feeds a write (a read-modify-write, or a check for an existing
document before a create) must see the committed document, not the working
copy. `get` takes `staged: false` for that, so
`readDocumentAs(ctx, collection, id)` in an `edit` or system context becomes
`(await getAs(ctx, { collection, id, staged: false, populate: false }))?.doc ?? null`.

### 28. `get` and `list` populate relations by default

`get` and `list` (on the server, over HTTP and Start, on the client, and the
`get_document` tool) return the related documents beside each document,
under `relations`, keyed by relation field path. `doc` keeps the ids.
Population is one level deep and batched per target collection. Read a
relation with `related(result, path)`, typed from `Register`:

```ts
import { related } from '@tanstack/cms-core'

const post = await cmsAs(cms, ctx).get({ collection: 'post', locator: 'hello' })
const author = post && related(post, 'author')
const ids = await cmsAs(cms, ctx).list({ collection: 'post', populate: false })
```

Pass `populate: false` for ids only, or a list of paths
(`populate: ['author']`). The agent tools `list_documents` and
`search_documents` stay ids-only unless the agent passes `populate`. The
older verbs still populate only when asked.

- **Populated relations skip trashed targets.** A relation to a trashed
  document is `null` (dropped from a `many` array), like a missing one; it
  used to come back with its `deletedAt` stamp.
- **A relation into a collection the reader can't read is `null`** (or
  `[]`) instead of being left out of `relations`.
- **`populate` takes a list of paths** as well as a boolean, on every verb
  that accepts it.

### 29. Locators and nested slugs

`get({ collection, locator })` now looks the document up in a locator index.
A locator is the slug, or the id of a document without one, and is unique
per collection and locale. Results carry it as `locator` next to `id`. Slug
fields take `nested: true` for `guides/intro`-style slugs, with `/` as the
collection root, and a collection can derive locators its own way with
`locatorStrategy`. See [Locators](../schema/collections-and-fields#locators).

- **The locator index is built on first start.** SQLite schema v17 and
  Postgres schema v9 add an empty `locators` table with a unique key on
  collection, locale and locator. The engine then fills it from the stored
  documents, using each collection's `locatorStrategy` and every locale of a
  `localized` slug, and rebuilds it whenever the config changes how
  locators are derived. Before filling it, it checks for documents that
  share a locator (the same slug, or one's slug equal to a slugless
  document's id). Those are logged as a warning and the site keeps booting:
  the first id keeps the locator, the others stay readable by id, and saving
  one fails until it has a distinct slug. If your slugs are only unique
  within a scope, such as a tenant or a product version, give the collection
  a `locatorStrategy` that includes it, as `starters/multi-tenant-fleet` and
  `starters/documentation-kb` now do.
- **Writes reject a taken locator.** A commit, stage, approval or restore
  whose slug another document in the collection and locale already uses
  fails with `VALIDATION_FAILED` on the slug field, and so does a
  single-segment slug that is another document's id.
- **A locator no longer matches a slugged document's id.**
  `get({ locator: 'abc123' })` used to find a document with id `abc123`
  whatever its slug; now it finds only a document whose locator is
  `abc123`. Use `get({ id })` for ids. The older slug-or-id verbs still try the id
  first.
- **A localized slug is kept on save.** A `localized` slug field given a
  per-locale value used to be regenerated from the title.
- **A slug generated from a title gets a suffix when it's taken.** When
  the slug field is empty, the generated slug becomes `update-2`,
  `update-3`, … (the last segment of a nested slug) if another document in
  the collection and locale already has `update`. A slug you give is never
  changed; it fails instead. Two staged creates that generate the same slug
  both stage, and the second approval fails until the reviewer edits it.

### 30. Collections served at their locators

A collection can set `publicPrefix` (`'/docs'`, or `'/'` for the site root)
to serve each document at `{publicPrefix}/{locator}`. `createRoutes()` mounts
a catch-all route for it, and the prefix gives the collection a default
`path`. Nothing changes for a collection without one. See
[Public URLs](../schema/collections-and-fields#public-urls) and
[collection routes](../api/routes-and-endpoints#collection-routes).

- **Published URL changes add redirects.** When a commit, approval or
  scheduled publish changes the URL of a published document (from `path` or
  `publicPrefix`), the engine adds a 301 from the old URL to the new one in
  the redirects collection and retargets redirects that pointed at the old
  URL. This also applies to an existing `path` built from the slug, such as
  `/post/${slug}`. It happens only when the CMS has a redirects collection.
  The redirects are revisions by `system:redirects`, with no hooks or
  events.
- **A root collection replaces `notFound`.** With `publicPrefix: '/'`, the
  collection's catch-all mounts at `/$`, where `notFound` was, and still
  falls back to redirects and a 404. If you replaced `notFound` with your
  own file, `createRoutes()` throws until you drop one of the two.
- **`createRoutes()` checks the prefixes.** It throws when a catch-all path
  is already another route's or a prefix starts inside the admin or API
  routes, and `defineCmsDefinition()` / `defineCms()` throw when two
  collections share a prefix.
- **Writes reject a shadowed locator.** A locator whose first segment is a
  route under the prefix (`api` or the admin base path at the site root, an
  app route, another collection's prefix) fails with `VALIDATION_FAILED`,
  and a generated slug steps past it.
- **Page links follow the prefix.** When the `page` collection has a
  `publicPrefix`, the home page, the site nav and the docs sidebar link to
  `/docs/<locator>` instead of `/p/<id>`. `/p/$id` still serves the page.
- **The Starlight example uses a nested slug.** `examples/astro-starlight-after`
  and the `astro-starlight-to-tanstack-cms` skill now keep the Starlight
  path in a `nested: true` slug field under `publicPrefix: '/docs'`, and the
  old Starlight URLs redirect to `/docs/<slug>`. Re-run the migration script
  on a project migrated with the older skill, or set the same `publicPrefix`
  and slug field yourself.

### 31. The deprecated verbs are removed

The names deprecated in steps 24 to 27 are removed. Run the codemods in this
order (the first one moves plain reads to their `…As` form, which the second
one then rewrites), and review each warning they print:

```bash
pnpm codemod access-context src
pnpm codemod read-verbs src
pnpm codemod write-verbs src
pnpm codemod event-names src
```

Four wrappers stay for one more alpha and are removed in the next alpha:
`queryDocumentsAs` (and `queryDocuments`, `cmsAs(cms, ctx).queryDocuments`),
`readDocumentAs` (and `readDocument`, `cmsAs(cms, ctx).readDocument`), the
`getPublicDocument` operation and Start function, and the `read_document`
agent tool. `pnpm codemod read-verbs` already rewrites the first two to
`listAs`, `searchAs` and `getAs`.

**Reads**, from `@tanstack/cms-core/server`:

| Removed | Replacement | Codemod |
| --- | --- | --- |
| `readSingleton`, `populateRelations`, `listDocuments`, `queryDocumentSummaries`, `groupDocuments`, `findReferences`, `listTranslations`, `listRevisions`, `readDocumentWithPending` (the forms without a context) | The `…As(ctx, …)` form: `readSingletonAs`, `populateRelationsAs`, … | `access-context` |
| `readDocumentBySlug`, `readDocumentBySlugAs`, `cmsAs(cms, ctx).readDocumentBySlug` | `getAs(ctx, { collection, id })`, then `getAs(ctx, { collection, locator })` when that is `null` | `access-context`, then `read-verbs` |
| `findDocumentBySlug`, `findDocumentBySlugAs`, `cmsAs(cms, ctx).findDocumentBySlug` | `getAs` per collection, as below | None: `read-verbs` warns |

`findDocumentBySlugAs` looked a key up across collections. Read each
collection you mean, in your order of preference:

```ts validate=type
import { getAs } from '@tanstack/cms-core/server'
import type { AccessContext } from '@tanstack/cms-core/server'

export async function findBySlug(
  ctx: AccessContext,
  key: string,
  collections: Array<string>,
) {
  for (const collection of collections) {
    const hit =
      (await getAs(ctx, { collection, id: key, populate: false })) ??
      (await getAs(ctx, { collection, locator: key, populate: false }))
    if (hit) return hit
  }
  return null
}
```

**Writes**, as operations (`/api/cms/v1/ops/<name>`), Start functions from
`@tanstack/cms-api/start`, client helpers and agent tools:

| Removed | Replacement | Codemod |
| --- | --- | --- |
| `listPublishedDocuments` | `list` with `populate: false` | `write-verbs` (a `locale` gets a `TODO`) |
| `saveDoc` | `save` | `write-verbs` |
| `createDoc` | `save` with `create: true` | `write-verbs` |
| `actOnChange({ id, action, … })` | `act({ collection, id, action, … })`, where `id` is the document's id, not the pending change's | None: `write-verbs` warns |
| `client.collection(name).published(options)` | `client.list({ collection: name, ...options })` | `write-verbs` |
| `client.collection(name).save(id, doc, options)` | `client.save({ collection: name, id, doc, ...options })` | `write-verbs` |
| `client.collection(name).create(id, doc)` | `client.save({ collection: name, id, doc, create: true })` | `write-verbs` |
| `create_document` agent tool | `save_document` with `create: true` | `write-verbs` |
| `update_document` agent tool | `save_document` | `write-verbs` |

`save` and `save_document` return `{ id, collection, doc, state,
availableActions }`. Code that read `staged` or `pendingId` from the old
result reads `state.changeSet` instead: a staged write has a change set whose
`source` is `review` or `agent`, and `state.changeSet.id` is the pending id.
`write-verbs` leaves a `TODO(write-verbs)` where a result is used. A pending
change from `reviewSnapshot` carries the `collection` and `docId` that `act`
needs.

**Events**:

| Removed | Replacement | Codemod |
| --- | --- | --- |
| `publish` | `document.published` | `event-names` |
| `unpublish` | `document.unpublished` | `event-names` |
| `delete` | `document.deleted` | `event-names` |
| `change` | `document.created` and `document.updated` | `event-names` |
| `update` | `document.updated`, which also fires for a document that isn't live: check `event.doc?.published` if only live updates matter | `event-names` (warns) |
| `CmsEventAlias` type | `CmsContentEvent` | `event-names` |

A webhook `events` list or an `onCmsEvent` filter that still uses a short
name now throws, naming the replacement.

These behave differently from the verbs they replace:

- **The `save` operation records the operation's actor** in revisions and
  the review queue (for example `api` over HTTP), where `saveDoc` recorded
  `human`.
- **`save` with `create: true` refuses an existing id** with `CONFLICT`.
  `create_document` replaced the document.
- **A staged create has no instruction.** `createDoc` recorded "Created
  document" on the pending change.
- **`list` filters by document locale.** `listPublishedDocuments` with a
  `locale` resolved localized fields on every document instead.
- **The canned `/p/$id` and `/post/$id` routes read only their own
  collection**, by id and then by locator. They used to fall back to any
  collection.
- **`cmsDocumentQueryOptions` (`@tanstack/cms-client/query`) reads only its
  collection**, by id and then by locator. It used to resolve the key across
  collections. `cmsCollectionQueryOptions` reads with `list`.

## Versioning policy

From 1.0, TanStack CMS follows [semantic versioning](https://semver.org). The
1.0 packages (`cms-core`, `cms-api`, `cms-client`, `cms-ui-react`,
`cms-store-libsql`, `cms-media-s3`, and `cms-cli`) share one version number.
The 1.0 promise is TanStack Start with the React admin, on top of
framework-neutral headless APIs (the core engine, the HTTP API, and the
client).

**Public API** (changes only in a major release):

- Every export from a package entry point listed in its `package.json`
  `exports`.
- The `defineCms` config shape and the field, collection, and block definitions.
- The HTTP API under `/api/cms/v1`: paths, inputs, outputs, and error codes.
  Breaking changes ship as `/api/cms/v2`, with `v1` kept for at least one
  major release.
- The `tanstack-cms` CLI commands and flags.
- The storage format: a newer release always opens and migrates a database
  created by an older one. Migrations only move forward, so back up before
  upgrading.

**Experimental** (can change or be removed in any release):

- `@tanstack/cms-ui-dom`. It stays on 0.x with its own version number
  until it reaches parity with the React admin.
- Exports prefixed `unstable_`.
- Cloudflare D1 storage (`createD1Storage`, `createD1Driver`, and their D1 binding types). Its `transactionMode: 'batch'` cannot isolate read/check/write operations across Worker instances or roll back batches already flushed by a read. Node SQLite and libSQL are the stable writable backends for 1.0.
- WebMCP: the in-page agent tools (`WebMcpBadge` in the React admin,
  `webMcpBadge` and `startWebMcpServer` in Svelte) and
  the `/api/cms` endpoint behind them. The HTTP MCP server at `/api/mcp` is
  covered.

**Not covered** (can change in a minor release):

- Admin UI markup, styling, and default message wording. Override a route if
  you depend on its markup.
- Internal tables and columns of the SQL storage adapters.

## Support policy

- The latest 1.x minor receives bug fixes and security fixes.
- When 2.0 ships, the last 1.x minor receives security fixes for six months.
- Supported runtimes: active and maintenance LTS versions of Node.js, starting
  at 22.13 (required by `node:sqlite`). CI runs on Node 22.13 and the current
  `.nvmrc` version. Bun, Deno, and Cloudflare Workers (with `nodejs_compat`)
  are expected to work with `createLibsqlStorage` or `createD1Storage` and `createS3Media`, but
  are not tested in CI; bugs on them are fixed on a best-effort basis.
- Pre-releases (`alpha`, `beta`, `rc`) are published under those npm tags and
  are not supported once the next stage ships.

Report security issues privately through GitHub security advisories on
[TanStack/cms](https://github.com/TanStack/cms/security), not public issues.
