---
title: "@tanstack/cms-client"
id: api-cms-client
order: 5
description: "API reference for @tanstack/cms-client, the typed fetch client for the TanStack CMS HTTP API: createCmsClient, op, collection helpers, CmsApiError, API key auth, document types through Register, and TanStack DB collections with createCmsCollectionOptions."
keywords:
  - tanstack cms
  - api reference
  - "@tanstack/cms-client"
  - createCmsClient
  - CmsApiError
  - typed client
  - api keys
  - headless cms client
  - tanstack db
  - createCmsCollectionOptions
---

`@tanstack/cms-client` is a small, framework-agnostic client for the [HTTP API](./routes-and-endpoints#versioned-http-api) at `/api/cms/v1`. It has no runtime dependencies beyond `fetch`, so it works in browsers, other frameworks, mobile apps, edge functions, and scripts. Operation inputs and results are typed from the server's `ops` table; document types come from your registered config.

TanStack Start apps using `@tanstack/cms-ui-react` don't need it for the admin: it calls the [server functions](./cms-api#tanstackcms-apistart) in-process. Use the client in your own UI when you want CMS collections as live [TanStack DB](https://tanstack.com/db) collections through [`@tanstack/cms-client/db`](#tanstackcms-clientdb).

```bash
pnpm add @tanstack/cms-client
# types only, for end-to-end inference
pnpm add -D @tanstack/cms-api @tanstack/cms-core
```

---

## `createCmsClient(options)`

```ts
function createCmsClient(options: CmsClientOptions): CmsClient

interface CmsClientOptions {
  baseUrl: string // origin of the API handler, plus any mount prefix; a trailing slash is ignored
  fetch?: typeof fetch // default: global fetch
  getAuthHeader?: () => string | undefined | Promise<string | undefined> // called per request
  cacheScope?: string // see "Cache scope" under @tanstack/cms-client/db
  mode?: 'live' | 'preview' | 'edit' // read mode sent as `x-cms-read-mode`
}

interface CmsClient {
  readonly cacheScope?: string
  readonly mode?: 'live' | 'preview' | 'edit'
  op<N extends CmsOpName>(name: N, input: OpInput<N>): Promise<OpOutput<N>>
  call<T = unknown>(name: string, input?: unknown): Promise<T>
  collection<C extends RegisteredCollectionName>(name: C): CmsCollectionClient<RegisteredDoc<C>>
  fetch(path: string, init?: RequestInit): Promise<Response>
}
```

```ts validate=type
import { createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({
  baseUrl: 'https://cms.example.com',
  getAuthHeader: () => (process.env.CMS_API_KEY ? `Bearer ${process.env.CMS_API_KEY}` : undefined),
})

const { items, total } = await cms.list({ collection: 'post', limit: 10 })
console.log(`${items.length} of ${total} posts`)
```

`mode` asks every call for a read mode. The client sends it as the `x-cms-read-mode` header (`CMS_READ_MODE_HEADER`), and the server builds the caller's access context in that mode. `live` reads published documents only, even for an editor's key. `edit` reads the working copy, meaning the drafts the caller may read. Without `mode` the server reads in `edit`, so a CMS reader's `list()` includes drafts. A client with a `mode` appends it to its cache scope, so live and edit reads never share a query key.

### `get(options)` and `list(options?)`

The canonical reads, the `get` and `list` operations. They take the same bags as [`getAs` and `listAs`](./cms-core-server#getasctx-options-and-listasctx-options) on the server, and their document types come from `Register`.

```ts validate=type
import { createCmsClient, related } from '@tanstack/cms-client'

const cms = createCmsClient({ baseUrl: 'https://cms.example.com', mode: 'live' })

const about = await cms.get({ collection: 'page', locator: 'about' })
const author = about && related(about, 'author')
const first = await cms.list({ collection: 'post', sort: { field: 'title' }, limit: 20 })
const next = first.nextCursor
  ? await cms.list({ collection: 'post', sort: { field: 'title' }, limit: 20, cursor: first.nextCursor })
  : undefined
console.log(about?.doc, author, first.items.length, next?.total)
```

`get` resolves to `{ id, collection, doc, relations }`, or `null` when the document is missing or the caller can't see it. `list` resolves to `{ items: [{ id, collection, doc, relations }], total, nextCursor? }`. Both are public: anonymous callers read published documents, and callers who may read drafts see the working copy unless the client's `mode` is `live`.

Relations are populated by default, one level deep, under `relations` keyed by field path; `doc` keeps the ids. `related(result, path)` reads one back, typed from `Register` (the target's document type, an array for `many: true`, `null` when missing or hidden). Pass `populate: false` for ids only, or an array of paths (`populate: ['author']`) to populate just those.

### `save(options)` and `act(options)`

The canonical writes, the `save` and `act` operations, with the bags of [`saveAs` and `actAs`](./cms-core-server#saveasctx-options-and-actasctx-options). `save` takes a patch: only the fields to change. Both resolve to `{ id, collection, doc, state, availableActions }`. `state.label` names where the document stands (`Published`, `Draft`, `Pending Review`), and `state.revision` and `state.changeSet?.version` are what the next save sends as `expectedRevision` and `expectedPendingVersion`.

```ts validate=type
import { createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({
  baseUrl: 'https://cms.example.com',
  getAuthHeader: () => 'Bearer tscms_example',
})

const saved = await cms.save({ collection: 'post', id: 'hello', doc: { title: 'Hello again' } })
if (saved.availableActions.some((a) => a.type === 'approve'))
  await cms.act({ collection: 'post', id: 'hello', action: 'approve' })
const next = await cms.save({
  collection: 'post',
  id: 'hello',
  doc: { excerpt: 'Short' },
  expectedRevision: saved.state.revision,
  expectedPendingVersion: saved.state.changeSet?.version ?? 0,
})
console.log(next.state.label)
```

### `op(name, input)` and `call<T>(name, input?)`

`op(name, input)` calls any built-in operation by name: a `POST` with a JSON body to `<baseUrl>/api/cms/v1/ops/<name>`, resolving to the `result`. Input and output are typed per operation. `call<T>(name, input?)` hits the same endpoint for untyped or dynamic operations — including agent tools (`list_documents`, `search_documents`, …) and app-defined operations registered with `defineCms({ ops })`. The list of operations and their access levels is in [Routes & HTTP Endpoints](./routes-and-endpoints#operations).

```ts validate=type
import { createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({ baseUrl: 'https://cms.example.com' })

const found = await cms.op('getPublicDocument', { slugOrId: 'about', preferred: ['page'] })
const redirect = await cms.op('resolveRedirect', { path: '/old-about' })
const custom = await cms.call<{ count: number }>('myCustomOp', { tag: 'news' })
console.log(found?.collection, redirect?.to, custom.count)
```

### `collection(name)`

Typed helpers for one collection, wrapping the older document operations. Its `list` and `get` are the admin editor's reads, and `save` and `create` the deprecated `saveDoc` and `createDoc`; for content, use the client's `get`, `list` and `save`:

| Method | Operation | Access | Returns |
| --- | --- | --- | --- |
| `published(options?)` | `listPublishedDocuments` | public | `{ items: [{ id, doc }], total, nextCursor? }`. Options: `where`, `sort`, `limit`, `offset`, `cursor`. |
| `list(options?)` | `listDocumentSummaries` | `content.read` | `{ items: DocSummary[], total }`. Options: `search`, `status`, `locale`, `ids`, `sort`, `limit`, `offset`, `columns`. |
| `get(id)` | `getDocument` | `content.read` | The latest version, including any staged change or draft, or `null`. |
| `save(id, doc, options?)` | `saveDoc` | `content.write` | `{ ok, staged, draft?, pendingId?, doc }`. Options: `expectedRevision`, `publish`. |
| `create(id, doc?)` | `createDoc` | `content.write` | As `save`. Fails with `CONFLICT` when the id exists. |
| `delete(id, options?)` | `deleteDoc` | `content.delete` | `{ ok }`. Option: `force`. |
| `discardDraft(id)` | `discardDraft` | `content.write` + publish rights | `{ ok }` |

`collection(name).get()` is an editing read and needs `content.read`. Anonymous readers use the client's `get` and `list`.

Saving follows the [workflow rules](./cms-core-server#workflow-drafts-review-queue-revisions-scheduling): changes to a published document are a draft until saved with `publish: true`, and callers without publish rights have their changes staged for review (`staged: true`).

`save()` and `saveDoc` merge partial document fields into the current document (or its existing human draft); omitted fields keep their values. Supply an explicit empty value to clear a field. Access predicates use the stored document, and hidden/unwritable fields remain protected. Pass the revision you last loaded as `expectedRevision` to detect stale edits.

```ts validate=type
import { CmsApiError, createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({
  baseUrl: 'https://cms.example.com',
  getAuthHeader: () => `Bearer ${process.env.CMS_API_KEY}`,
})
const posts = cms.collection('post')

try {
  const result = await posts.save('hello-world', { title: 'Hello, world' }, { publish: true, expectedRevision: 3 })
  console.log(result.staged ? 'Sent for review' : 'Published')
} catch (e) {
  if (e instanceof CmsApiError && e.code === 'CONFLICT') console.log('Someone else saved first')
  else throw e
}
```

### `fetch(path, init?)`

A raw `fetch` against `baseUrl` with the auth header applied, for endpoints that aren't operations (media, the catalog, OpenAPI):

```ts validate=type
import { createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({ baseUrl: 'https://cms.example.com' })
const openapi = await (await cms.fetch('/api/cms/v1/openapi.json')).json()
```

---

## `CmsApiError`

```ts
class CmsApiError extends Error {
  readonly name: 'CmsApiError'
  readonly status: number // HTTP status
  readonly code: CmsErrorCode // 'INTERNAL' when the body had no code
  readonly details?: unknown // e.g. Zod issues for BAD_REQUEST
}
```

Every non-2xx response throws a `CmsApiError` built from the [error envelope](./routes-and-endpoints#responses-and-errors).

---

## Authentication

- **API keys**: admins create keys on the admin Settings page (or with the `createApiKey` operation). Return `Bearer tscms_…` from `getAuthHeader`. Keep keys on the server; don't ship them in browser bundles.
- **Same-origin browser apps** with a cookie session need no header: the browser sends the cookie with same-origin requests. Pass a custom `fetch` to change credentials behavior, for example `fetch: (input, init) => fetch(input, { ...init, credentials: 'include' })` for a cross-origin API whose origin is listed in `security.allowedOrigins`.
- **Anonymous** callers can run the public operations (`published()`, `getPublicDocument`, `resolveRedirect`, `getAuthSession`).

`getAuthHeader` runs before every request, so it can return a rotating token.

---

## Document types

`collection(name)` types documents from the `Register` augmentation of `@tanstack/cms-core`. Register the value returned by `defineCms()` once (the [`tanstack-cms init`](./cli) template does this):

```ts
import { defineCms } from '@tanstack/cms-core'

export const cms = defineCms({
  /* … */
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
```

Then `cms.collection('post')` only accepts registered collection names, and `published()`, `get()`, and `save()` use the post's document type. Without a registration, any collection name is accepted and documents are untyped. A client in a separate project can import the config's type from a shared package, or use `RegisteredDoc<'post'>` from `@tanstack/cms-core` once the registration is visible.

Non-JavaScript clients can generate bindings from the OpenAPI document at `GET /api/cms/v1/openapi.json`.

---

## `@tanstack/cms-client/db`

TanStack DB bindings: a CMS collection as a live, writable TanStack DB collection. See [Data Layer with TanStack DB](../architecture/data-layer) for the full pattern.

```bash
pnpm add @tanstack/cms-client @tanstack/db @tanstack/query-db-collection @tanstack/query-core
```

`@tanstack/db`, `@tanstack/query-db-collection`, and `@tanstack/query-core` are optional peer dependencies; only this subpath needs them.

### `createCmsCollectionOptions(cms, queryClient, collection, options?)`

```ts
function createCmsCollectionOptions<T extends object = Record<string, unknown>>(
  cms: CmsClient,
  queryClient: QueryClient, // from @tanstack/query-core
  collection: string,
  options?: CmsCollectionDbOptions,
): QueryCollectionConfig // pass to createCollection() from @tanstack/db

interface CmsCollectionDbOptions {
  getKey?: (row: Record<string, unknown>) => string // default: row.id
  refetchInterval?: number // ms; poll so edits made elsewhere (the admin) show up
  live?: boolean // invalidate on /api/cms/v1/events; needs a session with content.read
  readOnly?: boolean // omit the mutation handlers; defaults to collection's readOnly / createMarkdownStorage status
  onStaged?: (change: { id: string; pendingId?: string }) => void
}
```

Rows are `T & { id: string }`: the document's fields plus its id.

Cache keys and event subscriptions are isolated by CMS client identity. To share a cache across client instances or hydrate it across SSR/browser boundaries, set `createCmsClient({ cacheScope: 'origin-and-user-scope', ... })` to an explicit non-secret scope. Different origins, tenants and users need different scopes. On logout, dispose subscriptions/collections and clear the previous user's query cache; create a new client or scope when credentials change.

DB updates send the original `_revision` and reject stale writes with `CONFLICT`. Mutations reconcile through refetch; `onStaged` reports writes awaiting review instead of implying they published. Live streams reconnect with capped exponential backoff and refetch on reconnection to recover missed changes; authentication failures stop the stream until you create a new subscription.

```ts
import { QueryClient } from '@tanstack/query-core'
import { createCollection } from '@tanstack/db'
import { createCmsClient } from '@tanstack/cms-client'
import { createCmsCollectionOptions } from '@tanstack/cms-client/db'

const cms = createCmsClient({ baseUrl: '' })
const queryClient = new QueryClient()

export const posts = createCollection(
  createCmsCollectionOptions<{ title: string; published: boolean }>(cms, queryClient, 'post', {
    live: true,
  }),
)
```

### `subscribeCmsCollectionEvents(cms, queryClient, collection, options?)`

```ts
function subscribeCmsCollectionEvents(
  cms: CmsClient,
  queryClient: QueryClient,
  collection: string,
  options?: { onEvent?: (event: CmsLiveEvent) => void },
): () => void

interface CmsLiveEvent {
  event:
    | 'document.created'
    | 'document.updated'
    | 'document.published'
    | 'document.unpublished'
    | 'document.deleted'
  collection: string
  id: string
  at: string
}
```

Opens a browser `EventSource` against `<baseUrl>/api/cms/v1/events?collection=<collection>` and invalidates `['cms-collection', collection]` on `queryClient` whenever an event arrives. Returns an unsubscribe function that closes the stream. `createCmsCollectionOptions({ live: true })` calls this automatically on the first query in the browser; call it directly when you want a custom `onEvent` callback or explicit lifecycle control.

| Collection call | Operation | Notes |
| --- | --- | --- |
| Initial load and refetch | `listPublishedDocuments` | Pages through the whole collection 500 at a time. Content readers get drafts too; anonymous callers get published documents only. |
| `insert(row)` | `createDoc` | `row.id` becomes the document id. Fails with `CONFLICT` when it exists. |
| `update(id, fn)` | `saveDoc` with `publish: true` | Publishes directly rather than saving a draft, so the live query reflects the change. |
| `delete(id)` | `deleteDoc` | Fails while other documents reference it. |

Writes follow the caller's permissions. Without publish rights the change is staged for review (the row keeps its old value after the next refetch), and a rejected operation, such as `VALIDATION_FAILED` or `FORBIDDEN`, rolls back the optimistic change.

---

## Types

| Export | Description |
| --- | --- |
| `CmsClient` | The client returned by `createCmsClient`. |
| `CmsClientOptions` | Options for `createCmsClient`. |
| `CmsCollectionClient<TDoc>` | The object returned by `collection()`. |
| `CmsApiResponse<T>` | `{ result: T }`, the success envelope. |
| `CMS_API_PATH` | `'/api/cms/v1'`. |
| `CmsCollectionDbOptions` | Options for `createCmsCollectionOptions`, exported from `@tanstack/cms-client/db`. |
| `CmsLiveEvent` | Event payload delivered by `/api/cms/v1/events` and `subscribeCmsCollectionEvents`, exported from `@tanstack/cms-client/db`. |
