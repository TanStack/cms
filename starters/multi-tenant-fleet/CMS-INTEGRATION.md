# CMS integration: Multi-Tenant Fleet (`multi-tenant-fleet`)

Catalog row #9 (class) · [README](./README.md) · [`starters/catalog.json`](../catalog.json)

## Summary

Many tenant sites run on one instance. Every document carries a `tenantId` field. Custom ops derive the tenant from the authenticated actor, never from client input. That is how pages, search, and assets stay isolated (S8). A super-admin can provision a tenant from a template, and each cross-tenant access is logged.

**CMS features it relies on:** a `tenantId` field on every collection, `defineOp` with `content.read` and `settings.manage` access, `listAs` with `where`, `queryDocumentSummaries` search, and `auth.getUser` mapping tenant actors to built-in roles.

## Files

- [`starters/multi-tenant-fleet/src/cms.definition.ts`](./src/cms.definition.ts): the collections (`definition`). It imports only `@tanstack/cms-core/definition`, so client code and Vite config can load it.
- [`starters/multi-tenant-fleet/src/cms.config.ts`](./src/cms.config.ts): `resolveTenantActor()`, `effectiveTenantId()`, `registerMultiTenantFleetCms()`, the ops, and the in-memory `crossTenantAuditLog`.
- [`starters/multi-tenant-fleet/tests/seam.test.ts`](./tests/seam.test.ts): the S4/S8 leak suite.

## Features used

### Collections and fields

- `tenantSite`: `tenantId`, `domain`, and `theme`.
- `tenantPage`: `tenantId`, `title`, `slug`, and `body`.
- `tenantAsset`: `tenantId`, `filename`, and `url`.

### Read paths and search

- `listTenantPages` and `listTenantAssets` use `listAs(ctx, { where: { tenantId }, populate: false })` and return its items (`{ id, collection, doc }`).
- The search path runs `queryDocumentSummariesAs(ctx, { search })`, then drops other tenants' rows in memory.
- `readTenantPage` uses `readDocumentAs` and returns `NOT_FOUND` when the `tenantId` doesn't match, even if the id was guessed correctly.

### Auth, roles, and access

- The `x-tenant-actor` header is either `super-admin` (role `admin`) or `tenant:<id>` (role `editor`).
- `effectiveTenantId()` pins a tenant-admin to their own tenant and rejects any other `targetTenantId` with `FORBIDDEN`. A super-admin must name the target tenant explicitly.

### Custom operations

- `provisionTenantFromTemplate` (POST, `settings.manage`, super-admin only) commits a `tenantSite` and a home `tenantPage`.
- `listTenantPages`, `readTenantPage`, and `listTenantAssets` (GET, `content.read`).

## Not used, or left to the app

- **Isolation covers only the custom ops.** The built-in ops and MCP tools have no tenant filter. A tenant-admin's `read_document` returns another tenant's page, and the public `list` op (like the older `listPublishedDocuments`) returns every tenant's published pages. Add a `collection.access.read` predicate on `tenantId`, or don't expose the built-in ops, before relying on S8.
- **Media isn't the media library.** `tenantAsset` is a plain collection with a URL field. Uploads and the media adapters aren't used.
- `crossTenantAuditLog` is an in-memory array, not the CMS audit log (`listAudit`).
- No per-tenant rendering, domain routing, theme application, MCP, admin UI, hooks, AI, or import/export.

## Where the README and code disagree

- The catalog's scope promises an "S8 cross-tenant leak test suite across API, search, media, and MCP". The suite runs only through the custom ops, so the gaps above go untested.
- The README describes "themed public (per-tenant)" rendering, but `theme` is only a stored string.
- The README's "Run it" (`dev`) runs `tsx src/cms.config.ts`, which exits without serving anything.

## Docs

- [`docs/architecture/authentication.md`](../../docs/architecture/authentication.md): collection access rules (predicates), enforcing access in your own server code.
- [`docs/architecture/actors.md`](../../docs/architecture/actors.md).
- [`docs/api/cms-core-server.md`](../../docs/api/cms-core-server.md): `listAs`, `readDocumentAs`, `queryDocumentSummaries`, `listAudit`.
- [`docs/mcp/operations-registry.md`](../../docs/mcp/operations-registry.md): built-in agent tools vs. app ops.
- [`docs/architecture/storage.md`](../../docs/architecture/storage.md): media adapters.
