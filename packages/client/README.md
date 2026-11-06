# @tanstack/cms-client

A tiny, framework-agnostic, typed `fetch` client for the TanStack CMS HTTP API
(`/api/cms/v1`, served by `createCmsApiHandler()` from
[`@tanstack/cms-api`](../api)).

```bash
pnpm add @tanstack/cms-client
# types come from the API and core packages; install them (dev) for end-to-end inference
pnpm add -D @tanstack/cms-api @tanstack/cms-core
```

```ts
import { createCmsClient } from '@tanstack/cms-client'

const cms = createCmsClient({
  baseUrl: 'https://cms.example.com',
  // optional: an API key minted in the admin's Settings page
  getAuthHeader: () => `Bearer ${process.env.CMS_API_KEY}`,
})

const { items } = await cms.list({ collection: 'post', limit: 10 })
const hello = await cms.get({ collection: 'post', locator: 'hello' })
await cms.save({
  collection: 'post',
  id: 'hello',
  doc: { title: 'Hello' },
  publish: true,
})

// Any operation, by name:
const summaries = await cms.op('listDocumentSummaries', { collection: 'post' })
```

Every operation's input and output types are inferred from the server's `ops`
table, so the client stays in sync without code generation. Document types
come from registering your config:

```ts
declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms // the value returned by defineCms(...)
  }
}
```

Failed calls throw `CmsApiError` with the server's `status`, `code` (for
example `UNAUTHORIZED`, `CONFLICT`, `BAD_REQUEST`), and `details`.

Non-JS clients can generate bindings from the OpenAPI document at
`GET /api/cms/v1/openapi.json`.

## TanStack DB

`@tanstack/cms-client/db` turns a CMS collection into a live, writable
[TanStack DB](https://tanstack.com/db) collection. Install the optional peers
`@tanstack/db`, `@tanstack/query-db-collection`, and `@tanstack/query-core`.

```ts
import { QueryClient } from '@tanstack/query-core'
import { createCollection } from '@tanstack/db'
import { createCmsCollectionOptions } from '@tanstack/cms-client/db'

const products = createCollection(
  createCmsCollectionOptions(cms, new QueryClient(), 'product'),
)
// useLiveQuery({ query: (q) => q.from({ p: products }) }) in React
// products.update('anvil', (d) => { d.stock -= 1 }) runs save
```

Reads page through `list` (drafts included for content readers). `insert`,
`update`, and `delete` run `save` (with `create: true` for an insert and
`publish: true` for an update) and `deleteDoc`, so validation, revisions, and
the review queue still apply. See
[Data Layer with TanStack DB](https://tanstack.com/cms/latest/docs/architecture/data-layer).

## License

MIT
