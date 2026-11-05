---
title: PRM Banner App (Class #10 Reference)
id: prm-banner-reference
order: 1
description: "Reference guide and scope provenance for PRM (app/prm), the Class #10 banner app. Read for patterns; start new projects from Contact Cards (contact-cards)."
keywords:
  - tanstack cms
  - prm
  - contact-cards
  - bespoke domain app
  - banner app
---

> **Reference only — read for patterns, do not clone as a starting point.**
> If you are starting a new bespoke domain app in **Class #10 (Bespoke domain app on the CMS database)**, start from the **Contact Cards** starter (`contact-cards` at [`starters/contact-cards/`](https://github.com/TanStack/cms/blob/main/starters/contact-cards/README.md)), never from `app/prm`.

## Why PRM and Contact Cards are Separate

`app/prm` is the full, deployable **Personal Relationship Manager** product built on TanStack CMS, TanStack Start, TanStack DB, TanStack Search, and TanStack AI. Because it is a real product used to manage real contacts, it carries product workflows (deep-snoop enrichment, groups and time-bounded events, mobile pocket capture, `PRM_DATA_DIR` backups, and family/team invite links) that a new bespoke domain app would otherwise have to rip out.

The **Contact Cards** starter (`contact-cards`) keeps all six architectural parts of Class #10 at seed scale and stops there:

1. A domain schema (`people` + `relationships`) defined in code on the CMS database.
2. A bespoke domain UI — one card view and one timeline view — built only from the public Headless UI Primitives (`S1`, `S6`).
3. The canned admin mounted for **Review only** (`/review`) and nothing else (`S1`).
4. The agent surface split the #10 way: staged `/agent` writes approved in Review (`S3`) plus a read-only `/ask` chat.
5. Per-agent MCP actors reaching the same data through the same operations and governance (`S3`, `S4`, `S5`).
6. Faceted search by what-people-do as a first-class view (`S2`, `S6`).

## Scope Provenance (`app/prm/SCOPE.md`)

Every major area of `app/prm` is tagged `ARCHITECTURE` (shared with `contact-cards` to prove a CMS seam) or `PRODUCT` (specific to the PRM banner app):

| Area Key | Provenance | Seam / Notes |
| --- | --- | --- |
| `review-surface` | `ARCHITECTURE` | **S1** — Review screen built from the public Headless UI Primitives; the only canned-admin surface used. |
| `agent-staging` | `ARCHITECTURE` | **S3** — Agent and import writes enter Governance as staged changes with per-actor attribution. |
| `mcp-and-client-parity` | `ARCHITECTURE` | **S5** — Hosted `/api/mcp`, HTTP REST, and typed client share one operation contract. |
| `card-and-timeline-views` | `ARCHITECTURE` | **S1 / S6** — Bespoke person cards and interaction timelines over shared data hooks and UI primitives. |
| `faceted-people-search` | `ARCHITECTURE` | **S2 / S6** — First-class faceted search recalling people by what they do. |
| `enrichment-snoop-pipeline` | `PRODUCT` | Deep-snoop web/AI enrichment and per-field `personSource` provenance — PRM product only, absent from `contact-cards`. |
| `groups-and-events-tracker` | `PRODUCT` | Recurring circles, time-bounded events, and talked-with progress bar — PRM product only. |
| `mobile-pocket-capture` | `PRODUCT` | Mobile bottom navigation bar and quick `+` capture sheet — PRM product only. |
| `prm-data-dir-and-invites` | `PRODUCT` | Standalone `PRM_DATA_DIR` layout, snapshot backup CLI, and `/invite/$token` links — PRM product only. |

See [Choosing a Starter](../getting-started/choosing-a-starter) and [Starter Scope & Banner Apps](../getting-started/starter-scope).
