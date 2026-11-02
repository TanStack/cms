# Directory Listings — Directory / listings / marketplace (class #13)

**Catalog id:** `directory-listings` · **Status:** exists · **Audience:** both
**Banner app for this class:** none

## Use this when *(from catalog: useWhen)*

- strangers submit listings (a local business directory, job board, or classifieds site) that require moderation or claiming
- faceted and location/geo search is the primary homepage experience
- listings have an external submitter account and a moderation lifecycle

## Do not use this when *(from catalog: doNotUseWhen)*

- all listings or items are authored by the site's own staff — use #4 (themed-smb-site) or #8 (ecommerce-storefront) if items are sold
- visitors buy products through a shopping cart and checkout — that is #8, ecommerce-storefront

## What this starter proves

- Seams: `S3`, `S4`, `S6`
- Matrix stress cells: `Schema & Data`, `API/MCP`, `UI Tools`, `Rendering`, `Media`, `Search`, `Auth & Actors`, `Governance`, `Bespoke / Generated`

## Architecture snapshot

- Auth & actors: staff + external listing submitter
- Rendering: themed public + faceted search homepage
- Tenancy: single
- Transports used: REST, typed client
- Agent contracts used: none

## Scope

**In** *(from catalog: scopeIn)*

- untrusted front-end listing submissions entering the S3 moderation/review queue
- listing claim flow by external submitter actor (S4)
- faceted + location search as the primary homepage UI (S6)

**Deliberately out** *(from catalog: scopeOut)*

- two-sided marketplace escrow or split payouts
- automated paid featuring auctions
- messaging between buyers and listing owners

## Requires *(from catalog: requires)*

- database
- search provider with facets
- submitter actor auth

## Run it

```bash
pnpm install
pnpm --filter starter-directory-listings dev
```

## Acceptance tests

Acceptance instance for seams: `S3`, `S4`, `S6`.

```bash
pnpm --filter starter-directory-listings test:starter
```

## If you are building the full product

Start from this starter and compose any additional mode overlays (`headless-api` or `admin-only`) specified in [`starters/catalog.json`](../catalog.json). For full product patterns, see the reference banner apps in `app/prm` (#10) and `app/base` (#12).
