---
title: Upgrading & Versioning
id: upgrading
order: 2
description: "Breaking changes between TanStack CMS 0.x and 1.0, how to upgrade an existing app, and the semantic versioning and support policy for the 1.x line."
keywords:
  - tanstack cms
  - upgrade
  - migration guide
  - breaking changes
  - semver
  - support policy
---

This page lists every change you need to make to move an app from the 0.x
releases to 1.0, followed by the versioning policy that applies from 1.0 on.

## Upgrading from 0.x to 1.0

Update every `@tanstack/cms-*` package together; they are released as one
version.

```bash
pnpm add @tanstack/cms-core@latest @tanstack/cms-api@latest @tanstack/cms-ui-react@latest
```

Your existing data upgrades itself. On first start, the store runs its
migrations on `<dataDir>/cms.db`. If you still have a legacy
`<dataDir>/cms.json` and no `cms.db`, it is imported once. Take a copy of
`.data/` before upgrading anyway.

### 1. Production now requires `auth`

0.x treated every request as an admin when no `auth` was configured. In 1.0
that only happens outside production (`NODE_ENV !== 'production'`) or with
`dev: true`. A production build without `auth` has no admin access and logs a
warning. Add `auth.getUser` (see
[Authentication & Authorization](../architecture/authentication.md)) or, for a
demo deployment only, set `dev: true`.

The same applies to MCP: `/api/mcp` requires a CMS API key, a signed-in session
with `agent.use`, or `CMS_MCP_API_KEY`.

### 2. Roles and permissions replace admin/editor checks

Users carry a `role`: `viewer`, `author`, `editor`, `admin`, or a custom role
from `defineCms({ roles })`. `requireAdmin` and `requireEditor` still exist, but
new code should check permissions:

```ts
import {
  assertCollectionAccess,
  requirePermission,
} from '@tanstack/cms-core/server'

export async function onPublish(request: Request) {
  const session = await requirePermission('content.publish', request)
  assertCollectionAccess(session, 'post', 'publish')
}
```

Authors' saves are now staged in the review queue rather than committed.

### 3. Virtual routes moved and the Vite plugin is required

```diff
-import { cmsVirtualRoutes } from '@tanstack/cms-core/virtual-routes'
+import { cmsVirtualRoutes } from '@tanstack/cms-ui-react/virtual-routes'
+import { tanstackCms } from '@tanstack/cms-ui-react/vite'

 export default defineConfig({
   plugins: [
+    tanstackCms(),
     tailwindcss(),
     tanstackStart({ router: { virtualRouteConfig: cmsVirtualRoutes() } }),
     nitro(),
     viteReact(),
   ],
 })
```

`cmsVirtualRoutes` is no longer exported from the `@tanstack/cms-ui-react` root
entry. `tanstackCms()` keeps the CMS packages out of SSR externals and
dependency pre-bundling, which the published packages need. Regenerate
`routeTree.gen.ts` after upgrading (start the dev server once).

### 4. The HTTP API is versioned

| 0.x | 1.0 |
| --- | --- |
| `GET /api/ops` | `GET /api/cms/v1` (catalog) |
| `POST /api/ops/:name` | `POST /api/cms/v1/ops/:name` |
| (none) | `GET /api/cms/v1/openapi.json` |

Read operations also accept `GET /api/cms/v1/ops/:name?input=<json>`. Replace
hand-written fetch calls with `createCmsClient` from `@tanstack/cms-client`.

Errors have a stable shape and HTTP status:

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "…", "details": {} } }
```

Codes come from `CMS_ERROR_CODES` (`BAD_REQUEST`, `VALIDATION_FAILED`,
`UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `METHOD_NOT_ALLOWED`, `CONFLICT`,
`RATE_LIMITED`, `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`, `NOT_CONFIGURED`,
`INTERNAL`). Server code can throw `CmsError` and test with `isCmsError`.

### 5. Store reads are async and paginated

`getStore()` and `listDocs()` are gone, because they loaded the whole store
into memory. Use the query functions from `@tanstack/cms-core/server`:

| 0.x | 1.0 |
| --- | --- |
| `getStore().documents.post` | `queryDocuments({ collection: 'post', where, sort, limit, offset })` |
| `listDocs('post')` | `queryDocumentSummaries({ collection: 'post', status, search, limit, offset })` |
| `getStore().documents.post[id]` | `readDocument('post', id)` |
| find by slug in one collection | `readDocumentBySlug('post', slug, { publishedOnly: true })` |
| find by slug across collections | `findDocumentBySlug(slug, { preferred: ['page', 'post'] })` |

All of them return promises, and the list queries return a page plus a
`total`.

### 6. AI adapters are passed in

0.x picked Claude and Gemini models itself when `ANTHROPIC_API_KEY` or
`GEMINI_API_KEY` was set. 1.0 has no built-in provider. Pass
`@tanstack/ai` adapters, and read keys inside the factory:

```ts
import { defineCms } from '@tanstack/cms-core'
import { anthropicText } from '@tanstack/ai-anthropic'
import { collections, blockTypes } from './schema'

export const cms = defineCms({
  collections,
  blockTypes,
  ai: {
    textAdapter: () => {
      if (!process.env.ANTHROPIC_API_KEY) return null
      return anthropicText('claude-sonnet-4-6')
    },
  },
})
```

Without an adapter, the AI UI is hidden and AI operations return
`NOT_CONFIGURED`.

### 7. Experimental exports are marked `unstable_`

| 0.x | 1.0 |
| --- | --- |
| `WebMcpBadge` | `unstable_WebMcpBadge` |
| `InteractivePageContent` | `unstable_InteractivePageContent` |
| `InteractivePostContent` | `unstable_InteractivePostContent` |

### 8. Storage and media are pluggable

Nothing changes if you keep the defaults (`<dataDir>/cms.db` and
`<dataDir>/uploads`). `dataDir` now also defaults from `$CMS_DATA_DIR`. To move
to Turso or S3/R2, see [Deploying to Production](./production.md); use
`tanstack-cms export` and `tanstack-cms import` to move content between stores.

### 9. Published documents keep a draft

Saving a published document now stores a draft and leaves the live version in
place until "Publish changes". Code that called `saveDoc` expecting the live
page to change immediately should pass `publish: true`. Saves can also pass
`expectedRevision` and get `CONFLICT` when someone else saved first.

## Versioning policy

From 1.0, TanStack CMS follows [semantic versioning](https://semver.org). All
`@tanstack/cms-*` packages share one version number.

**Public API** (changes only in a major release):

- Every export from a package entry point listed in its `package.json`
  `exports`.
- The `defineCms` config shape and the field, collection, and block definitions.
- The HTTP API under `/api/cms/v1`: paths, inputs, outputs, and error codes.
  Breaking changes ship as `/api/cms/v2`, with `v1` kept for at least one
  major release.
- The `tanstack-cms` CLI commands and flags.
- The storage format: a newer release always opens and migrates a database
  created by an older one. Migrations only move forward, so back up before
  upgrading.

**Not covered** (can change in a minor release):

- Exports prefixed `unstable_`.
- Admin UI markup, styling, and default message wording. Override a route if
  you depend on its markup.
- Internal tables and columns of the SQL storage adapters.

## Support policy

- The latest 1.x minor receives bug fixes and security fixes.
- When 2.0 ships, the last 1.x minor receives security fixes for six months.
- Supported runtimes: active and maintenance LTS versions of Node.js, starting
  at 22.13 (required by `node:sqlite`), plus any runtime supported by
  TanStack Start when you use `libsqlStorage` and `s3Media`.
- Pre-releases (`alpha`, `beta`, `rc`) are published under those npm tags and
  are not supported once the next stage ships.

Report security issues privately through GitHub security advisories on
[TanStack/cms](https://github.com/TanStack/cms/security), not public issues.
