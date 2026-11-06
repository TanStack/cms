# CMS integration: Admin-Only CMS (`admin-only`)

Catalog row #2 (mode) · [README](./README.md) · [`starters/catalog.json`](../catalog.json)

## Summary

A schema meant to be run entirely from the canned admin. It defines two related collections and a `createRoutes` spec with the public site switched off. The test drives the same built-in ops and UI primitives that the admin uses: column selection, bulk publish, and list search.

**CMS features it relies on:** collections with a relation, draft/published state, the built-in `bulkDocuments` op, `queryDocumentSummariesAs` search and filtering, and `columnFields` from `@tanstack/cms-ui-react/primitives`.

## Files

- [`starters/admin-only/src/cms.definition.ts`](./src/cms.definition.ts): the collections (`definition`). It imports only `@tanstack/cms-core/definition`, so client code and Vite config can load it.
- [`starters/admin-only/src/cms.config.ts`](./src/cms.config.ts): `registerAdminOnlyCms()` and `ADMIN_ONLY_ROUTES_CONFIG`.
- [`starters/admin-only/tests/seam.test.ts`](./tests/seam.test.ts): the S1/S2/S3 suite.

## Features used

### Collections and fields

- `vendor`: `name` (text, required) and `tier` (select `preferred`/`standard`).
- `assetRecord`: `serialNumber` (text, required), `vendor`, and `active` (boolean).
- `blockTypes: []`.

### Relations

- `assetRecord.vendor` is a `relation` to `vendor` and stores the vendor id (`'v-acme'`). Nothing populates it; the admin's relation picker is expected to handle it.

### Read paths and search

- `queryDocumentSummariesAs(ctx, { collection, status: 'published', search, columns })` is the admin list query: FTS search over the title and document JSON, a status filter, and selected columns.

### Writes, review, and revisions

- Seed documents are committed as drafts (`published: false`) with `commitDocument`. The built-in `bulkDocuments` op (`action: 'publish'`) then publishes them in one call. Each commit records a revision; the starter never reads revisions back.

### Auth, roles, and access

- `auth.getUser` always returns `{ id: 'ops-1', role: 'admin' }`. It's a fixed staff stub, with no login, `createDbAuth`, or `createMockAuth`.

### Admin UI and UI primitives

- `ADMIN_ONLY_ROUTES_CONFIG` is `{ public: false }`, the spec `createRoutes(definition, …)` takes: every admin route and the API, no public site. The test checks the mounted paths.
- The test calls `columnFields('assetRecord')` to show that the admin's list columns (`vendor`, `active`) come from the public Headless UI Primitives. That's the S1 baseline.

## Not used, or left to the app

- **No route mount.** The package has no `vite.config.ts` or TanStack Start app, and no `vite.config.ts` passes `ADMIN_ONLY_ROUTES_CONFIG` to `createRoutes`. Your app has to mount it.
- No media fields, `/agent` model configuration, custom ops, hooks, AI, import/export, or public rendering.

## Where the README and code disagree

- The README's "Run it" (`pnpm --filter starter-admin-only dev`) runs `tsx src/cms.config.ts`. That file only exports functions, so the command exits without serving anything.
- The catalog lists `Media` and `Agent` among the stress cells, and `/agent` in scope. The schema has no media field, and the agent surface appears only as the mounted `/agent` route.

## Docs

- [`docs/schema/collections-and-fields.md`](../../docs/schema/collections-and-fields.md): fields, relations.
- [`docs/api/cms-core-server.md`](../../docs/api/cms-core-server.md): `queryDocumentSummariesAs`, `commitDocument`.
- [`docs/api/routes-and-endpoints.md`](../../docs/api/routes-and-endpoints.md): `createRoutes(definition, spec)`, `bulkDocuments`.
- [`docs/api/cms-ui-react.md`](../../docs/api/cms-ui-react.md): Headless UI Primitives.
- [`docs/architecture/routes-in-a-package.md`](../../docs/architecture/routes-in-a-package.md).
