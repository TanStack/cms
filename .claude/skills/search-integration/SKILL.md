---
name: search-integration
description: Integrate TanStack Search faceted text search into a CMS or standalone application, including schema facets, a query adapter, headless state, optional React controls, and server-gated AI. Use the picks catalog as a worked example.
---

# Integrate TanStack Search

Use only the packages the app needs. Search core, client, and headless state
are framework-agnostic; the React controls have no CMS admin dependency.
The CMS-specific package is `@tanstack/search-cms` and is server-only.

Read `docs/tutorials/faceted-search.md` for the public contracts and semantics.
The worked example is `examples/picks`: `collection.ts` declares facets,
`seed.ts` supplies public catalog data, `search.functions.ts` wires server
queries and flags, and `routes/catalog.tsx` mounts the controls.

## Schema and adapter

Declare exact facets with `facet: true`, numeric ranges with
`facet: { type: 'range', buckets: [...] }`, and hierarchy paths with
`facet: { type: 'hierarchy', separator: '/' }`. CMS schemas use field
objects; do not invent `text()`/`number()` builders. Declare
`collection.search.fields` explicitly. v1 facets are scalar: arrays, relations,
and arbitrary JSON need a custom adapter/derived scalar field. Non-facet
registry fields can support text filters, such as `notes`.

Register the collection with `defineCms`. On the server, build the caller's
access context and create `createCmsSearch({ collection, access })` per request
(`publicContext()` for anonymous search, which is the default, or
`accessContext({ session, mode: 'edit' })` for editors).
Keep publication, tenant, and authorization restrictions inside the adapter;
client filters are user selections and will be pruned for refinement counts.
Do not bypass the CMS read path to compute restricted facet counts.

For a standalone app, define a `FieldRegistry` and implement `Queryable`, or
use `createMemoryQueryable` for small in-memory data. The planner validates
unknown fields before running queries. `groupBy` must ignore pagination.
Text terms are AND-ed across terms and OR-ed across searchable fields.

## State and controls

Inject the server function/HTTP transport into `createSearchClient`, then pass
`client.search` to `createSearch`. Call `refresh()` for the first load. Store
snapshots are subscribable and stable between updates. In React, subscribe
with `useSearchState`; refresh from an effect whose cleanup calls `cancel()`
so development effect replay can restart. Use `dispose()` only when permanently
finished with a store. Vue/Solid can bridge `subscribe` to their native refs/signals.

Mount `SearchInput`, `FacetList`, `RangeFacet`, `ActiveFilters`, `Results`,
`ResultCount`, and `Pagination` as needed. Pass `hierarchy` for prefix selection
and a stable `getKey` for results. Use class hooks for app styling. General
filters installed via `setFilter` are distinct from toggled facet selections;
provide a visible way to inspect/clear an AI-generated query filter.

Check refinement by selecting maker A and observing that the maker facet
still counts maker B when B matches the other selections. Hierarchy prefixes
must respect segments: `wood` matches `wood/ebony`, not `woodland`. Ranges are
inclusive for ad hoc filters; buckets are half-open and use the documented
scaled machine-epsilon tolerance. Empty buckets remain visible.

## Optional AI

Evaluate `defineFlags` on the server with a trusted session. Send resolved
booleans to the UI, then enforce the same flags again at translation/summary
endpoints. Defaults for the picks example: translation for signed-in/admin,
summary for admin, both off for anonymous. A provider must also be configured.

Inject an LLM provider into `createSearchAi`; no SDK or model belongs in the
regular query path. Translate to strict Filter JSON and use the package's
validator. Never forward arbitrary model output to SQL or silently drop
unknown fields. Summaries receive only previously authorized result data.
Provider contract tests do not establish live-model accuracy; validate the
chosen model against representative queries before turning it on.

## Seed and verification

Use public or explicitly supplied seed data. Preserve source links and mark
unmeasured attributes unknown; do not fabricate scan outlines. Verify real
store filtering and counts, headless search/filter/pagination, transport
failure/cancellation, UI interactions, and the anonymous/member/admin flag
matrix. Run the relevant package checks and app build. SQLite/libSQL and
Postgres run a shared text/relevance/aggregation conformance scenario.
