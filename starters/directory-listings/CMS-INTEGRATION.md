# CMS integration: Directory Listings (`directory-listings`)

Catalog row #13 (class) · [README](./README.md) · [`starters/catalog.json`](../catalog.json)

## Summary

A moderated directory. Strangers submit listings and claims through public ops, and each one is staged in the review queue under the submitter's actor id. Homepage search runs over approved listings only. Submitters never get a CMS session (S4).

**CMS features it relies on:** `stageWrite` called from public ops with an external actor string, `approve`, `queryDocumentSummariesAs` with `status: 'published'`, and select fields as facets.

## Files

- [`starters/directory-listings/src/cms.definition.ts`](./src/cms.definition.ts): the collections (`definition`). It imports only `@tanstack/cms-core/definition`, so client code and Vite config can load it.
- [`starters/directory-listings/src/cms.config.ts`](./src/cms.config.ts): `registerDirectoryListingsCms()` and the `submitPublicListing`, `claimListing`, and `searchDirectoryListings` ops.
- [`starters/directory-listings/tests/seam.test.ts`](./tests/seam.test.ts): the S3/S4/S6 suite.

## Features used

### Collections and fields

- `listing` fields: `businessName`, `category` (select facet), `city`, `claimedByEmail` (email), and `description`.

### Read paths and search

- `searchDirectoryListings` runs `queryDocumentSummariesAs(ctx, { search, status: 'published', columns })`, then filters `category` and `city` in memory. Staged submissions stay invisible until approved.

### Writes, review, and revisions

- `submitPublicListing` calls `stageWrite({ type: 'create', actor: 'submitter:<email>' })`.
- `claimListing` calls `stageWrite({ type: 'update', doc: { ...existing, claimedByEmail } })`.
- A moderator `approve()`s each one.

### Auth, roles, and access

- `auth.getUser` returns an admin only for `x-actor: staff:moderator`, so submitters get `401` on `approveChange`.

### Custom operations

- `submitPublicListing` and `claimListing` (POST, public), and `searchDirectoryListings` (GET, public).

## Not used, or left to the app

- **Submitter identity.** The submitter's email is taken from input unverified, and claims carry no proof of ownership. There's no rate limit or spam check on the public ops.
- **Facets.** These are FTS plus in-memory filters with no facet counts, and location is an exact city match. For real faceted search, see `@tanstack/search-*`.
- No media (listing photos), homepage rendering, typed client, hooks, AI, or import/export.

## Where the README and code disagree

- The README describes "themed public + faceted search homepage", but there are no UI files. The catalog's `Media` and `Rendering` cells aren't exercised.
- The README's "Run it" (`dev`) runs `tsx src/cms.config.ts`, which exits without serving anything.

## Docs

- [`docs/agents/review-queue.md`](../../docs/agents/review-queue.md): using the workflow from server code.
- [`docs/architecture/actors.md`](../../docs/architecture/actors.md).
- [`docs/api/cms-core-server.md`](../../docs/api/cms-core-server.md): `stageWrite`, `approve`, `queryDocumentSummariesAs`.
- [`docs/tutorials/faceted-search.md`](../../docs/tutorials/faceted-search.md).
- [`docs/architecture/authentication.md`](../../docs/architecture/authentication.md): rate limits.
