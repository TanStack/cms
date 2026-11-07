---
'@tanstack/cms-core': major
'@tanstack/cms-api': major
'@tanstack/cms-client': major
'@tanstack/cms-ui-react': major
'@tanstack/cms-media-s3': major
'@tanstack/cms-cli': major
---

TanStack CMS 1.0.

- Pluggable storage (`StorageAdapter`): Postgres by default — embedded (PGlite) for development, a server for production via `@tanstack/cms-store-postgres` — with versioned migrations and a shared conformance suite.
- Pluggable media (`MediaAdapter`): local disk by default, S3/R2 via `@tanstack/cms-media-s3`, a media metadata table with alt text, and on-the-fly image transforms.
- Secure by default: no admin access in production without `auth`; built-in `viewer`/`author`/`editor`/`admin` roles, custom roles, `collection.access` and field-level access, scoped API keys, CSRF checks, rate limits, upload limits, and SVG sanitization.
- New field types (group, array, slug, email, url, color, richtext, date, datetime, json), validation, unique and indexed fields, and async collection hooks.
- Drafts of published documents, a human review queue, optimistic concurrency, revisions, scheduling, and referential integrity.
- Sitemap, robots.txt, redirects, JSON-LD and OpenGraph helpers, and signed webhooks.
- A versioned HTTP API (`/api/cms/v1`) with OpenAPI, structured error codes, and the typed `@tanstack/cms-client`.
- No built-in AI provider: pass `@tanstack/ai` adapters to `defineCms({ ai })`; the AI UI appears only when they are configured.
- Admin base path and route overrides, translatable admin strings, list views with columns, sorting and bulk actions, and accessibility fixes.
- The `tanstack-cms` CLI: `init`, `migrate`, `seed`, `export`, `import`, and `backup`.

See the upgrade guide (`docs/deployment/upgrading.md`) for breaking changes from 0.x.
