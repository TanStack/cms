---
title: The Eight Seams
id: seams
order: 0
description: "The eight architectural boundaries of TanStack CMS (S1–S8): what each seam is, which application classes stress it hardest, how it fails when a shortcut is taken, and the acceptance test that proves it holds."
keywords:
  - tanstack cms
  - seams
  - architecture
  - canned admin
  - headless ui tools
  - governance
  - actors
  - tenancy
---

The starter classes say what must work. **The seams say where it breaks.**

A seam is a boundary where two parts of the system meet — and where a shortcut on one side silently breaks the other. TanStack CMS has eight, ranked by blast radius: how many application classes break, and how late you find out, if the seam is wrong.

Each seam names the classes that stress it hardest. Those classes are its acceptance tests, not illustrations: a seam without a representative app exercising it is still a hypothesis. The full class list is in [Choosing a Starter](../getting-started/choosing-a-starter); the scope rule for representatives is in [Starter Scope & Banner Apps](../getting-started/starter-scope).

> **The headline seam:** The canned admin must be built **on** the Headless UI Tools, not beside them. If a bespoke app needs a form primitive the canned admin doesn't use — or the canned admin uses a primitive a bespoke app can't get — the seam is wrong.

## S1. Canned Admin ↔ Headless UI Tools — the dogfood seam · CRITICAL

- **The rule:** The canned admin (`/content`, `/edit`, `/review`, `/agent`, `/settings`) may only use public UI-tool primitives from `@tanstack/cms-ui-react/tools`. No private components, no admin-only field editors, no escape hatch a bespoke app cannot also import.
- **Stressed hardest by:** #2 Admin-only · #4 Themed SMB site · #10 Bespoke domain app · #12 Generated app
- **How it fails:** A relation picker or review-diff view ships as an internal component "just for now." The bespoke class then cannot build its review screen from the tools, the generated class cannot generate the same form, and the tools quietly become a second-class API that rots — discovered only when the first bespoke app is already committed.
- **Acceptance test:** A bespoke app's review surface and custom views (the Contact Cards starter at seed scale; the PRM banner app at product scale) are built importing only the public tools package, and the canned admin's dependency list contains no UI primitive that package doesn't export. If either side needs a new primitive, it lands in the tools first and the admin adopts it second.
- **See:** [The Core API, by Task — task 6](../getting-started/core-api-tour#6-build-custom-screens--the-headless-ui-tools), [Build a Bespoke Domain App](../tutorials/bespoke-app)

## S2. Schema ↔ everything downstream — one definition, five surfaces · CRITICAL

- **The rule:** A collection is defined once, with `defineCollection()` inside `defineCms()`. That definition generates the database shape, the API/MCP surface, the admin form, validation, and the search index entry. Downstream surfaces configure presentation; they never redefine fields, types, or relations.
- **Stressed hardest by:** #3 Existing app · #7 Documentation / KB (versioned schema) · #12 Generated app (runtime schema)
- **How it fails:** Each surface keeps a partial copy of the shape — a Zod schema here, a form config there, an MCP tool signature somewhere else. They drift one field at a time until an agent writes data the admin can't display and search can't find. Runtime schema makes drift fatal: any hand-synced copy is stale by construction.
- **Acceptance test:** Add one field to one collection and change nothing else: it appears in the API, as an MCP tool parameter, in the canned admin form, and in search results. Then do the same through the generated class's runtime schema path and confirm the identical propagation.
- **See:** [Collections & Fields](../schema/collections-and-fields), [The Core API, by Task — task 1](../getting-started/core-api-tour#1-model-content--definecms-definecollection-defineblock)

## S3. Every write passes Governance — no direct-write backdoor · CRITICAL

- **The rule:** Human edits, agent writes, imports, front-end submissions, and generated schema changes all enter through the same staging/review path — field-level, reversible, attributed to an actor. "Trusted" callers do not skip it; trust changes who reviews, not whether review exists.
- **Stressed hardest by:** #10 Bespoke domain app · #11 Team internal / ops · #12 Generated app · #13 Directory / listings
- **How it fails:** MCP gets a direct-write shortcut because "the agent is ours," or an import script writes tables directly. The review UI then shows a partial history, revisions disagree with the data, and the promise that everything is staged and nothing is auto-applied becomes unauditable.
- **Acceptance test:** Attempt the same write four ways — admin UI, typed client, MCP tool, bulk import. Each produces an equivalent staged change with actor attribution, and none is visible to readers before approval.
- **See:** [Review Queue & Governance](../agents/review-queue), [The Core API, by Task — task 4](../getting-started/core-api-tour#4-write-content--and-let-governance-do-its-job)

## S4. Actors are not one "user" — staff, member, customer, tenant, agent · HIGH

- **The rule:** Auth is modelled as actor types with different sessions and surface rights, not one user table with role flags. Staff run the CMS; members, customers, and submitters are users of the *site*, not of the CMS; agents act as named, per-agent actors whose writes are attributable and revocable.
- **Stressed hardest by:** #6 Editorial publication · #8 E-commerce · #9 Multi-tenant fleet · #14 Membership / course
- **How it fails:** A paying member's session is a low-privilege staff session, so every new staff capability must remember to exclude members — a privilege leak waiting for a default. Or an agent writes "as the owner," making its changes indistinguishable from the human's in review and audit.
- **Acceptance test:** The actor × surface matrix: for each actor type and each surface (admin, API, MCP, public site), access is explicitly allowed or denied in one table — and a member token, a customer token, and an agent token each fail closed against the canned admin while succeeding at exactly their own surfaces.
- **See:** [Actor Model & Surface Matrix](./actors), [Authentication & Authorization](./authentication)

## S5. API = MCP = Client — one headless contract, three transports · HIGH

- **The rule:** The HTTP API, the typed client, and the MCP tools are generated views of the same operations registry — same validation, same actor checks, same governance (S3), same error shapes. A capability available on one transport is available, identically governed, on the others.
- **Stressed hardest by:** #1 Headless / API-only · #3 Existing app · #10 Bespoke domain app
- **How it fails:** The MCP layer is hand-written "for now" and lags the API by a version: agents see different fields than the app does, validate differently, and — worst case — enforce different permissions. The headless class exists precisely to catch this: with no UI at all, the contract is the product.
- **Acceptance test:** One contract test suite runs unchanged against all three transports, including its negative cases (validation failures, permission denials, staged-write behaviour).
- **See:** [Use TanStack CMS Headlessly](../tutorials/headless), [Shared Operation Registry](../mcp/operations-registry)

## S6. Rendering is three things — themed public, app shell, generated views · HIGH

- **The rule:** Public themed rendering (themes, publications, versioned docs navigation), bespoke app shells (timelines, ops screens, card and graph views), and generated views (kanban/calendar built from metadata) share the data layer only — fetching, caching, actor context. They do not share a component model, and none may impose its model on the others.
- **Stressed hardest by:** #4 Themed SMB site · #7 Documentation / KB · #10 Bespoke domain app · #12 Generated app
- **How it fails:** The theme/block system built for themed sites becomes "the renderer," and a bespoke graph view or a generated kanban is forced through page-builder abstractions — possible, miserable, and the reason bespoke builders quietly route around the CMS entirely.
- **Acceptance test:** Build one screen of each kind against the same collection — a themed page, a bespoke timeline, a generated list view. Each uses the shared data hooks and server functions; none imports another kind's components.
- **See:** [Building Pages & Custom Routes](../schema/building-pages), [Build a Bespoke Domain App](../tutorials/bespoke-app)

## S7. The non-colonizing boundary — CMS inside a host app · HIGH

- **The rule:** Inside a host app, the CMS extends the existing schema and database, reuses the host's auth and session, and mounts its admin inside the host's routing. It owns none of the three. Content import/migration, URL and redirect preservation, and cutover belong to this seam.
- **Stressed hardest by:** #3 Existing app adds CMS later
- **How it fails:** Installation requires adopting the CMS's auth, moving routes under its shell, or running a parallel database with sync. Each requirement is individually reasonable and collectively the "colonize your app" model the wedge exists to invert — the class fails even if every feature works.
- **Acceptance test:** The host-app port checklist: existing routes resolve unchanged, existing sessions stay logged in, the host's migrations and the CMS's coexist in one database, old URLs redirect, and removing the CMS leaves a working site.
- **See:** [Quick Start](../getting-started/quick-start), [Routes in a Package](./routes-in-a-package), [Migration Overview](../migration/overview)

## S8. Tenancy lives below the API — isolation at the query layer · MEDIUM · SEVERE IF WRONG

- **The rule:** For multi-tenant fleets, tenant scoping is enforced where data is read and written — every query carries its tenant — never by filtering in the UI or trusting a client-supplied tenant id. Media and search indexes are partitioned by the same rule. Super-admin is an explicit, audited cross-tenant actor (S4), not the absence of scoping.
- **Stressed hardest by:** #9 Multi-site / multi-tenant / agency fleet
- **How it fails:** One unscoped query — a search endpoint, a media listing, an agent's MCP call — leaks across tenants. Because the fleet class is the agency channel, the leak is between customers, and it retroactively poisons every class running on the fleet.
- **Acceptance test:** A cross-tenant test suite: for every read/write surface including search, media, and MCP, tenant A's actor cannot read, guess, or enumerate tenant B's content — with the UI removed from the loop entirely.
- **See:** [Actor Model & Surface Matrix](./actors), [Storage & Persistence](./storage)

## Considered as seams, demoted to capabilities

Media and Search are needed by most classes, but no class breaks a boundary through them — they are shared services behind S2 (the schema generates the search index entry; media references are data, not copies). Two exceptions are already captured above: tenant partitioning of media and search is part of S8, and faceted search as a directory's primary UI is a rendering concern under S6.

## Lock order — which seams to settle first

Seams are cheap to settle on paper and expensive to settle under other people's code:

1. **S1 + S2 first** — every new admin screen built on a private primitive, and every hand-synced schema copy, is rework with interest.
2. **S3 + S5 as one contract-test suite**, proven against the headless class first — with no UI to hide behind, it is the cheapest place to prove "same write, same governance, every transport."
3. **S7 via a real host-app port**, before promising the wedge.
4. **S4 before member-, customer-, or tenant-facing classes get representatives** — splitting actor types is free while they are greenfield and expensive to retrofit.
5. **S6 + S8 as recorded decisions until their classes are scheduled** — they need to not be accidentally pre-decided by whatever gets built in the meantime.
