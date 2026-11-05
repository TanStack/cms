# Admin-Only CMS — Admin-only CMS — no frontend (class #2)

**Catalog id:** `admin-only` · **Status:** exists · **Audience:** both
**Banner app for this class:** none

## Use this when _(from catalog: useWhen)_

- an ops or content team manages all data solely inside the canned admin (/content, /review, /agent) with no public site and no custom screens
- applied as a mode overlay to the parts of a project that are pure data management run from the canned admin

## Do not use this when _(from catalog: doNotUseWhen)_

- you need even one domain-specific screen the generated admin cannot produce (a timeline, graph, or ops board) — that is #10 (contact-cards) or #11 (team-ops)
- there is no UI at all and callers only use REST or MCP — that is #1, headless-api mode

## What this starter proves

- Seams: `S1`, `S2`, `S3`
- Matrix stress cells: `Schema & Data`, `Canned Admin`, `UI Primitives`, `Media`, `Search`, `Auth & Actors`, `Governance`, `Agent`

## Architecture snapshot

- Auth & actors: staff only
- Rendering: none (canned admin only)
- Tenancy: single
- Transports used: REST, typed client
- Agent contracts used: /agent

## Scope

**In** _(from catalog: scopeIn)_

- canned admin (/content, /review, /agent) over a representative schema
- search, filter, bulk edit, and relations in the generated UI
- S1 dogfood baseline where the canned admin uses only public Headless UI Primitives

**Deliberately out** _(from catalog: scopeOut)_

- public site routes
- custom domain screens
- ops-product polish beyond generated-UI completeness

## Requires _(from catalog: requires)_

- database
- staff auth session

## Run it

```bash
pnpm install
pnpm --filter starter-admin-only dev
```

## Acceptance tests

Acceptance instance for seams: `S1`, `S2`, `S3`.

```bash
pnpm --filter starter-admin-only test:starter
```

## If you are building the full product

Start from this starter and compose any additional mode overlays (`headless-api` or `admin-only`) specified in [`starters/catalog.json`](../catalog.json). For full product patterns, see the reference banner apps in `app/prm` (#10) and `app/base` (#12).
