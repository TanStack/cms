# Contact Cards — Bespoke domain app on the CMS database (class #10)

**Catalog id:** `contact-cards` · **Status:** exists · **Audience:** developer
**Banner app for this class:** prm — reference only, do not clone as a starting point

## Use this when _(from catalog: useWhen)_

- a personal/small-team app over relationship or contact data
- the custom UI is the product; the CMS supplies data, auth and UI primitives
- other agents need MCP access to the same data
- a starting point for a bespoke domain app — this starter, not the PRM banner app

## Do not use this when _(from catalog: doNotUseWhen)_

- a whole team with field-level permissions and approvals — that is #11, team internal / ops
- the schema itself must be definable at runtime by the user — that is #12, generated app (starter: Runtime Tables)
- you want the full PRM product itself — PRM is this class's banner app: a reference entry to read for patterns, never a starter to clone

## What this starter proves

- Seams: `S1`, `S3`, `S5`
- Matrix stress cells: `API/MCP`, `UI Primitives`, `Search`, `Governance`, `Agent`

## Architecture snapshot

- Auth & actors: staff + per-agent actors
- Rendering: bespoke app shell
- Tenancy: single
- Transports used: REST, typed client, MCP
- Agent contracts used: /ask, /agent

## Scope

**In** _(from catalog: scopeIn)_

- people + relationships schema (seed data only)
- one person-card view + one timeline view, built only from the Headless UI Primitives
- staged /agent writes
- /ask read chat
- Review as the only canned-admin surface
- faceted search by what-people-do

**Deliberately out** _(from catalog: scopeOut)_

- public rendering
- member/customer accounts
- multi-tenant isolation
- enrichment / snoop pipeline, relationship-graph and event views, real contact data — all PRM banner product, not starter scope

## Requires _(from catalog: requires)_

- database
- per-agent MCP actors
- a search provider

## Run it

```bash
pnpm install
pnpm --filter starter-contact-cards dev
```

## Acceptance tests

Acceptance instance for seams: `S1`, `S3`, `S5`.

```bash
pnpm --filter starter-contact-cards test:starter
```

## If you are building the full product

Separate banner app — PRM: the full deployable product (enrichment pipeline, cards / timelines / graph views, real contact data). Reference only; do not clone it as a starting point — PRM is too big to be a good starter, which is why this entry exists.
