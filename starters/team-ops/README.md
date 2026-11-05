# Team Ops — Team internal / ops app (class #11)

**Catalog id:** `team-ops` · **Status:** exists · **Audience:** both
**Banner app for this class:** none

## Use this when _(from catalog: useWhen)_

- a staff-only inventory, job-tracking, or approvals app for a team with zero public website
- multi-user concurrency, field-level RBAC, an approval chain, and an audit trail are required from day one
- custom operational screens combined with the canned admin for a team where who-can-change-what matters

## Do not use this when _(from catalog: doNotUseWhen)_

- a personal or single-owner bespoke app without field-level RBAC or multi-step team approval chains — that is #10, contact-cards
- non-developers must invent new tables and fields at runtime without code changes — that is #12, runtime-tables
- the team can work entirely inside the unmodified canned admin — that is #2, admin-only mode

## What this starter proves

- Seams: `S1`, `S3`, `S4`, `S6`
- Matrix stress cells: `Schema & Data`, `API/MCP`, `Canned Admin`, `UI Primitives`, `Search`, `Auth & Actors`, `Governance`, `Bespoke / Generated`

## Architecture snapshot

- Auth & actors: staff (multi-user field-level RBAC)
- Rendering: bespoke app shell (no public surface)
- Tenancy: single
- Transports used: REST, typed client
- Agent contracts used: /agent

## Scope

**In** _(from catalog: scopeIn)_

- one team workflow (inventory / job tracking) with zero public surface
- field-level RBAC across team roles (S4)
- one multi-step approval chain through Governance (S3)
- immutable audit trail of field changes and approvals

**Deliberately out** _(from catalog: scopeOut)_

- public rendering, SEO, or anonymous traffic
- runtime user-defined schema mutation (belongs to #12)
- general-purpose internal-tools builder platform

## Requires _(from catalog: requires)_

- database
- multi-user staff auth with field-level RBAC
- audit log storage

## Run it

```bash
pnpm install
pnpm --filter starter-team-ops dev
```

## Acceptance tests

Acceptance instance for seams: `S1`, `S3`, `S4`, `S6`.

```bash
pnpm --filter starter-team-ops test:starter
```

## If you are building the full product

Start from this starter and compose any additional mode overlays (`headless-api` or `admin-only`) specified in [`starters/catalog.json`](../catalog.json). For full product patterns, see the reference banner apps in `app/prm` (#10) and `app/base` (#12).
