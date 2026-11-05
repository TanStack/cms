# Existing App Adds CMS — Existing app adds CMS later (class #3)

**Catalog id:** `existing-app` · **Status:** exists · **Audience:** developer
**Banner app for this class:** none

## Use this when _(from catalog: useWhen)_

- an app or site already exists and the CMS must live inside it, reusing its database, login, and routing
- adding a blog, help centre, or marketing pages to a running TanStack Start SaaS app without replacing its shell
- porting an existing production site such as tanstack.com to TanStack CMS in place

## Do not use this when _(from catalog: doNotUseWhen)_

- starting a brand-new greenfield project with no existing database, auth session, or route tree — pick the content or app class directly (#4–#14)
- running many separate tenant sites from one deployment — that is #9, multi-tenant-fleet

## What this starter proves

- Seams: `S2`, `S5`, `S7`
- Matrix stress cells: `Schema & Data`, `API/MCP`, `UI Primitives`, `Auth & Actors`, `Governance`, `Bespoke / Generated`

## Architecture snapshot

- Auth & actors: staff (reusing host session)
- Rendering: bespoke app shell + embedded CMS routes
- Tenancy: single
- Transports used: REST, typed client, MCP
- Agent contracts used: /ask, /agent

## Scope

**In** _(from catalog: scopeIn)_

- small existing Start app gaining a blog and help section on its own DB and session
- schema extension coexisting with host migrations
- admin mounted inside the host routing without taking over the app shell
- URL and redirect preservation checklist (S7)

**Deliberately out** _(from catalog: scopeOut)_

- standaloneCMS auth replacing the host login
- parallel CMS database requiring sync
- full tanstack.com production scale inside the starter

## Requires _(from catalog: requires)_

- existing TanStack Start host app
- host database
- host auth/session source

## Run it

```bash
pnpm install
pnpm --filter starter-existing-app dev
```

## Acceptance tests

Acceptance instance for seams: `S2`, `S5`, `S7`.

```bash
pnpm --filter starter-existing-app test:starter
```

## If you are building the full product

Start from this starter and compose any additional mode overlays (`headless-api` or `admin-only`) specified in [`starters/catalog.json`](../catalog.json). For full product patterns, see the reference banner apps in `app/prm` (#10) and `app/base` (#12).
