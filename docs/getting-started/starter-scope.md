---
title: Starter Scope & Banner Apps
id: starter-scope
order: 5
description: "How TanStack CMS scopes its 14 example starters, why PRM and Data are separate banner reference apps, and how scope provenance prevents product creep."
keywords:
  - tanstack cms
  - starter scope
  - banner apps
  - contact cards
  - runtime tables
  - prm
  - tanstack base
---

Every row in the 14-row TanStack CMS catalog ([`starters/catalog.json`](https://github.com/TanStack/cms/blob/main/starters/catalog.json)) has a strict architectural cut. This page explains the build-scope rule, how starters differ from banner apps, the naming rule, and how `scopeProvenance` tags keep product features from leaking into CMS requirements.

## The Build-Scope Rule

The default build scope for all 14 rows is an **example starter app**:

> **Enough app to show the architecture for that type of app — and to run its seam acceptance tests — and no more.**

A starter has two jobs:

1. **Prove its architectural seams** (`S1`–`S8`) at seed scale with one or two collections, the happy path, and the failure path the seam cares about.
2. **Be a clean starting point** that a developer or agent can clone from a fresh checkout without having to rip out demo scaffolding or product features.

Each starter's [`catalog.json`](https://github.com/TanStack/cms/blob/main/starters/catalog.json) entry and `README.md` list its cut under `scopeIn` and `scopeOut`. Anything in `scopeOut` is deliberately absent — an agent or contributor must not treat `scopeOut` items as missing features to add unasked. A blog starter (`personal-blog`, #5) that grows paid memberships and newsletters is quietly rebuilding `editorial-publication` (#6).

## Banner Apps vs. Starters

Two classes have both a small starter and a separate, full-depth **banner app**:

| Class | Starter (clone to start a project) | Banner App (reference only — do not clone) |
| --- | --- | --- |
| **#10 Bespoke domain app on the CMS database** | **Contact Cards** (`contact-cards` at `starters/contact-cards/`) | **[PRM](../starters/prm)** (`prm` at `app/prm/`) |
| **#12 Generated app — user/AI-defined schema, forms & views** | **Runtime Tables** (`runtime-tables` at `starters/runtime-tables/`) | **[Data](../starters/data)** (`data` at `app/base/`) |

A banner app is a complete, deployable product budgeted for sustained dogfooding. Because a real product keeps growing (enrichment pipelines, event trackers, appliance packaging), it becomes too large to be a good starter: anyone cloning it would inherit its product surface and have to untangle product from architecture before writing their own code.

### The Promotion Rule

A class receives a banner app only by an explicit architectural decision that names it. A starter never becomes a banner app by gradually accumulating features, and banner depth on #10 and #12 does not raise the scope bar for the other twelve starters.

## The Naming Rule: One Name, One App

Banner app names are reserved:

- **`"PRM"` names the #10 banner app (`app/prm`) only.** The #10 starter is **Contact Cards** (`contact-cards`).
- **`"Data"` names the #12 banner app (`app/base`) only.** The #12 starter is **Runtime Tables** (`runtime-tables`).
- **`tanstack.com` is a named dogfood instance of #3 (`existing-app`),** not a class or starter name of its own.

Because `"Data"` is reserved for the #12 banner app, the pre-existing TanStack DB examples were renamed from `data-markdown`, `data-sqlite`, and `data-ecommerce` to `examples/db-markdown`, `examples/db-sqlite`, and `examples/db-federated` so `"Data"` refers to a single app across the repo, catalog, and docs.

## Scope Provenance Tags (`ARCHITECTURE` vs. `PRODUCT`)

Inside each banner app ([PRM](../starters/prm) and [Data](../starters/data)), every major area is tagged with `scopeProvenance` in both [`starters/catalog.json`](https://github.com/TanStack/cms/blob/main/starters/catalog.json) and the app's own `SCOPE.md` file:

- **`ARCHITECTURE`** — proves a TanStack CMS capability and names the seam (`S1`–`S8`) it exercises. Both the class's starter and the banner app implement this combination.
- **`PRODUCT`** — exists only for that banner app as a standalone product (for example, PRM's deep-snoop enrichment pipeline or Data's coffee-shop onboarding wizard). It is **not** a CMS requirement and is excluded from the class's starter.

See [Choosing a Starter](./choosing-a-starter) to walk the decision flowchart for your project.
