# CMS integration: Documentation & Knowledge Base (`documentation-kb`)

Catalog row #7 (class) · [README](./README.md) · [`starters/catalog.json`](../catalog.json)

## Summary

Two product versions of one small docs set. Version, section, and order are fields on a single `docPage` collection. Two public ops build the sidebar tree and run search across versions or within one, and the theme is set to the `docs` variant.

**CMS features it relies on:** select fields as version and section facets, a collection `path` function, `theme.variant: 'docs'`, `queryDocumentsAs` with `where`, `queryDocumentSummariesAs` FTS search, and public `defineOp` ops.

## Files

- [`starters/documentation-kb/src/cms.definition.ts`](./src/cms.definition.ts): the collections (`definition`). It imports only `@tanstack/cms-core/definition`, so client code and Vite config can load it.
- [`starters/documentation-kb/src/cms.config.ts`](./src/cms.config.ts): `registerDocumentationKbCms()` and the `getDocsNavTree` and `searchVersionedDocs` ops.
- [`starters/documentation-kb/tests/seam.test.ts`](./tests/seam.test.ts): the S2/S6 suite.

## Features used

### Collections and fields

- `docPage` fields: `title`, `slug`, `version` (select `v1`/`v2`), `section` (select), `order` (number), `deprecatedInV2` (boolean), and `body` (richtext).
- `path` is `/docs/<version>/<slug>`, so the same slug can exist in both versions.

### Read paths and search

- `getDocsNavTree` runs `queryDocumentsAs(publicContext(), { where: { version }, limit: 200 })`, then groups by `section` and sorts by `order`. `searchVersionedDocs` searches as `publicContext()` too, so drafts never show up in public results.
- `searchVersionedDocs` runs `queryDocumentSummariesAs(ctx, { search, columns })`, which is the built-in SQLite FTS5 trigram index, and filters `version` in memory afterwards.

### Auth, roles, and access

- `auth.getUser` always returns an `admin` docs editor. Both ops are `access: 'public'`.

### Custom operations

- `getDocsNavTree` and `searchVersionedDocs` (GET, public).

### Admin UI and UI primitives

- `columnFields('docPage')` includes the new `deprecatedInV2` field. That's how S2 shows a schema change reaching the admin.

### Public rendering and SEO

- `theme: { name: 'Acme SDK Docs', variant: 'docs' }` selects the docs layout for the built-in public routes. The test checks only that `DocsLayout` (`@tanstack/cms-ui-react/site`) is exported.

## Not used, or left to the app

- **Drafts in search.** `searchVersionedDocs` passes no `status`, so unpublished pages and pending creates can show up in public search results. Pass `status: 'published'` to prevent it.
- **Versioning is a field, not a CMS feature.** A new release means copying documents and adding the next value to the `version` select.
- No route mount, `DocsLayout` rendering, MCP, `/ask`, blocks, media, AI, hooks, or import/export. Docs content isn't imported from Markdown (`loadMarkdownDir` / `createMarkdownStorage`).

## Where the README and code disagree

- The README lists "REST, typed client, MCP" and the `/ask` contract. The code has two public HTTP ops and no `/ask` or MCP use.
- The catalog's `search provider` requirement is met by the built-in FTS index. No external provider or `@tanstack/search-*` package is involved.
- The README's "Run it" (`dev`) runs `tsx src/cms.config.ts`, which exits without serving anything.

## Docs

- [`docs/schema/theming-and-variants.md`](../../docs/schema/theming-and-variants.md): layout variants and how the docs sidebar is built.
- [`docs/api/cms-core-server.md`](../../docs/api/cms-core-server.md): `queryDocumentsAs`, `queryDocumentSummariesAs`.
- [`docs/architecture/storage.md`](../../docs/architecture/storage.md): search and indexes, read-only Markdown storage.
- [`docs/mcp/operations-registry.md`](../../docs/mcp/operations-registry.md): adding your own operations.
- [`docs/migration/from-astro-starlight.md`](../../docs/migration/from-astro-starlight.md): a fuller docs-variant build.
