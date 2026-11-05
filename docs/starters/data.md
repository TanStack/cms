---
title: Data Banner App (Class #12 Reference)
id: data-banner-reference
order: 2
description: "Reference guide and scope provenance for Data / TanStack Base (app/base), the Class #12 banner app. Read for patterns; start new projects from Runtime Tables (runtime-tables)."
keywords:
  - tanstack cms
  - data
  - tanstack base
  - runtime-tables
  - generated app
  - runtime schema
  - banner app
---

> **Reference only — read for patterns, do not clone as a starting point.**
> If you are starting a new runtime-schema generated app in **Class #12 (Generated app — user/AI-defined schema, forms & views)**, start from the **Runtime Tables** starter (`runtime-tables` at [`starters/runtime-tables/`](https://github.com/TanStack/cms/blob/main/starters/runtime-tables/README.md)), never from `app/base`.

## Why Data (`app/base`) and Runtime Tables are Separate

`app/base` (TanStack Base) is the **Data** banner app for Class #12: a full, self-hosted AI-customizable database appliance seeded as a coffee-shop operational system with Docker and Tailscale packaging. Under the [naming rule](../getting-started/starter-scope), `"Data"` refers exclusively to this banner app.

The **Runtime Tables** starter (`runtime-tables`) carries the core Class #12 architecture in miniature without the coffee-shop appliance surface:

1. Runtime schema defined and mutated in plain language with no code deploy (`S2`).
2. Metadata-generated forms and views built from the public Headless UI Primitives (`S1`, `S6`).
3. Schema mutations themselves staged and approved through Governance (`S3`).
4. Immediate runtime propagation of new fields to the HTTP API, MCP tool parameters, admin form, and search index (`S2`).

## Scope Provenance (`app/base/SCOPE.md`)

Every major area of `app/base` is tagged `ARCHITECTURE` (shared with `runtime-tables` to prove a CMS seam) or `PRODUCT` (specific to the Data banner app):

| Area Key | Provenance | Seam / Notes |
| --- | --- | --- |
| `runtime-schema-storage` | `ARCHITECTURE` | **S2** — Database-stored collection and field definitions propagating at runtime to API, MCP, admin, and search. |
| `reviewed-schema-changes` | `ARCHITECTURE` | **S3** — Schema mutations staged through Governance review before publishing. |
| `generated-collection-views` | `ARCHITECTURE` | **S1 / S6** — Metadata-driven forms and TanStack DB live-query table views from Headless UI Primitives. |
| `events-and-snippets` | `ARCHITECTURE` | **S3** — Deterministic Code Mode snippet execution composing with Governance outside the isolate. |
| `coffee-shop-template-onboarding` | `PRODUCT` | Pre-seeded coffee-shop schema, low-stock comparisons, and guided shop preferences wizard — Data banner product only, absent from `runtime-tables`. |
| `appliance-docker-tailnet-packaging` | `PRODUCT` | Self-hosted Docker Compose, Tailscale sidecar, and `CMS_DATA_DIR` appliance runtime — Data banner product only. |

See [Choosing a Starter](../getting-started/choosing-a-starter) and [Starter Scope & Banner Apps](../getting-started/starter-scope).
