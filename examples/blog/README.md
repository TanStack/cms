# Personal Blog & Portfolio — Personal blog & portfolio (class #5)

**Catalog id:** `personal-blog` · **Status:** exists · **Audience:** both
**Banner app for this class:** none

`examples/blog` is the existing representative for **class #5 (`personal-blog`)** — a single-author static blog and portfolio — and also serves as the dogfood baseline for **mode #2 (`admin-only`)** (`/content`, `/review`, `/agent`).

## Held scope line

This example is held at class #5 scope: single author, static/SSG rendering, RSS, taxonomy, block pages, and on-page AI editing. Multi-author editorial workflows, member accounts, paywalls, and email newsletter delivery belong to **class #6 (`editorial-publication`)** and must not be added here.

## Use this when _(from catalog: useWhen)_

- a solo writer or creator wants a static blog plus project portfolio
- single-author, read-mostly publishing with SSG rendering, RSS, and tags/categories
- the cheapest possible publishing setup with near-zero operational overhead

## Do not use this when _(from catalog: doNotUseWhen)_

- several authors, an editorial draft-review-schedule workflow, paid member tiers, or email newsletter issues — that is #6, editorial-publication
- a business brochure site edited through a theme with lead-capture forms — that is #4, themed-smb-site
- product-versioned documentation with hierarchical sidebar navigation — that is #7, documentation-kb

## What this starter proves

- Seams: `S1`, `S2`, `S6` — canned admin built over the shared UI primitives (`S1`), single collection definition propagating to API, MCP, admin, and search (`S2`), and public rendering sharing only data hooks with the admin (`S6`).
- Matrix stress cells: `Canned Admin`, `Rendering`, `Media`

## Scope

**In** _(from catalog: scopeIn)_

- single-author posts and pages
- static/SSG rendering, RSS feed, and taxonomy
- canned admin authoring and on-page AI editing

**Deliberately out** _(from catalog: scopeOut)_

- member accounts or paywalls (belongs to #6)
- bulk email newsletter delivery (belongs to #6)
- multi-author editorial review pipelines

## Requires _(from catalog: requires)_

- database

## Run it

```bash
pnpm install
pnpm --filter blog dev
```

## Acceptance tests

```bash
pnpm --filter blog test:e2e
```
