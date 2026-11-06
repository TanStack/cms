---
title: "@tanstack/cms-core/server"
id: api-cms-core-server
order: 2
description: "API reference for the server-only exports of @tanstack/cms-core/server: access contexts and cmsAs, document queries, the draft and review workflow, revisions and scheduling, media, sitemap and redirects, webhooks, export/import/backup, auth guards, API keys, and security helpers."
keywords:
  - tanstack cms
  - api reference
  - "@tanstack/cms-core/server"
  - access context
  - cmsAs
  - systemContext
  - getAs
  - listAs
  - queryDocuments
  - commitDocument
  - stageWrite
  - runScheduledPublishing
  - saveMedia
  - exportContent
  - requirePermission
  - createApiKey
---

`@tanstack/cms-core/server` is the content engine: every read and write over the configured `StorageAdapter`, the review queue, media, SEO files, webhooks, and the auth guards. Import it only from server code (server functions, server routes, scripts); it uses Node APIs and talks to the database.

Every function reads the config registered by `defineCms()`, so import your `cms.config.ts` first (the router does this in a Start app; the `tanstack-cms` CLI does it for scripts). All store functions are async. The HTTP and server-function operations built on top of these live in [`@tanstack/cms-api`](./cms-api).

Read content through an [access context](#access-contexts): `cmsAs(cms, ctx)` returns the read functions bound to who is reading and in which mode, and returns only what that reader may see. The plain store functions below don't know who is asking, so they don't check permissions. Transports enforce access with the [auth guards](#auth-guards-and-api-keys) before writing, and you should do the same when you expose writes from your own server functions.

---

## Access contexts

An `AccessContext` says who reads (its actor and permissions) and how (its mode). Every read verb has a context form, so its visibility, redaction and read hooks follow from the context alone:

```ts
type ReadMode = 'live' | 'preview' | 'edit'

interface AccessContext {
  readonly actor: AccessActor
  readonly permissions: ReadonlyArray<Permission>
  readonly mode: ReadMode
  readonly session?: CmsSession // absent for a system context
  readonly publicRead: boolean // published documents are readable whatever the collection rule
  readonly scope?: { collection: string; docId: string } // a preview token's one document
}

type AccessActor =
  | { kind: 'public' }
  | { kind: 'user'; id: string | null; role: string | null }
  | { kind: 'agent'; agent: string; id: string | null; role: string | null }
  | { kind: 'system' | 'scheduler' | 'import'; reason: string }
  | { kind: 'preview'; tokenId: string }
```

The modes are:

- `live` reads published documents only.
- `edit` reads the working copy: drafts and staged changes the actor may read.
- `preview` reads one document's working copy through a preview token.

Contexts are frozen and come from the builders. A copied object is not a context.

| Builder | Reads as |
| --- | --- |
| `publicContext()` | An anonymous visitor, `live`. |
| `accessContext({ session, mode?, agent?, publicRead? })` | The session's user (`mode` default `live`). With `agent` or `session.agent`, the actor is that agent acting for the user. |
| `systemContext(reason, { mode?, actor? })` | A trusted job that bypasses every access rule (`mode` default `edit`). `reason` is required, so each bypass says why it exists. `actor` is `'system'` (default), `'scheduler'` or `'import'`. |
| `previewContext(record)` / `previewTokenContext(token, collection, docId)` | A verified preview token, scoped to its one document. `previewTokenContext` returns `null` for an invalid token. |
| `withMode(ctx, mode)` | `ctx` in another mode. |

`isAccessContext(value)` tells a built context from a look-alike. `parseReadMode(value)` parses a mode from a header or query string: it returns `undefined` when the value is empty and throws `BAD_REQUEST` when it is unknown.

### `cmsAs(cms, ctx)`

```ts
function cmsAs(cms: Cms | CmsConfig, ctx: AccessContext): CmsAs // CmsReads & CmsWrites
```

The read and write verbs bound to `ctx`, scoped to `cms` (a `createCms` instance or the config `defineCms` returned). `get` and `list` are the canonical reads (see [`getAs` and `listAs`](#getasctx-options-and-listasctx-options)), and `save` and `act` the canonical writes (see [`saveAs` and `actAs`](#saveasctx-options-and-actasctx-options)). The older vocabulary is bound too: `queryDocuments`, `groupDocuments`, `queryDocumentSummaries`, `listDocuments`, `readDocument`, `readDocumentWithPending`, `readSingleton`, `readDocumentBySlug`, `findDocumentBySlug`, `populateRelations`, `findReferences`, `listTranslations` and `listRevisions`, plus `context`. They take the same arguments as the `…As` functions below, without the context. Documents the context can't read come back as missing, and fields it can't read are removed. `postRead` hooks receive the context as `access`.

```ts validate=type
import { defineCms } from '@tanstack/cms-core'
import {
  accessContext,
  cmsAs,
  publicContext,
  resolveSession,
  systemContext,
} from '@tanstack/cms-core/server'

const cms = defineCms({ collections: [], blockTypes: [] })

export async function homePage() {
  return cmsAs(cms, publicContext()).list({ collection: 'post', limit: 10 })
}

export async function postPage(slug: string) {
  return cmsAs(cms, publicContext()).get({ collection: 'post', locator: slug })
}

export async function editorDrafts(request: Request) {
  const session = await resolveSession(request)
  const db = cmsAs(cms, accessContext({ session, mode: 'edit' }))
  return db.list({ collection: 'post', where: { published: false } })
}

export async function sitemapIds() {
  const db = cmsAs(cms, systemContext('sitemap build', { mode: 'live' }))
  return (await db.listDocuments('page')).map((d) => d.id)
}
```

Each verb also has an argument form taking the context first: `getAs(ctx, options)`, `listAs(ctx, options)`, `saveAs(ctx, options)`, `actAs(ctx, options)`, `queryDocumentsAs(ctx, options)`, `readDocumentAs(ctx, collection, id)`, `readDocumentBySlugAs`, `findDocumentBySlugAs`, `readSingletonAs`, `readDocumentWithPendingAs`, `queryDocumentSummariesAs`, `listDocumentsAs`, `groupDocumentsAs`, `populateRelationsAs`, `findReferencesAs`, `listTranslationsAs` and `listRevisionsAs`. These run against the registered CMS.

### Checks

```ts
function canReadCollection(ctx: AccessContext, collection: string): boolean
function canReadDocument(ctx: AccessContext, collection: string, row: { id: string; published: boolean; doc: Doc | null | undefined }): boolean
function assertReadable(ctx: AccessContext, collection: string, row?: { id: string; doc: Doc | null | undefined; published?: boolean }): void // UNAUTHORIZED / FORBIDDEN
function redactFor<T extends Doc | null | undefined>(ctx: AccessContext, collection: string, doc: T): T
```

Use these for reads the verbs don't cover. A system context passes every check.

In a host, build one context per request. `@tanstack/cms-api` provides `requestAccessContext(request)` for any host, and `getCmsAccessContext()` in `@tanstack/cms-api/start`. Hooks and event handlers receive the context they run with. Nothing reads with an ambient session: a read without a context is a public read.

The plain read functions below (`queryDocuments`, `readDocument`, …) are deprecated. They take no context and read as `publicContext()`: published documents only, redacted for an anonymous visitor. `pnpm codemod access-context` rewrites calls to the `…As(ctx, …)` form, and they are removed in a later alpha.

---

## Documents and queries

### `getAs(ctx, options)` and `listAs(ctx, options?)`

```ts
function getAs(ctx: AccessContext, options: GetOptions): Promise<ReadResult | null>
function listAs(ctx: AccessContext, options?: ListOptions): Promise<ListResult>

type GetOptions = {
  collection: string
  staged?: boolean // `false`: the committed document, without staged changes
  locale?: string // with `locator`: look it up in this locale (default locale first otherwise)
  populate?: PopulateSelection // default true
} & ({ id: string } | { locator: string }) // exactly one

type PopulateSelection = boolean | ReadonlyArray<string> // every relation, none, or these paths

interface ListOptions {
  collection?: string // omit to list every collection ctx may read
  locale?: string // only documents in this locale
  where?: WhereInput // object form, see Filters below
  sort?: { field: string; dir?: 'asc' | 'desc' }
  limit?: number // 1–500, default 100
  offset?: number
  cursor?: string // `nextCursor` from the previous page
  populate?: PopulateSelection // default true
}

interface ReadResult<TDoc = Doc, C extends string = string> {
  id: string
  locator: string | null // '' for the collection root; null when the strategy gives none
  collection: C
  doc: TDoc
  relations?: Record<string, Doc | Array<Doc> | null> // unless `populate: false`
}

interface ListResult<TDoc = Doc, C extends string = string> {
  items: Array<ReadResult<TDoc, C>>
  total: number
  nextCursor?: string
}
```

The canonical reads. One bag each, the same at every layer: the store (`cmsAs(cms, ctx).get/list`), HTTP and Start (the `get` and `list` operations), `@tanstack/cms-client` (`client.get/list`), and the agent tools (`get_document`, `list_documents`). The writes, `save` and `act`, follow the same pattern. The bag carries no visibility. The context decides it:

- A `live` context reads published documents only.
- A `preview` or `edit` context also reads unpublished documents. `get` returns the working copy, with staged changes overlaid. `list` returns the committed documents.
- `get` with `staged: false` reads the committed document instead, published or not: the row a write must see. Use it for a read that feeds a write, such as a read-modify-write or a check for an existing document before a create.

```ts validate=type
import { commitDocument, getAs, systemContext } from '@tanstack/cms-core/server'

const CARTS = systemContext('carts are server-owned records')

export async function addToCart(cartId: string, variantId: string) {
  const cart = await getAs(CARTS, { collection: 'cart', id: cartId, staged: false })
  const items = JSON.parse(String(cart?.doc.itemsJson ?? '[]')) as Array<string>
  await commitDocument(
    'cart',
    cartId,
    { ...cart?.doc, itemsJson: JSON.stringify([...items, variantId]) },
    { expectedRevision: Number(cart?.doc._revision ?? 0) },
  )
}
```

A `locator` is the document's lookup key within its collection, from the collection's `locatorStrategy`. The default, `slugOrId`, uses the slug, or the id when the document has no slug. A `nested: true` slug keeps its slashes (`guides/intro`), and `/` or `''` is the collection root. Leading, trailing and doubled slashes are ignored, and matching is exact otherwise. Locators are per locale: with `locale` the lookup stays in that locale, otherwise the default locale is tried first, then the others. A slugged document isn't found by its id as a locator; use `id` for that. Each result carries its `locator` next to `id`. A document that is missing, or that `ctx` can't see, is `null` from `get` and absent from `list`. Documents are redacted for `ctx`, and filtering or sorting on a field it can't read is `FORBIDDEN`. Both functions validate the bag (`getInput`, `listInput` from `@tanstack/cms-core`) and throw `BAD_REQUEST` for an invalid one.

Both verbs populate relations by default. The related documents come back beside the document, under `relations`, keyed by relation field path (`author`, `seo.image`, `blocks.2.author`); `doc` keeps the ids. Population is one level deep: a related document's own relation fields stay ids, so cycles and self-references can't recurse. A related document is read and redacted as `ctx` reads it. A missing, trashed or hidden target is `null`, or dropped from a `many` array, whether the document or its whole collection is hidden, so a reader can't tell hidden from missing. `list` batches the reads: one storage read per target collection for the whole page, not one per row. Pass `populate: false` for ids only, or an array of paths to populate just those (and the relations under them). `related(result, path)` from `@tanstack/cms-core` reads one relation back, typed from `Register`: a registered relation field gives the target's document type, or an array for `many: true`.

Full-text search stays its own verb, `queryDocumentsAs` with `query`, and `search_documents` for agents. The older read verbs below keep their behaviour, populating only when asked.

```ts validate=type
import { related } from '@tanstack/cms-core'
import { getAs, listAs, publicContext } from '@tanstack/cms-core/server'

export async function postWithAuthor(slug: string) {
  const post = await getAs(publicContext(), { collection: 'post', locator: slug })
  return post && { post: post.doc, author: related(post, 'author') }
}

export async function allPosts() {
  const ids: Array<string> = []
  let cursor: string | undefined
  do {
    const page = await listAs(publicContext(), { collection: 'post', limit: 500, cursor, populate: false })
    ids.push(...page.items.map((i) => i.id))
    cursor = page.nextCursor
  } while (cursor)
  return ids
}
```

### `queryDocumentsAs(ctx, options?)`

```ts
function queryDocumentsAs(ctx: AccessContext, options?: QueryDocumentsOptions): Promise<QueryDocumentsResult>
function queryDocuments(options?: QueryDocumentsOptions): Promise<QueryDocumentsResult> // deprecated: reads as publicContext()

interface QueryDocumentsOptions {
  collection?: string
  collections?: Array<string> // restrict a cross-collection query
  query?: string // full-text search over title and content
  locale?: string
  populate?: PopulateSelection // attach `relations` to each item (default false)
  where?: Record<string, unknown> | ReadonlyArray<WhereClause> // see "Filters" below
  sort?: { field: string; dir?: 'asc' | 'desc' } // a system column or a field path (`seo.score`)
  limit?: number
  offset?: number
  cursor?: string // `nextCursor` from the previous page (replaces `offset`)
}

interface QueryDocumentsResult {
  items: Array<{
    id: string
    collection: string
    title: string
    doc: Doc
    published: boolean
    relations?: Record<string, Doc | Array<Doc> | null>
  }>
  total: number
  nextCursor?: string // present when `limit` is set and more results remain
}
```

Prefer `listAs` for listing and filtering. `queryDocumentsAs` stays for what `list` doesn't do: full-text `query`, a `collections` list, and `title` and `published` on each item. Without `limit` it returns every match.

The general-purpose query over committed documents, as `ctx` sees them. A `live`
context sees published documents only. Documents, titles, and populated relations
are redacted for `ctx` after read hooks; collection access and visible search
matches are applied before paging and counting, and filtering or sorting on a
field `ctx` can't read is `FORBIDDEN`. Document-dependent access rules may require
scanning matching rows. Trusted server code that needs complete documents reads
with a named `systemContext(reason)`.

```ts validate=type
import { publicContext, queryDocumentsAs } from '@tanstack/cms-core/server'

const { items, total, nextCursor } = await queryDocumentsAs(publicContext(), { collection: 'post', where: { category: 'engineering', rank: { gte: 3 } }, sort: { field: 'updatedAt', dir: 'desc' }, limit: 20, populate: true })
```

#### Filters

Each key of the `where` object is a field name, a dotted path into a group (`seo.title`), or a system column (`id`, `published`, `locale`, `slug`, `title`, `updatedAt`, `publishAt`, `unpublishAt`). Keys are ANDed together.

| Value                         | Matches                                                        |
| ----------------------------- | -------------------------------------------------------------- |
| `'news'`, `3`, `true`         | equal (array fields match when they contain the value)         |
| `['a', 'b']`                  | any of the values (`in`)                                       |
| `null`                        | the field is missing or null (`exists: false`)                 |
| `{ gte: 3, lt: 10 }`          | every operator in the object                                   |
| `and: [...]`, `or: [...]`     | all / any of the nested where objects                          |
| `not: {...}`                  | documents the nested where object does not match               |

The operators:

- `eq` and `ne`. `ne` also matches documents where the field is missing.
- `gt`, `gte`, `lt` and `lte`. These only compare values of the same type, so a string never matches a number comparison.
- `in` and `nin`. Both take an array. `nin` also matches documents where the field is missing.
- `contains`, a case-insensitive substring match.
- `startsWith`, a case-sensitive prefix match.
- `exists`, which takes `true` or `false`.

An unknown operator, a malformed field path, or a bad value is rejected with `BAD_REQUEST` rather than ignored. `listAs` takes the same filters. So does HTTP: pass `where`, `sort`, and `cursor` to the `list` operation (or the older `listPublishedDocuments`) and the agent `search_documents` tool. Over HTTP, filtering or sorting on a field the caller can't read is `FORBIDDEN`.

#### Paging

`offset` paging works as before. To page through results, pass the previous result's `nextCursor` as `cursor` with the same query. A cursor is opaque, and it is bound to the query's filters, sort, search, and locale, so reusing it with a different query is `BAD_REQUEST`.

> **Note:** a cursor encodes a position (offset) into the result set, not a keyset. If documents are inserted or deleted — or re-sorted under a mutable sort like `updatedAt` — while you page, rows at the shifting boundary can be skipped or seen twice. For a consistent snapshot of a large, changing collection (e.g. an export), collect ids first and then fetch, rather than relying on cursor stability across concurrent writes.

```ts validate=type
import { listAs, systemContext } from '@tanstack/cms-core/server'

let cursor: string | undefined
do {
  const page = await listAs(systemContext('export every post'), { collection: 'post', limit: 100, cursor, populate: false })
  // ...
  cursor = page.nextCursor
} while (cursor)
```

### `queryDocumentSummariesAs(ctx, query)`

```ts
function queryDocumentSummariesAs(ctx: AccessContext, q: DocumentSummaryQuery): Promise<{ items: Array<DocSummary>; total: number }>
function queryDocumentSummaries(q: DocumentSummaryQuery): Promise<{ items: Array<DocSummary>; total: number }> // deprecated: reads as publicContext()

interface DocumentSummaryQuery {
  collection: string
  locale?: string
  search?: string
  status?: DocStatus | 'all' // DocStatus = 'published' | 'draft' | 'scheduled'
  ids?: ReadonlyArray<string>
  sort?: { field: string; dir?: 'asc' | 'desc' }
  limit?: number
  offset?: number
  columns?: Array<string> // field values to include in `values`
}

interface DocSummary {
  id: string
  collection: string
  title: string
  published: boolean
  pending: boolean // has a staged change
  publishAt?: string
  scheduled?: boolean
  locale?: string
  translationOf?: string
  revision?: number
  updatedAt?: string
  values?: Record<string, JsonValue>
}
```

Paginated summaries for one collection, as `ctx` sees them: the admin list view. Pending creates (staged, not yet approved) are listed first on page 1 for an `edit` context.

### `readDocumentAs(ctx, collection, id)`

```ts
function readDocumentAs(ctx: AccessContext, collectionName: string, id: string): Promise<Doc | null>
function readDocument(collectionName: string, id: string): Promise<Doc | null> // deprecated: reads as publicContext()
```

The committed document, after `postRead` hooks, redacted for `ctx`. `null` when it doesn't exist or `ctx` can't read it. For a page read, prefer `getAs(ctx, { collection, id })`. Unlike `getAs`, `readDocumentAs` returns the committed row in an `edit` or `preview` context too, with no staged changes overlaid. A read that feeds `commitDocument` wants exactly that.

### `readDocumentWithPendingAs(ctx, collection, id)`

```ts
function readDocumentWithPendingAs(ctx: AccessContext, collectionName: string, id: string): Promise<{
  doc: Doc | null
  isPending: boolean
  pendingId?: string
  pendingSource?: PendingSource
  livePublished: boolean // whether the committed version is published
}>
```

The latest version including any staged change or draft, as the editor and agents see it. A `live` context gets the published version only. The deprecated `readDocumentWithPending(collection, id)` reads as `publicContext()`.

### `readDocumentBySlugAs(ctx, collection, slugOrId, options?)`

```ts
function readDocumentBySlugAs(
  ctx: AccessContext,
  collectionName: string,
  slugOrId: string,
  options?: { populate?: boolean },
): Promise<{ id: string; doc: Doc; relations?: Record<string, Doc | Array<Doc> | null> } | null>
```

Reads by id, else by the collection's slug field (leading slashes ignored). An id match wins. Access is checked on the matched document, so a draft `ctx` can't read is `null` like a missing one. With `get` it's `getAs(ctx, { collection, id })`, then `getAs(ctx, { collection, locator })` when that is `null`. The deprecated `readDocumentBySlug(collection, slugOrId, options?)` reads as `publicContext()`.

### `findDocumentBySlugAs(ctx, slugOrId, options?)`

```ts
function findDocumentBySlugAs(
  ctx: AccessContext,
  slugOrId: string,
  options?: { preferred?: Array<string>; populate?: boolean },
): Promise<{ collection: string; id: string; doc: Doc } | null>
```

`readDocumentBySlugAs` across every collection `ctx` can read, trying `preferred` collections first. The public `/p/$id` and `/post/$id` routes use it. `getAs` takes one collection, so this cross-collection lookup has no `get` form. The deprecated `findDocumentBySlug(slugOrId, options?)` reads as `publicContext()`.

### `readSingletonAs(ctx, collection)`

```ts
function readSingletonAs(ctx: AccessContext, collectionName: string): Promise<{ id: string; doc: Doc } | null>
function readSingleton(collectionName: string): Promise<{ id: string; doc: Doc } | null> // deprecated: reads as publicContext()
```

The single document of an `isSingleton` collection.

### `populateRelationsAs(ctx, collection, doc)`

```ts
function populateRelationsAs(ctx: AccessContext, collectionName: string, doc: Doc): Promise<Record<string, Doc | Array<Doc> | null>>
function populateRelations(collectionName: string, doc: Doc): Promise<Record<string, Doc | Array<Doc> | null>> // deprecated: reads as publicContext()
```

Resolves every `relation` field of `doc` to the target document(s) `ctx` can read, keyed by field name. A missing, trashed or hidden target is `null` (dropped from a `many` array), including one in a collection `ctx` can't read. A `publicRead` context sees published targets the way it sees published sources.

### `listDocumentsAs(ctx, collection?, options?)`

```ts
function listDocumentsAs(
  ctx: AccessContext,
  collectionName?: string,
  options?: { locale?: string; limit?: number; offset?: number; collections?: Array<string> },
): Promise<Array<DocSummary>>
```

Summaries across one or all collections `ctx` can read, including pending creates for an `edit` context. The deprecated `listDocuments(collection?, options?)` reads as `publicContext()`.

### `listPublicDocuments(collection?)`

```ts
function listPublicDocuments(collectionName?: string): Promise<Record<string, Record<string, Doc>>>
```

Every published document grouped by collection and id. Loads whole collections; prefer `listAs` with `limit` and `cursor` on large sites.

### `findReferencesAs(ctx, collection, id)`

```ts
function findReferencesAs(ctx: AccessContext, collectionName: string, id: string): Promise<Array<DocumentReference>>
function findReferences(collectionName: string, id: string): Promise<Array<DocumentReference>> // deprecated: reads as publicContext()

interface DocumentReference {
  collection: string
  id: string
  title: string
  field: string // the relation field pointing at the document
}
```

Documents `ctx` can read whose `relation` fields point at `collection/id`.

### `listTranslationsAs(ctx, collection, id)`

```ts
function listTranslationsAs(ctx: AccessContext, collectionName: string, docId: string): Promise<Array<TranslationSummary>>
function listTranslations(collectionName: string, docId: string): Promise<Array<TranslationSummary>> // deprecated: reads as publicContext()

interface TranslationSummary {
  locale: string
  id: string
  title: string
  published: boolean
  isCanonical: boolean
}
```

The canonical document and every linked translation (via `translationOf`).

### `listCollectionsMeta()`

```ts
function listCollectionsMeta(): Array<{ name: string; label: string; fields: Array<Field> }>
```

### Store maintenance

```ts
function resolveStorageAdapter(): StorageAdapter // raw adapter; call init() before use; does not seed or sweep schedules
function getStorage(options?: { dispatch?: boolean }): Promise<StorageAdapter> // initialized adapter; dispatcher internals pass dispatch: false
function reindexDocuments(): Promise<number> // recompute index columns after config changes; returns the count
function isScalarField(field: Field | undefined): boolean // whether a field always stores one scalar
function dbFile(): string // path of the default SQLite database (`<dataDir>/cms.db`)
function closeStore(): Promise<void> // stop automatic dispatch, await in-flight handlers, close connections
```

---

## Workflow: drafts, review queue, revisions, scheduling

How a save behaves depends on the document and the caller:

- **Unpublished documents** commit directly (`commitDocument`).
- **Published documents** get a **draft** (`saveDraft`): the live version stays until the draft is committed ("Publish changes"), or `discardDraft` throws it away.
- **Users without publish rights** (authors) and **every agent write** (content agent, MCP, WebMCP) are **staged** in the review queue (`stageWrite`); a holder of `review.decide` approves or rejects them.

Every commit records a revision and bumps `_revision`. Pass the revision you loaded as `expectedRevision` to fail with `CONFLICT` when someone else saved in the meantime.

`saveAs` and `actAs` are the canonical writes: they pick the door from the caller and report where the document stands. The functions after them are the doors themselves.

### `saveAs(ctx, options)` and `actAs(ctx, options)`

```ts
function saveAs(ctx: AccessContext, options: SaveOptions): Promise<WriteResult>
function actAs(ctx: AccessContext, options: ActOptions): Promise<ActResult>

interface SaveOptions {
  collection: string
  id: string
  doc: Record<string, unknown> // the fields to change; `null` clears one
  create?: boolean // fail with CONFLICT when the document exists
  publish?: boolean // a published document: go live now instead of a draft
  expectedRevision?: number // the live `_revision` you loaded (0 for none)
  expectedPendingVersion?: number // the open change set's version (0 for none)
  instruction?: string // review queue note and revision summary
}

interface ActOptions {
  collection: string
  id: string
  action: string // one of the document's `availableActions`
  publishAt?: string | null // `schedule`
  reason?: string // for the audit trail
  expectedVersion?: number // the open change set's version you loaded
}

interface WriteResult<TDoc = Doc> {
  id: string
  collection: string
  doc: TDoc // the working copy: the open change set, else live (redacted)
  state: {
    label: string // the strategy's name for the state: 'Published', 'Draft', 'Pending Review', …
    published: boolean
    revision: number // the next `expectedRevision`
    changeSet: { id: string; version: number; source: 'agent' | 'review' | 'draft'; publishAt: string | null } | null
  }
  availableActions: Array<ActionDescriptor> // what ctx can do next
}

type ActResult<TDoc = Doc> = Omit<WriteResult<TDoc>, 'doc'> & { doc: TDoc | null }
```

The canonical writes, one bag each at every layer: the store (`cmsAs(cms, ctx).save/act`), HTTP and Start (the `save` and `act` operations), `@tanstack/cms-client` (`client.save/act`), and the agent tool `save_document`. Each is an action of the collection's [document state strategy](../agents/review-queue#choosing-the-flow-document-state-strategies).

`save` merges `doc`, a patch, onto the caller's working copy: their own open change set, else the live document. A missing document is created, with the collection's field defaults. Who the caller is picks the action:

- **An agent** (an agent context, or the `save_document` tool) `submit`s: the change is staged for review, and `publish` is ignored.
- **A caller who may publish the collection** (or a system context) `edit`s: the change commits, except that a published document gets a draft unless `publish` is set (as `commitDocument` and `saveDraft` do).
- **Anyone else** (an author) `submit`s for review.

Another door's open change set refuses the save with `CONFLICT` until it's resolved. A public context is `UNAUTHORIZED`.

`act` runs one of the actions the strategy offers `ctx` now (`approve`, `reject`, `discard`, `schedule`, or a custom one such as `approve:legal`). An action that isn't offered is `FORBIDDEN`, and the change-carrying actions (`edit`, `submit`, `draft`, `import`) are `save`'s. Its `doc` is `null` once the document is gone (a rejected create, an applied delete).

The result feeds straight back into an editor: `doc` is the next baseline, and `state.revision` and `state.changeSet?.version` are the next save's `expectedRevision` and `expectedPendingVersion`.

```ts validate=type
import { accessContext, cmsAs, resolveSession } from '@tanstack/cms-core/server'
import type { Cms } from '@tanstack/cms-core'

export async function rename(cms: Cms, request: Request, id: string, title: string) {
  const db = cmsAs(cms, accessContext({ session: await resolveSession(request) }))
  const current = await db.get({ collection: 'post', id })
  const saved = await db.save({
    collection: 'post',
    id,
    doc: { title },
    expectedRevision: typeof current?.doc._revision === 'number' ? current.doc._revision : 0,
  })
  if (saved.availableActions.some((a) => a.type === 'approve'))
    await db.act({ collection: 'post', id, action: 'approve' })
  return saved.state.label
}
```

### `commitDocument(collection, id, doc, options?)`

```ts
function commitDocument(collectionName: string, id: string, doc: Record<string, unknown>, options?: CommitOptions): Promise<Doc>

interface CommitOptions {
  actor?: string // default 'human'
  summary?: string // revision summary
  expectedRevision?: number // optimistic concurrency
  expectedPendingVersion?: number // pending copy's version, or 0 when absent
  session?: CmsSession // opt-in final authorization checks
}
```

Validates, runs hooks, and commits directly, bypassing the review queue. A pending draft of the document is folded in, so committing is how a draft gets published. Returns the committed document with its new `_revision`.

```ts validate=type
import { commitDocument, systemContext, readDocumentAs } from '@tanstack/cms-core/server'

const current = await readDocumentAs(systemContext('import script'), 'post', 'hello-world')
await commitDocument(
  'post',
  'hello-world',
  { ...current, title: 'Hello, world', published: true },
  {
    actor: 'import-script',
    summary: 'Fix title',
    expectedRevision: typeof current?._revision === 'number' ? current._revision : undefined,
  },
)
```

### `saveDraft(collection, id, doc, options?)` and `discardDraft(collection, id, options?)`

```ts
function saveDraft(
  collectionName: string,
  id: string,
  doc: Record<string, unknown>,
  options?: { actor?: string; expectedRevision?: number; expectedPendingVersion?: number; summary?: string },
): Promise<Pending>

function discardDraft(collectionName: string, id: string, options?: { actor?: string }): Promise<boolean>
```

`saveDraft` stores changes to a published document as a pending change with source `draft`, leaving the live version untouched. Drafts are not shown in the review queue. `discardDraft` returns `false` when there is no draft.

### `stageWrite(args)`

```ts
function stageWrite(args: StageWriteArgs): Promise<Pending>

interface StageWriteArgs {
  collection: string
  docId: string
  type: WriteType // 'create' | 'update' | 'delete'
  doc: Record<string, unknown>
  actor: string
  instruction?: string // shown in the review queue
  source?: PendingSource // 'agent' (default) | 'draft' | 'review'
  expectedRevision?: number
  expectedPendingVersion?: number
}
```

Validates and stages a change in the review queue without touching the committed document. A second staged write for the same document merges into the existing entry, keeping the earlier `instruction` when the new write has none.

The write is the collection's [document state strategy](../agents/review-queue#choosing-the-flow-document-state-strategies) `submit` action (`draft` for `source: 'draft'`). When the strategy commits it at once (`review.autoApprove`, or `directStrategy()`), the returned entry's `after` is the committed document and nothing is left in the queue.

### `submitWrite(args)`

```ts
function submitWrite(args: StageWriteArgs): Promise<StrategyOutcome & { change: IncomingChange }>
```

`stageWrite` that returns the strategy's outcome instead of a queue entry: `pending` (the change set it staged, or `null`), `committed` (the live document when the strategy committed the write), `effects`, and the `strategy` key (`review@1`). Use it to tell a staged write from one that went live.

### `documentStateStrategy(collection)`

Returns the document state strategy a collection uses: its own `documentState`, else `defineCms({ documentState })`, else `reviewStrategy({ autoApprove: review.autoApprove })`.

### `actOnDocument(ctx, args)`, `availableDocumentActions(ctx, collection, id)` and `documentStateLabel(collection, id)`

```ts
function actOnDocument(
  ctx: AccessContext,
  args: { collection: string; id: string; action: Action },
): Promise<StrategyOutcome>

function availableDocumentActions(
  ctx: AccessContext,
  collection: string,
  id: string,
): Promise<ReadonlyArray<ActionDescriptor>>

function documentStateLabel(collection: string, id: string): Promise<string>
```

`actOnDocument` runs any action of the collection's strategy (`approve`, `discard`, or a custom one such as `approve:legal`) as `ctx`, under core's rules; an `action.patch` is validated the way staging does first. A refused decision is audited and thrown as `FORBIDDEN` with `details: { action, rule, reason }`. `availableDocumentActions` is what the strategy offers `ctx` on the document now, and `documentStateLabel` names its state.

```ts validate=type
import { actOnDocument, systemContext } from '@tanstack/cms-core/server'

await actOnDocument(systemContext('nightly legal sign-off'), {
  collection: 'post',
  id: 'launch',
  action: { type: 'approve:legal' },
})
```

### `listStrandedChangeSets()`

```ts
function listStrandedChangeSets(): Promise<Array<{ pending: Pending; reason: string }>>
```

Change sets whose stored strategy state their collection's strategy can't read: written by another strategy, or by an older version without a `migrate` that upgrades it. Core refuses every decision on them except discarding them.

### `listPending(options?)`, `getPending(id)`

```ts
function listPending(options?: { limit?: number; offset?: number }): Promise<Array<Pending>>
function getPending(pendingId: string): Promise<Pending | null>
```

### `approve(pendingId, options?)` and `reject(pendingId, options?)`

```ts
function approve(pendingId: string, options?: ApproveOptions): Promise<Pending>

interface ApproveOptions {
  publish?: boolean // set `published` on the committed doc; omit to keep the staged value
  approver?: string // recorded on the audit entry
  force?: boolean // overwrite a changed live revision
  forceDelete?: boolean // explicitly delete referenced content
  expectedVersion?: number // version shown to the reviewer
  session?: CmsSession // opt-in final authorization checks
}

function reject(pendingId: string, options?: { rejecter?: string; expectedVersion?: number }): Promise<Pending>
```

`approve` commits a staged change (document, revision, and audit entry); `reject` drops it and records the decision. Events after `approve` name the approver as the actor and carry the proposer as `author`.

```ts validate=type
import { approve, listPending } from '@tanstack/cms-core/server'

for (const change of await listPending()) {
  if (change.source === 'agent' && change.collection === 'post') {
    await approve(change.id, { publish: false, approver: 'nightly-review' })
  }
}
```

### `deleteDocument(collection, id, options?)`

```ts
function deleteDocument(collectionName: string, id: string, options?: DeleteOptions): Promise<boolean | Pending>

interface DeleteOptions {
  actor?: string
  stage?: boolean // stage a 'delete' change instead of deleting now
  instruction?: string
  force?: boolean // delete even when other documents reference it
  session?: CmsSession // opt-in final authorization checks
}
```

Deletes with a revision and audit entry. Fails with `CONFLICT` (`details.references`) while other documents reference it via `relation` fields, unless `force`. Returns `false` when there is nothing to delete, or the `Pending` change with `stage: true`.

### `unpublishDocument(collection, id, options?)`

```ts
function unpublishDocument(
  collectionName: string,
  id: string,
  options?: { actor?: string; stage?: boolean; instruction?: string },
): Promise<Doc | Pending>
```

Sets `published: false` and clears `publishAt`, immediately or staged.

### `listRevisions(collection, id)` and `restoreRevision(collection, id, revision, options?)`

```ts
function listRevisionsAs(ctx: AccessContext, collectionName: string, docId: string): Promise<Array<Revision>> // newest first
function listRevisions(collectionName: string, docId: string): Promise<Array<Revision>> // deprecated: reads as publicContext()

function restoreRevision(
  collectionName: string,
  docId: string,
  revisionIdOrNumber: string | number, // revision id, number, or "v3"
  options?: { actor?: string; stage?: boolean },
): Promise<Doc | Pending>
```

Restoring commits the old content as a new revision (or stages it).

### `listAudit(options?)`

```ts
function listAudit(options?: { limit?: number; offset?: number }): Promise<Array<AuditEntry>> // default limit 50
```

Every decision on a document, newest first: stages, commits, approvals, rejections, discards (with `reason: 'stale'` for a proposal a commit invalidated), refusals, `transitioned` state changes, and imports. A stage is `transitioned` when the strategy stores a state for the change set (the built-ins do) and `staged` otherwise. Document entries carry the `action`, the `changeSet` acted on, its strategy state before and after (`from` / `to`), and the `effects` that ran.

### Scheduling

```ts
function scheduleDocument(
  collectionName: string,
  docId: string,
  publishAt: string | null, // ISO datetime; null or '' clears the schedule
  options?: { actor?: string; stage?: boolean },
): Promise<Doc | Pending>

function runScheduledPublishing(nowIso?: string): Promise<Array<ScheduledPublishResult>>

interface ScheduledPublishResult {
  collection: string
  id: string
  publishedAt: string
}
```

`scheduleDocument` sets `publishAt` on an unpublished document (a future time also sets `published: false`). On a published document it schedules the open draft or proposal instead and returns that `Pending`: the live version stays up until then. A published document with nothing pending fails with `BAD_REQUEST`. `runScheduledPublishing` publishes every document whose `publishAt` has passed, publishes every change set whose `publishAt` has passed, and unpublishes every live document whose `unpublishAt` has passed, recording revisions and emitting `document.updated` with `document.published` / `document.unpublished`. It also runs automatically, throttled to once per second, as the store is used; call it from a cron job for exact timing on idle sites.

### `onCmsEvent(listener)`

```ts
function onCmsEvent(listener: (event: CmsEvent) => void): () => void // returns unsubscribe
function onCmsEvent(
  events: CmsEventName | ReadonlyArray<CmsEventName>,
  listener: (event: CmsEvent) => void,
): () => void // only the named events
function cmsEventDocument(event: CmsEvent): Doc | undefined // trusted server-only authorization snapshot

type CmsContentEvent =
  | 'document.created'
  | 'document.updated'
  | 'document.published'
  | 'document.unpublished'
  | 'document.deleted'
type CmsEventName = CmsContentEvent | CmsEventAlias // deprecated: 'publish' | 'unpublish' | 'delete' | 'change' | 'update'

interface CmsEvent {
  event: CmsContentEvent
  collection: string
  id: string
  actor: string
  at: string // ISO timestamp
  doc?: Doc // the document after the change; omitted for 'document.deleted'
}
```

The in-process content event bus, emitted after commits in this process, with the same names and order as the durable [events](../architecture/events-and-hooks): every commit emits `document.created` or `document.updated`, then `document.published` when the document went live or `document.unpublished` when it came down; a delete emits `document.deleted`. The same events drive webhooks (`WebhookPayload` is a `CmsEvent`) and the `/api/cms/v1/events` stream. Use it for cache invalidation in long-running servers. Listener errors are swallowed so they never break a write.

The short names are deprecated aliases until phase 6: subscribing by one still works (`publish` = `document.published`, `unpublish` = `document.unpublished`, `delete` = `document.deleted`, `change` = `document.created` or `document.updated`, `update` = `document.updated` of a document that stayed live), but the delivered event carries the `document.*` name.

Transport implementations can use `cmsEventDocument(event)` to authorize a
document event against its complete snapshot. For deletions that snapshot is
kept privately, independently of revision retention, and is absent from the
event's JSON and webhook body. Apply access checks and redaction before exposing
document data to a client.

```ts validate=type
import { onCmsEvent } from '@tanstack/cms-core/server'

const stop = onCmsEvent(
  ['document.published', 'document.updated', 'document.unpublished', 'document.deleted'],
  ({ collection, id }) => console.log(`purge /${collection}/${id}`),
)
```

For **durable, retried** delivery to app-defined handlers (as opposed to this best-effort in-process bus), use the async event system below.

### Async events (dispatcher)

Handlers are declared with `defineEventHandler` ([`@tanstack/cms-core`](./cms-core#events)) and receive `{ event, cms, access }`. `access` is a system context naming the handler (actor `scheduler` for `cron` handlers), and `cms` reads and writes as it. Handlers are delivered from a transactional outbox: at-least-once, retried with backoff, dead-lettered after `maxAttempts`, and auto-disabled after repeated failures. See [Events & Hooks](../architecture/events-and-hooks) for the full model.

```ts
function runEventDispatch(options?: { now?: string; limit?: number }): Promise<DispatchResult>
interface DispatchResult { claimed: number; delivered: number; retried: number; deadLettered: number }
```

Drains the outbox once — the cron tick, then claims and delivers due events in batches. In `auto` dispatch mode (the default) this runs in the background after each change; in `manual` mode call it yourself from a worker, a cron job, or a test. Safe to call concurrently (the claim protocol hands disjoint rows to each caller).

| Export | Description |
| --- | --- |
| `runEventDispatch(options?)` | Drain the outbox once; returns a `DispatchResult`. |
| `kickDispatch()` | Nudge a background drain (no-op in `manual` mode or with no handlers). |
| `eventHandlers()` | The registered handlers with a stable id resolved for each. |
| `listDeadLetterEvents(page?)` | Events that exhausted their retries. |
| `listEventSchedules()` | The persisted `cron` schedules. |
| `isHandlerDisabled(id)` / `enableHandler(id)` | Inspect and clear a handler's auto-disabled state. |
| `enqueueEvent`, `runWithCausation`, `currentCausation`, `changedFields` | Lower-level outbox primitives. |
| `parseCron`, `cronMatches`, `nextCronRun`, `CronExpr` | The 5-field (UTC) cron utilities. |
| `EventRecord`, `EventStatus`, `DeadLetterRecord`, `ScheduleRecord`, `OutboxOps` | Outbox storage types (re-exported from `/storage`). |

### Workflow types

| Type | Description |
| --- | --- |
| `Pending` | Alias of `PendingRecord`: a staged change or draft. |
| `Revision` | Alias of `RevisionRecord`. |
| `AuditEntry` | Alias of `AuditRecord`. |
| `WriteType`, `PendingRecord`, `PendingSource`, `AuditRecord`, `RevisionRecord`, `MediaRecord`, `ApiKeyRecord`, `DocumentRecord`, `DocumentIndex`, `StorageAdapter` | Re-exported from [`@tanstack/cms-core/storage`](./cms-core#tanstackcms-corestorage). |
| `CmsError`, `isCmsError`, `statusForCode`, `CmsErrorCode`, `CmsErrorJson` | Re-exported from [`@tanstack/cms-core`](./cms-core#errors). |
| `toCmsError(e)` | Normalizes anything thrown into a `CmsError` (unknown errors become `INTERNAL`). |

---

## Agent operations

### `runOp(name, input, actor, access)`

```ts
function runOp(name: string, input: any, actor: string, access: AccessContext): Promise<unknown>
```

Runs one of the agent tools from `opSchemas` (`list_documents`, `create_document`, …) as `access`, usually the agent's context: `accessContext({ session, agent: 'content-agent', mode: 'edit' })`. Every agent surface funnels through it: the content agent, the MCP server, and the WebMCP endpoint. Write tools always stage their changes for review, recorded with `actor`. With a session-bearing context, the tool's permission and collection access are enforced and field access rules apply. A system context bypasses them, and a preview context is refused. A call without an access context throws `UNAUTHORIZED`.

### `cmsTools(actor)`

```ts
function cmsTools(actor: string, options?: { access?: AccessContext; authorizedOnly?: boolean; readOnly?: boolean; include?: (op: CmsOpDefinition) => boolean; onResult?: (result: CmsToolResult) => void }): Promise<Array<ServerTool>> // @tanstack/ai server tools, one per agent op
```

The agent tools as `@tanstack/ai` server tools, for your own `chat()` loops. `@tanstack/cms-api` uses them for content chat and MCP. Every call runs `runOp` as the agent's context. A host that serves one tool set to many callers passes each call's context in the tool's runtime context, under `CMS_ACCESS_KEY`; the MCP server does this with `handle(request, { context: { [CMS_ACCESS_KEY]: access } })`. Otherwise `options.access` applies. A call with neither fails with `UNAUTHORIZED`. `authorizedOnly` filters advertised tools against that context's session; execution always rechecks access. `onResult` receives JSON-compatible receipts (`name`, `kind`, `status`, `result`). With an observer, tool errors become structured results so the model can correct its request. Observer failures cannot break a committed tool write. Without these options, the existing MCP catalog and error behavior stay intact.

---

## Media

Media metadata lives in the store; bytes live in the configured `MediaAdapter`. Documents reference media by the portable URL `/api/media/<id>`.

### `saveMedia(bytes, options?)`

```ts
function saveMedia(input: Uint8Array, options?: SaveMediaOptions): Promise<MediaItem>

interface SaveMediaOptions {
  hintMime?: string // only used to tell SVG and AVIF apart
  filename?: string
  alt?: string
}

interface MediaItem extends MediaRecord {
  url: string // `/api/media/<id>`
}
```

Stores an image: checks the size limit (`PAYLOAD_TOO_LARGE`), detects the type from magic bytes (PNG, JPEG, GIF, WebP, AVIF, SVG; else `UNSUPPORTED_MEDIA_TYPE`), sanitizes SVGs (or rejects them with `uploads.allowSvg: false`), and records dimensions.

### Library functions

```ts
function getMediaItem(urlOrId: string): Promise<MediaItem | null>
function listMediaItems(options?: { limit?: number; offset?: number }): Promise<{ items: Array<MediaItem>; total: number }> // limit default 100, max 500
function updateMediaItem(urlOrId: string, patch: { alt?: string; filename?: string }): Promise<MediaItem>
function findMediaUsage(urlOrId: string): Promise<Array<{ collection: string; id: string }>> // committed and staged documents
function deleteMediaItem(urlOrId: string, options?: { force?: boolean }): Promise<boolean> // CONFLICT while used unless force
```

### Serving and transforms

```ts
function readMedia(
  urlOrId: string,
  transform?: ImageTransform,
  options?: { beforeTransform?: () => Promise<void> }, // e.g. a rate limit, awaited before an uncached transform
): Promise<MediaRead | null>
function snapQuality(quality: number): number // nearest of IMAGE_QUALITIES (30, 50, 65, 80, 90, 100)
function mediaResponseHeaders(read: Pick<MediaRead, 'mime' | 'record' | 'bytes'>, etag: string): Record<string, string>
function snapWidth(width: number): number // next width in IMAGE_WIDTHS

type ImageFormat = 'webp' | 'avif' | 'png' | 'jpeg'

interface ImageTransform {
  width?: number
  format?: ImageFormat
  quality?: number // 30–100, default 80
}

interface MediaRead {
  record: MediaRecord
  bytes: Uint8Array
  mime: string
  redirect?: string // set when the adapter serves this object from a public URL
  transformed: boolean
}
```

`readMedia` returns the original bytes, or a resized/re-encoded derivative when the optional `sharp` package is installed (without it, the original is returned). Untransformed reads redirect when the adapter has a `publicUrl`. `mediaResponseHeaders` sets long-lived immutable caching, `nosniff`, and a sandboxing CSP for SVGs.

### URL helpers and constants

```ts
function mediaUrl(id: string): string // '/api/media/<id>'
function mediaIdFromUrl(urlOrId: string): string | null // accepts URLs with origin, query, or extension
function resolveMediaAdapter(): MediaAdapter // configured adapter, or createLocalMedia() at <dataDir>/uploads
function sanitizeSvg(input: string): string // strips scripts, handlers, external references, DTDs

const MEDIA_URL_PREFIX: '/api/media/'
const IMAGE_WIDTHS: Array<number> // 64, 128, 256, 384, 640, 750, 828, 1080, 1200, 1920, 2048, 3840
const DEFAULT_MAX_UPLOAD_BYTES: number // 10 MiB
```

```ts validate=type
import { readFile } from 'node:fs/promises'
import { saveMedia, updateMediaItem } from '@tanstack/cms-core/server'

const item = await saveMedia(new Uint8Array(await readFile('hero.png')), {
  filename: 'hero.png',
  alt: 'Team photo',
})
await updateMediaItem(item.url, { alt: 'The team at the 2026 offsite' })
```

---

## SEO

```ts
function resolveSiteUrl(request?: Request): string // seo.siteUrl, else the request origin; no trailing slash
function listSitemapEntries(siteUrl: string): Promise<Array<SitemapEntry>>
function buildSitemap(siteUrl: string): Promise<string> // sitemap.xml body
function buildRobots(siteUrl: string): string // robots.txt body
function resolveRedirect(pathname: string): Promise<RedirectMatch | null>

interface SitemapEntry {
  loc: string
  lastmod?: string
}

interface RedirectMatch {
  to: string
  status: 301 | 302
}

const DEFAULT_ROBOTS_DISALLOW: Array<string> // '/api/', '/content', '/edit/', '/agent', '/review', '/settings'
```

- The sitemap lists published documents of collections that define `path`, skipping `seo.noindex` documents and documents whose canonical URL points elsewhere.
- `robots.txt` allows everything, disallows the API and admin paths (with an admin base path: `/api/` and `<basePath>/`) plus `seo.robots.disallow`, and links the sitemap unless `seo.sitemap` is `false`. A string `seo.robots` replaces the whole body.
- `resolveRedirect` looks a path up in the redirects collection, exactly and then without a trailing slash.

---

## Webhooks

```ts
function verifyWebhookSignature(args: {
  secret: string
  body: string
  timestamp: string | null // x-cms-timestamp
  signature: string | null // x-cms-signature
  toleranceSeconds?: number // default 300
}): Promise<boolean>

function signWebhook(secret: string, timestamp: string, body: string): Promise<string> // 'sha256=<hex>'
function deliverWebhook(hook: CmsWebhook, payload: WebhookPayload): Promise<WebhookDelivery>

type WebhookPayload = CmsEvent // see onCmsEvent

interface WebhookDelivery {
  url: string
  ok: boolean
  status?: number
  error?: string
  attempts: number
}
```

Configured `webhooks` are **durable**: each matching delivery is enqueued as a `webhook` row in the transactional outbox — in the same transaction as the triggering commit — and then delivered by the async event dispatcher, so a crash before delivery never loses one. Delivery uses the dispatcher's retry/backoff and dead-letter semantics: a network error, 429, or 5xx is retried (up to `events.maxAttempts`); a persistent failure is **dead-lettered** (see [`listDeadLetterEvents`](#async-event-dispatcher)) rather than dropped; a non-retryable 4xx dead-letters immediately. A warning is logged on each failed attempt. Because they ride the outbox, webhooks need a storage adapter with the outbox (`sqlite`/`libsql`/`d1`/`postgres`); on the read-only `markdown` adapter nothing is enqueued. Loop prevention: a change made by an event handler (causation depth > 0) does not re-fire webhooks. `deliverWebhook` sends one payload to one hook with its own retries, for tests or manual replays.

In `events.dispatch: 'auto'` (the default) delivery happens in the background after each commit; in `'manual'` mode, call `runEventDispatch()` to drain the outbox.

A receiver written in JavaScript verifies deliveries like this (see [Routes & HTTP Endpoints](./routes-and-endpoints#webhooks) for the headers):

```ts validate=type
import { verifyWebhookSignature } from '@tanstack/cms-core/server'

export async function handleCmsWebhook(request: Request): Promise<Response> {
  const body = await request.text()
  const ok = await verifyWebhookSignature({
    secret: process.env.CMS_WEBHOOK_SECRET ?? '',
    body,
    timestamp: request.headers.get('x-cms-timestamp'),
    signature: request.headers.get('x-cms-signature'),
  })
  if (!ok) return new Response('Invalid signature', { status: 401 })
  const payload = JSON.parse(body) as { event: string; collection: string; id: string }
  console.log(payload.event, payload.collection, payload.id)
  return new Response('ok')
}
```

---

## Transfer: export, import, backup, migrate, seed

These power the [`tanstack-cms` CLI](./cli) and work from your own scripts.

### `exportContent(options?)` and `CmsExport`

```ts
function exportContent(options?: ExportOptions): Promise<CmsExport>

interface ExportOptions {
  collections?: Array<string> // default: every configured collection
  revisions?: boolean // include revision history
  media?: boolean // include media metadata; default true
}

interface CmsExport {
  format: 'tanstack-cms-export' // CMS_EXPORT_FORMAT
  version: 1 // CMS_EXPORT_VERSION
  exportedAt: string
  documents: Array<CmsExportDocument> // { collection, id, doc }
  revisions?: Array<RevisionRecord>
  media?: Array<MediaRecord> // metadata only; bytes stay in the media store
}
```

A portable snapshot of committed documents.

### `importContent(data, options?)` and `parseCmsExport(json)`

```ts
function parseCmsExport(data: unknown): CmsExport // throws on a wrong format or version
function importContent(data: CmsExport, options?: ImportOptions): Promise<ImportResult>

type ImportMode = 'merge' | 'skip-existing' | 'replace'

interface ImportOptions {
  mode?: ImportMode // default 'merge'
  actor?: string // revision actor; default 'import'
}

interface ImportResult {
  created: number
  updated: number
  skipped: number
  deleted: number
  revisions: number
  media: number
}
```

Restores an export. Documents are written as-is: no hooks, validation, or review queue. Each write is the collection strategy's `import` action (actor `import`, or `options.actor`), audited, with `import.document` per document and `import.completed` at the end. `merge` creates or overwrites each document, `skip-existing` only creates missing ones, and `replace` also deletes documents of the imported collections that are not in the file.

```ts validate=type
import { readFile } from 'node:fs/promises'
import { importContent, parseCmsExport } from '@tanstack/cms-core/server'

const data = parseCmsExport(JSON.parse(await readFile('content.json', 'utf8')))
const result = await importContent(data, { mode: 'skip-existing' })
console.log(`${result.created} created, ${result.skipped} skipped`)
```

### `backupCms(dir)`

```ts
function backupCms(dir: string): Promise<BackupResult>

interface BackupResult {
  dir: string
  database: string // 'database.sqlite' snapshot, or 'content.json' export
  media: number // media files copied to <dir>/media/
}
```

Writes a database snapshot when the adapter supports `backup()` (otherwise a full JSON export with revisions), every media object under `<dir>/media/`, and a manifest.

### `migrateStorage()` and `storageStatus()`

```ts
function storageStatus(): Promise<StorageStatus>
function migrateStorage(): Promise<StorageStatus & { applied: Array<number> }>

interface StorageStatus {
  storage: string // adapter name
  current?: number // applied schema version, when the adapter reports one
  latest?: number
}
```

`storageStatus` reports the schema version without migrating or seeding. `migrateStorage` applies pending migrations and field indexes, without seeding.

### `migrateContent(options?)` and `contentMigrationStatus()`

```ts
function migrateContent(options?: {
  collections?: Array<string>
  dryRun?: boolean // run and validate, write nothing
}): Promise<
  Array<{ collection: string; from: number; to: number; documents: number; pending: number }>
>
function contentMigrationStatus(): Promise<
  Array<{
    collection: string
    current: number
    latest: number
    stale: number | null // null while storage schema migrations are pending
    pending: Array<{ version: number; description?: string }>
  }>
>
function latestContentVersion(collection: Collection): number
```

Persist and inspect [content migrations](../schema/collections-and-fields#content-migrations). `migrateContent` rewrites each collection's stale documents and pending changes in one transaction, and throws `VALIDATION_FAILED` (writing nothing for that collection) when a result fails the schema. `tanstack-cms migrate` calls both functions.

### `seedContent(options?)`

```ts
function seedContent(options?: { force?: boolean }): Promise<{ seeded: number; skipped: boolean }>
```

Writes `defineCms({ seed })` documents. Without `force`, does nothing once the store has been seeded and has content; with `force`, seed documents overwrite their stored versions (other documents are untouched).

---

## Auth guards and API keys

A request is authenticated, in order, by: a CMS API key (`Authorization: Bearer tscms_…` or `x-cms-api-key`); the app's `auth.getUser`; and, with no `auth`, a local admin when `NODE_ENV` is `development` or `test` (or with `dev: true`), otherwise nobody.

### Sessions

```ts
function resolveSession(request?: Request, options?: { fresh?: boolean }): Promise<CmsSession> // memoized per Request
function isDevAuth(): boolean // whether an app without `auth` runs as a local admin
```

`resolveSession()` without a request resolves as a request with no credentials: the local admin under dev auth, otherwise nobody. There is no ambient session; pass the session, or an access context, to the call that needs it.
Pass `{ fresh: true }` to bypass request memoization when rechecking a long-lived connection.

### Guards

```ts
function requirePermission(permission: Permission, source?: Request | CmsSession): Promise<CmsSession>
function assertCollectionAccess(
  session: CmsSession,
  collectionName: string,
  action: CollectionAction,
  doc?: Record<string, unknown> | null,
): void
function requireAuthenticated(source?: Request | CmsSession): Promise<CmsSession>
function requireAdmin(source?: Request | CmsSession): Promise<CmsSession>
function requireEditor(source?: Request | CmsSession): Promise<CmsSession> // same as requirePermission('content.write')
```

Guards throw `CmsError` with `UNAUTHORIZED` for anonymous callers and `FORBIDDEN` otherwise, and return the session on success. Prefer `requirePermission` and `assertCollectionAccess` over the role-based `requireAdmin` / `requireEditor`.

```ts validate=type
import {
  accessContext,
  assertReadable,
  listAs,
  requirePermission,
} from '@tanstack/cms-core/server'

export async function listDrafts(request: Request, collection: string) {
  const session = await requirePermission('content.read', request)
  const ctx = accessContext({ session, mode: 'edit' })
  assertReadable(ctx, collection)
  const { items } = await listAs(ctx, { collection, where: { published: false }, limit: 50, populate: false })
  return items.map((i) => ({ id: i.id, doc: i.doc }))
}
```

The context read returns only documents the session may read, with unreadable fields already removed.

In a TanStack Start server function, get the request with `getRequest()` from `@tanstack/react-start/server`.

### Field and collection access helpers

```ts
function redactDoc<T extends Doc | null | undefined>(collectionName: string, doc: T, session: CmsSession): T // remove fields the session can't read
function protectWrite(collectionName: string, incoming: Doc, existing: Doc | null | undefined, session: CmsSession): Doc // keep stored values of fields the session can't write
function accessibleCollections(session: CmsSession, action?: CollectionAction): Array<string> // default 'read'
```

### API keys

```ts
function createApiKey(input: CreateApiKeyInput, options?: { session?: CmsSession }): Promise<{ key: string; record: ApiKeySummary }>
function listApiKeys(): Promise<Array<ApiKeySummary>>
function revokeApiKey(id: string, options?: { session?: CmsSession }): Promise<boolean>

interface CreateApiKeyInput {
  name: string
  role: string // a built-in or custom role
  collections?: Array<string> // limit the key to these collections
}

type ApiKeySummary = Omit<ApiKeyRecord, 'hash'>

const API_KEY_PREFIX: 'tscms_'
```

Keys are prefixed `tscms_`, stored as SHA-256 hashes, and the plaintext `key` is returned once. A key acts with its role and optional collection scope on the HTTP API, the client, and MCP. Admins usually create keys on the admin Settings page; `createApiKey` does the same from a script. `options.session` is the admin recorded in the audit log.

```ts validate=type
import { createApiKey } from '@tanstack/cms-core/server'

const { key, record } = await createApiKey({ name: 'Docs importer', role: 'author', collections: ['page'] })
console.log(`Store this now, it is shown once: ${key} (${record.prefix}…)`)
```

### `verifyMcpAccess(request)`

```ts
function verifyMcpAccess(request: Request): Promise<{ allowed: boolean; reason?: string; session?: CmsSession }>
```

Authorizes an `/api/mcp` request: a CMS API key or session with `agent.use` (tools run with that role and scope), the shared `mcp.apiKey` / `CMS_MCP_API_KEY` (acts as `mcp.apiKeyRole`, default `author`), or anyone when `mcp.requireAuth` is `false` (read and staged writes only).

---

## Security

```ts
function assertTrustedOrigin(request: Request | undefined): void
function rateLimit(bucket: RateLimitBucket, request?: Request, session?: CmsSession): Promise<void>
function clientKey(request?: Request, session?: CmsSession): string // 'key:<id>', 'user:<id>', or the client IP

type RateLimitBucket = 'ai' | 'upload' | 'mcp' | 'auth'
const DEFAULT_RATE_LIMITS: Record<RateLimitBucket, CmsRateLimit> // ai 30, upload 60, mcp 300, auth 20 per minute
```

- `assertTrustedOrigin` blocks cross-site writes that rely on cookies: for non-GET requests it requires the `Origin` (or `Sec-Fetch-Site`) to match the request host or `security.allowedOrigins`. Requests carrying a CMS API key (`tscms_…`) or the shared MCP key are exempt. Throws `FORBIDDEN`.
- `rateLimit` counts a hit for the client in `bucket` and throws `RATE_LIMITED` (with `details.retryAfterSeconds`) over the limit. Limits and the counter store come from `defineCms({ security })`.

Apply both to your own mutating endpoints:

```ts validate=type
import { assertTrustedOrigin, rateLimit, requirePermission } from '@tanstack/cms-core/server'

export async function handleImport(request: Request): Promise<Response> {
  assertTrustedOrigin(request)
  const session = await requirePermission('content.write', request)
  await rateLimit('upload', request, session)
  return new Response('accepted', { status: 202 })
}
```

## Persistent interface runtime

The server entry exports `executeInterface`, `createInterfaceQuery`,
`interfaceDriver`, `interfaceCollectionName`, `listInterfaces`,
`getInterfaceEditor`, `getInterfaceMetadata`, `submitInterface`, `readInterface`,
`previewInterfaceEvent`, `dispatchInterfaceEvent`, and `refreshInterfaceComponents`.
They accept the caller's `CmsOpContext`; query and action bindings retain that
session throughout execution. `executeInterface` returns rendered components
and source evidence, while `readInterface` exposes an authorized published
result. Framework applications normally use the corresponding
[API operations](./cms-api#persistent-interface-operations).
See [persistent interfaces](../schema/building-pages#persistent-code-mode-pages-and-reports)
for the configuration and runtime contract.

Scheduled snapshots use `handleInterfaceScheduleEvent`, `runInterfaceSchedules`,
`getInterfaceScheduleStatus`, `setInterfaceSchedulePaused`, and
`refreshInterfaceSnapshot`. `InterfaceScheduleStatus` describes private persisted
status. A snapshot revision includes its run receipt so retries remain idempotent.
Runs recheck the current schedule owner's session and wait during pending review.

For apps with request-specific schemas, `shareCmsEventScope(config, owner)`
explicitly shares the stable application's event bus and connection limits.
`cmsEventScope(config?)` resolves that identity. `cmsEventPreviousDocument(event)`
provides server-only visibility evidence for invalidating records that become
hidden after an update; SSE frames never include document values.
