---
id: faceted-search
title: Faceted Search
---

TanStack Search combines text queries, structured filters, and refinement counts.
Its packages are optional and usable outside a CMS or React application.

| Package | Responsibility |
| --- | --- |
| `@tanstack/search-core` | Filter validation, query planning, facet shaping, memory reference adapter |
| `@tanstack/search-client` | Typed injected transport; optional JSON POST transport |
| `@tanstack/search-headless` | Subscribable query state, debounce, cancellation, pagination |
| `@tanstack/search-ui-react` | Unstyled accessible components and `useSearchState` |
| `@tanstack/search-cms` | Server-only CMS schema/storage adapter |
| `@tanstack/cms-core` (`resolveFlags`) | Server-side policies and resolved booleans |
| `@tanstack/search-ai` | Optional provider-injected translation and summarization |

## You need search: do these four things first

The rest of this page is the exact semantics. To get search working, the recipe is only this:

1. **Declare a field registry.** For each field, say whether it is `searchable` (matched by text queries) and/or a `facet` (counted for refinement — a plain facet, a `hierarchy` facet with a separator, or a `range` facet with buckets). In a CMS app, don't write this by hand: `@tanstack/search-cms` generates it from your collection definitions, so a new field becomes searchable the same way it appears everywhere else (Seam S2 in [The Eight Seams](../architecture/seams)).
2. **Create an engine over a queryable adapter.** `createSearchEngine({ fields, queryable })` from `@tanstack/search-core`. Standalone, start with `createMemoryQueryable(documents, fields)` (below); in production, the adapter is your store (SQLite FTS5 or Postgres trigram in the CMS), implementing `search(plan, signal)` and `groupBy(field, plan, signal)`.
3. **Run one search call.** Pass the text, a structured `filter`, the `facets` you want counted, and paging (`limit` / `offset`) in a single `engine.search({ ... })` — the response carries the page of hits, the unpaged `total`, and every facet's counts together. Never fetch each facet separately.
4. **Render the counts as given.** Facet counts already exclude that facet's own selection (see [Refinement semantics](#refinement-semantics)), so selecting `vendor = Dunlop` still shows the other vendors available under the current selections. On the client, `@tanstack/search-headless` holds the query state (debounce, cancellation, pagination) and `@tanstack/search-ui-react` renders it unstyled — or render the state with your own components.

Then read on for the parts that matter once it's working: the filter language, how text terms match, and exactly how refinement counts are computed.

## Standalone search

```ts
import { createMemoryQueryable, createSearchEngine } from '@tanstack/search-core'
import type { FieldRegistry } from '@tanstack/search-core'

const fields: FieldRegistry = {
  name: { type: 'string', searchable: true },
  notes: { type: 'string', searchable: true },
  vendor: { type: 'string', facet: true },
  material: { type: 'string', facet: { type: 'hierarchy', separator: '/' } },
  thickness_mm: { type: 'number', facet: { type: 'range', buckets: [0.7, 1, 1.5, 2] } },
}
const documents = [
  { name: 'Ebony', vendor: 'Example', material: 'wood/ebony', thickness_mm: 1.5, notes: 'warm strumming' },
]
const engine = createSearchEngine({ fields, queryable: createMemoryQueryable(documents, fields) })
const result = await engine.search({
  text: 'warm strumming',
  filter: { field: 'thickness_mm', range: { min: 1, max: 1.5 } },
  facets: ['vendor', 'material', 'thickness_mm'],
  sort: 'relevance', limit: 20, offset: 0,
})
```

A production adapter implements `Queryable.search(plan, signal)` and
`Queryable.groupBy(field, plan, signal)`. `search` returns paged `hits` and an
unpaged `total`; `groupBy` returns unpaged distinct scalar values and document
counts. The core makes one concurrent call per requested facet plus one hit
query. It rejects more than 32 facets. An HTTP client makes one request for the
combined response; it never fetches each facet separately.

## Filters and text

The JSON filter language supports `eq`, `in`, numeric `range`, hierarchical
`prefix`, per-field `text`, and `and`/`or`/`not`. Values are typed scalar JSON:
strings, finite numbers, booleans, or `null` (missing/null values). Arrays and
objects are not equality values in v1. A registry can include non-facet fields,
such as `notes`, for filter validation. Unknown fields, incompatible operators,
extra node keys, non-finite bounds, excessive nesting, and oversized membership
lists are rejected before querying a backend. `and: []` matches everything;
`or: []` and `in: []` match nothing.

Text is split on whitespace into unique terms, matched case-insensitively as
substrings in declared `searchable` fields: **AND across terms, OR across
fields**. A term can match a different field from the next term. Relevance is
the count of matching `(field, term)` pairs, descending; ties retain the backend's
stable document order. v1 has no stemming, vector matching, or query operators.
SQLite uses FTS5 trigram candidate lookup for eligible ASCII terms, followed by
field predicates. Postgres uses its existing GIN trigram indexes for candidates
and parameterized JSONB predicates for field matching. Short/punctuation terms
use field predicates directly. SQLite's built-in case folding is ASCII;
applications needing language-specific Unicode folding should supply a
normalized field or custom adapter. Field sorting follows backend collation.

## Refinement semantics

Counts for facet X apply the text query and other facet predicates, omitting
predicates on X. Selecting `vendor = Dunlop` therefore still shows other
vendors available under the current material and thickness selections.

For arbitrary boolean filters, exclusion structurally prunes X's leaf
predicates from `and` and `or`, and prunes empty groups. An emptied `not` is
also removed, rather than becoming `not true`. An originally empty group keeps
its true/false meaning if it contains no predicate for X. This is deterministic
structural refinement, not existential boolean elimination. Ordinary facet
controls use an AND of independent per-field selections; alternatives within
an exact facet use `in`. Put authorization and mandatory tenant constraints
inside the adapter, so refinement never removes them.

Hierarchy matching is segment-aware: `wood` matches both `wood` and
`wood/ebony`, but not `woodland`. Counts include leaves and their ancestors.
Each v1 field is scalar, so a document contributes once to each ancestor.

Ad hoc ranges use inclusive min/max. Explicit bucket boundaries produce
`[-∞, b0)`, `[b0, b1)`, …, `[last, +∞)` and include zero-count buckets. Numeric
comparison tolerance is `8 * Number.EPSILON * max(1, abs(boundary))`: values
within that tolerance are treated as on the boundary. A boundary value goes
into the upper bucket, exactly once. Bounds remain finite when compiling SQL.
Without explicit boundaries, ranges use weighted quartiles (`quantiles` can
be 2–100); duplicate quantile boundaries collapse. Null values are excluded
from range/hierarchy counts and appear as `null` in exact facets.

## CMS integration

CMS field descriptors accept `facet` without importing any search package.
Collections declare `search.fields`. The server adapter extracts the registry
and compiles validated filters to the existing shared storage language.

```ts
import { defineCollection } from '@tanstack/cms-core'
import { createCmsSearch } from '@tanstack/search-cms'

const picks = defineCollection({
  name: 'picks', label: 'Picks', titleField: 'name',
  search: { fields: ['name', 'notes'] },
  fields: [
    { name: 'name', label: 'Name', type: 'text' },
    { name: 'notes', label: 'Notes', type: 'textarea' },
    { name: 'vendor', label: 'Vendor', type: 'text', facet: true, index: true },
    { name: 'published', label: 'Published', type: 'boolean' },
  ],
})
// Register picks in defineCms before calling search.
const search = createCmsSearch({ collection: picks })
const result = await search.search({ facets: ['vendor'] })
```

Create the adapter **per server request**, passing the caller's access context
as `access` (for example `accessContext({ session: await resolveSession(request) })`
from `@tanstack/cms-core/server`). It defaults to `publicContext()`, which is
anonymous and published-only. The older `session` option still works.
Hits are `{ id, doc }` and go through CMS after-read hooks and redaction.
Facet predicates, sorting, text fields, and facet values are checked against
field read permissions. Unreadable or document-dependent field permissions
are rejected for probing queries. Document-dependent collection read rules
apply to hits, totals, and counts. Public published reads follow the CMS's
public-read policy. Native aggregation is used when those rules permit it;
otherwise the CMS scans readable records. Counts describe persisted values,
so after-read hooks should not synthesize filterable facet values.

Native SQLite/Postgres facets perform one aggregation statement per facet,
with text and structured predicates in the same statement. SQLite shares its
search-backend metadata lookup once per connection. The hit query performs
count and page statements. File/custom adapters without native aggregations
fall back to in-memory grouping; those and document-dependent access rules
can cost an unpaged scan. Native statements do not promise a single snapshot
across concurrent writes.

## Client and framework adapters

```ts
import { createSearchClient, createFetchTransport } from '@tanstack/search-client'
import { createSearchStore } from '@tanstack/search-headless'

const client = createSearchClient<{ id: string }>({
  transport: createFetchTransport({ endpoint: '/api/search' }),
})
const search = createSearchStore({
  facets: ['vendor', 'material'], query: client.search, initial: { limit: 20 },
})
const unsubscribe = search.subscribe(() => console.log(search.getSnapshot()))
await search.refresh()
search.setText('warm')
search.toggleFacet('vendor', 'Dunlop')
search.setPrefix('material', 'wood')
search.setRange('thickness_mm', { min: 1, max: 1.5 })
search.setPage(1) // zero-based
```

Text defaults to a 150 ms debounce. Structured edits coalesce on the next
microtask; filter, sort, text, or page-size changes reset the offset. An edit
immediately invalidates in-flight results, even during debounce. Every query
gets an AbortSignal; late results are ignored even if a transport cannot
cancel. `refresh()` runs immediately and resolves after success or after an
error is recorded in the snapshot. `cancel()` cancels work while allowing
reuse (useful for React effect cleanup); `dispose()` permanently releases the
store. `getRequest()` contains serializable query state; URL syncing is an
application concern. `setFilter()` installs a general query filter and clears
facet selections; `clearFacets()` preserves it, and `setFilter(undefined)`
clears it. Initial filters have the same general-query semantics.

React uses `useSearchState(search)` with `useSyncExternalStore`. The components
`SearchInput`, `FacetList`, `RangeFacet`, `ActiveFilters`, `Results`,
`ResultCount`, and `Pagination` accept the same store. Use `hierarchy` on a
hierarchical `FacetList`. `Results` takes a render function and optional
`getKey`; components expose `className` and have no styles or CMS admin
imports. Refresh from an effect, and return `search.cancel` from its cleanup.
Vue can update a `shallowRef` snapshot from `subscribe`; Solid can update a
signal the same way. Both should unsubscribe and cancel work on unmount.

## Optional AI and flags

```ts
import { resolveFlags } from '@tanstack/cms-core'
import { createSearchAi } from '@tanstack/search-ai'

const resolved = resolveFlags(
  {
    'search.ai-translate': { allow: ['admin', 'signed-in'] },
    'search.ai-summarize': 'admin-only',
  },
  { user: null, role: null }, // trusted server session
)
const ai = createSearchAi({
  fields: { notes: { type: 'string' } },
  enabled: (feature) => resolved[feature === 'translate' ? 'search.ai-translate' : 'search.ai-summarize'],
  provider: {
    translate: async ({ text, fields, instruction, signal }) => {
      // Call your chosen LLM with this registry and instruction.
      return { field: 'notes', text }
    },
  },
})
```

Evaluate flags only on the server using authenticated session data; send
resolved booleans to the browser and enforce flags again at AI endpoints.
Rules are `off`, `admin-only`, `signed-in`, `everyone`, or an `allow` list.
An admin rule requires a user, not just a role string. Providers are injected;
no LLM SDK is required or imported by any search runtime. Translation accepts
Filter objects or strict JSON strings and runs the same fail-closed validator.
Summarization is independently gated and limited to 100 supplied results.
Pass only authorized results to a summary provider.

The ten NL translation tests are provider contract fixtures, not live model
accuracy measurements. Test a chosen model separately with those prompts
before enabling it for users.

## Picks example

The `examples/picks` app runs with `pnpm --filter picks dev` at port 3023.
It mounts the standalone search components, a per-request CMS SQLite adapter,
and the existing demo auth switcher. Its ten public seed picks include
classic Dunlop/Fender gauges, Honey Picks Kirinite, and an ebony boutique pick.
Source links live with each seed document. Widths and scan geometry are null
until measured. An optional `SEARCH_AI_ENDPOINT` can supply translations;
AI is off for anonymous visitors, translation is allowed for signed-in/admin
users, and summaries default to admin-only. The mock auth switcher is for
local demonstration; replace it with the host app's auth provider when
integrating search.
