# Themed SMB Site — Themed marketing / SMB site (class #4)

**Catalog id:** `themed-smb-site` · **Status:** exists · **Audience:** smb-non-dev
**Banner app for this class:** none

## Use this when _(from catalog: useWhen)_

- a business, consultancy, nonprofit, or local service site built from a theme with brochure pages, services, a contact form, and local SEO
- a non-developer edits the site entirely through the canned admin with live preview and block page building
- a WordPress-style marketing site with no member login and no shopping cart

## Do not use this when _(from catalog: doNotUseWhen)_

- mainly one person's static blog and project portfolio — that is #5, personal-blog
- a multi-author publication with paid members and email newsletters — that is #6, editorial-publication
- it sells products with a cart and checkout — that is #8, ecommerce-storefront

## What this starter proves

- Seams: `S1`, `S6`
- Matrix stress cells: `Schema & Data`, `Canned Admin`, `UI Primitives`, `Rendering`, `Media`, `Governance`

## Architecture snapshot

- Auth & actors: staff only
- Rendering: themed public
- Tenancy: single
- Transports used: REST, typed client
- Agent contracts used: /agent

## Scope

**In** _(from catalog: scopeIn)_

- one theme with brochure and service pages
- contact/lead form intake
- live preview and SEO basics (meta, redirects, sitemap)
- canned admin as the entire authoring product with Headless UI Primitives invisible underneath

**Deliberately out** _(from catalog: scopeOut)_

- deep visual page-builder or plugin marketplace
- multi-theme ecosystem
- member accounts or e-commerce transactions

## Requires _(from catalog: requires)_

- database
- staff auth session

## Run it

```bash
pnpm install
pnpm --filter starter-themed-smb-site dev
```

## Acceptance tests

Acceptance instance for seams: `S1`, `S6`.

```bash
pnpm --filter starter-themed-smb-site test:starter
```

## If you are building the full product

Start from this starter and compose any additional mode overlays (`headless-api` or `admin-only`) specified in [`starters/catalog.json`](../catalog.json). For full product patterns, see the reference banner apps in `app/prm` (#10) and `app/base` (#12).
