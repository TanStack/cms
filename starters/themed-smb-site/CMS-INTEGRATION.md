# CMS integration: Themed SMB Site (`themed-smb-site`)

Catalog row #4 (class) · [README](./README.md) · [`starters/catalog.json`](../catalog.json)

## Summary

A brochure site for a local business. It has block-based pages, a services collection, a contact-inquiry inbox, SEO metadata, redirects, a sitemap, and preview tokens. It renders through the public `SiteShell` and `BlocksView` components.

**CMS features it relies on:** blocks, `seoField()` with `seo.siteUrl`, collection `path` functions feeding `buildSitemap`, the `redirect` collection, preview tokens, and `@tanstack/cms-ui-react/site`.

## Files

- [`starters/themed-smb-site/src/cms.definition.ts`](./src/cms.definition.ts): the collections (`definition`). It imports only `@tanstack/cms-core/definition`, so client code and Vite config can load it.
- [`starters/themed-smb-site/src/cms.config.ts`](./src/cms.config.ts): `registerThemedSmbCms()`, with the blocks and SEO config.
- [`starters/themed-smb-site/src/cms.renderers.tsx`](./src/cms.renderers.tsx): the React renderer for `serviceCallout` (`defineRenderers`).
- [`starters/themed-smb-site/src/theme.tsx`](./src/theme.tsx): `SmbBrochurePage`, built on `SiteShell` and `BlocksView`.
- [`starters/themed-smb-site/tests/seam.test.ts`](./tests/seam.test.ts): the S1/S6 suite.

## Features used

### Collections and fields

- `page` has `title`, `slug`, `blocks` (type `blocks`), and `seoField()`. Its `path` is `/` for id `home` and `/<slug>` otherwise.
- `service` has `title`, `summary`, and `priceRange`, with `path` `/services/<id>`.
- `contactInquiry` has `name`, `email` (email), and `message` (textarea).
- `redirect` has `from`, `to`, and `permanent`.

### Blocks

- `hero` has `heading`, `subheading`, and `ctaLabel`. `serviceCallout` has `headline` and `phone`. Both are defined with `defineBlock` and stored on `page.blocks` as `{ _type, …fields }`. `hero` uses the built-in renderer; `serviceCallout` renders with the component in `cms.renderers.tsx`, so the config stays data only.

### Writes, review, and revisions

- Pages are seeded with `commitDocument`. Inquiries are created through the built-in `save` op with `create: true` as drafts (`published: false`), so they stay out of public reads.

### Auth, roles, and access

- `auth.getUser` maps the `x-cms-role` header to a role, defaults to `admin` when the header is missing, and returns `null` only for `anonymous`.

### Admin UI and UI primitives

- `columnFields('service')` checks that the admin list columns come from the schema (S1).

### Public rendering and SEO

- `theme.tsx` renders the page title plus `BlocksView` inside `SiteShell`, passing the starter's `renderers`. It imports only `@tanstack/cms-ui-react/site` (S6).
- `seo.siteUrl` combined with each collection's `path` gives `buildSitemap()` its URLs.
- `createPreviewToken` and `verifyPreviewToken` issue and check a 5-minute preview token for `page/home`.

## Not used, or left to the app

- **No public intake endpoint.** The test posts the inquiry as `x-cms-role: editor`. A real contact form needs a `defineOp({ access: 'public' })`, or a server function that commits on the visitor's behalf, plus spam protection.
- No route mount (`createRoutes`), preview route, or `resolveRedirect` call. The redirects collection exists but nothing reads it.
- No media or image fields, theme config (`defineCms({ theme })`), hooks, search, AI, or import/export.
- Missing `x-cms-role` means admin, which is a demo-only default.

## Where the README and code disagree

- The catalog lists `Media` as a stress cell, but no field uses media.
- "Live preview" is covered only by issuing and verifying the token. No preview page renders a draft.
- The README's "Run it" (`dev`) runs `tsx src/cms.config.ts`, which exits without serving anything.

## Docs

- [`docs/schema/blocks-and-rendering.md`](../../docs/schema/blocks-and-rendering.md): `defineBlock`, `BlocksView`.
- [`docs/schema/building-pages.md`](../../docs/schema/building-pages.md): public routes, `cmsHead()`.
- [`docs/schema/collections-and-fields.md`](../../docs/schema/collections-and-fields.md): SEO fields and redirects.
- [`docs/api/routes-and-endpoints.md`](../../docs/api/routes-and-endpoints.md): sitemap, robots, and redirects.
- [`docs/api/cms-ui-react.md`](../../docs/api/cms-ui-react.md): `SiteShell`.
- [`docs/schema/theming-and-variants.md`](../../docs/schema/theming-and-variants.md).
