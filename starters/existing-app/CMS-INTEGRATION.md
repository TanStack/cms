# CMS integration: Existing App Adds CMS (`existing-app`)

Catalog row #3 (class) · [README](./README.md) · [`starters/catalog.json`](../catalog.json) · [S7 checklist](./S7-CHECKLIST.md)

## Summary

This starter shows the CMS added to an existing app without taking it over (seam S7). The host database is a `node:sqlite` file that holds a `host_accounts` table. The CMS shares that file, reuses the host's session through `auth.getUser`, moves its admin under `/cms-admin`, and adds a `redirect` collection for legacy URLs.

**CMS features it relies on:** `admin.basePath`, a custom `auth.getUser` over host data, the default SQLite store sharing the host's DB file, and the `redirect` collection with `resolveRedirect`.

## Files

- [`starters/existing-app/src/cms.definition.ts`](./src/cms.definition.ts): the collections and `admin.basePath` (`definition`), and `HOST_EMBEDDED_CMS_ROUTES`, the `createRoutes` spec. It imports only `@tanstack/cms-core/definition`, so client code and Vite config can load it.
- [`starters/existing-app/src/cms.config.ts`](./src/cms.config.ts): `initHostDatabase()` and `registerExistingAppCms()`, and re-exports `HOST_EMBEDDED_CMS_ROUTES`.
- [`starters/existing-app/tests/seam.test.ts`](./tests/seam.test.ts): the five S7 gates.
- [`starters/existing-app/S7-CHECKLIST.md`](./S7-CHECKLIST.md): the gate list shared with the `tanstack.com` port.

## Features used

### Collections and fields

- `blogPost`: `title`, `slug`, and `body` (richtext).
- `helpArticle`: `title`, `category`, and `body`.
- `redirect`: `from`, `to`, and `permanent` (boolean, default `true`).
- `blockTypes: []`.

### Writes, review, and revisions

- A host staff session writes through the built-in `save` op with `publish: true`. The `admin` role commits directly. The redirect seed uses `commitDocument`.

### Auth, roles, and access

- `auth.getUser` reads the `x-host-session` header, looks the account up in `host_accounts`, and returns `role: 'admin'` only when `is_staff` is set. Non-staff host users get `401` on `listDocumentSummaries`.
- There is no CMS user table, `createDbAuth`, or separate login.

### Public rendering and SEO

- `resolveRedirect('/docs/v0/getting-started')` returns `{ to, status: 301 }` from the `redirect` collection, which is the default `seo.redirectsCollection` name.

### Admin UI and UI primitives

- `admin: { basePath: '/cms-admin' }`, checked through `adminBasePath()`. `createRoutes(definition, HOST_EMBEDDED_CMS_ROUTES)` reads the same base path from the definition, and `HOST_EMBEDDED_CMS_ROUTES` (`{ public: false }`) leaves the public routes out. The test checks the mounted paths.

### Storage

- `initHostDatabase()` opens the host app's own SQLite database (`<dataDir>/cms.db`, via Node's built-in `node:sqlite`) and creates `host_accounts` there. This is the host's data, separate from the CMS's own store (embedded Postgres by default). The test checks that host rows survive CMS writes.

## Not used, or left to the app

- **No host app or route tree.** The "host" is a SQLite table plus a request header. Mounting `createRoutes(definition, HOST_EMBEDDED_CMS_ROUTES)` in the host's `vite.config.ts` and wiring redirects into the host router are left to you.
- No typed client, MCP, `/ask`, `/agent`, hooks, media, search, AI, import/export, or revision reads.

## Where the README and code disagree

- The README lists "REST, typed client, MCP" and "/ask, /agent". The code and test use only HTTP ops.
- `S7-CHECKLIST.md` gate 1 says the test verifies that host routes stay mounted. It doesn't: no routes are mounted and the test only checks the config constant.
- Gate 4 says redirects resolve "301/308 … through `handleRedirect()`". The test uses `resolveRedirect()`, which returns 301 or 302.
- The README's "Run it" (`dev`) runs `tsx src/cms.config.ts`, which exits without serving anything.

## Docs

- [`docs/architecture/routes-in-a-package.md`](../../docs/architecture/routes-in-a-package.md) and [`docs/schema/building-pages.md`](../../docs/schema/building-pages.md): moving the admin under a base path.
- [`docs/architecture/authentication.md`](../../docs/architecture/authentication.md): the auth adapter.
- [`docs/architecture/storage.md`](../../docs/architecture/storage.md): the SQLite default and migrations.
- [`docs/api/routes-and-endpoints.md`](../../docs/api/routes-and-endpoints.md): sitemap, robots, and redirects.
- [`docs/schema/collections-and-fields.md`](../../docs/schema/collections-and-fields.md): SEO fields and redirects.
