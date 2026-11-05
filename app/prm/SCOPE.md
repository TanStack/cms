# PRM Scope Provenance (`app/prm`)

`app/prm` is the **PRM banner app** for **Class #10 (Bespoke domain app on the CMS database)**.

> **Reference only — do not clone as a starter.**
> To start a new bespoke domain app in class #10, use the **Contact Cards** starter (`contact-cards` at [`starters/contact-cards/`](../../starters/contact-cards/README.md)). PRM is a complete product whose `PRODUCT`-tagged areas below are specific to this app, not requirements of TanStack CMS.

## Scope provenance tags

Every major area in `app/prm` is tagged either `ARCHITECTURE` (proves a CMS seam / stress cell) or `PRODUCT` (specific to PRM as a standalone product). These keys match the `prm` reference entry in [`starters/catalog.json`](../../starters/catalog.json).

| Area key                    | Tag            | Seam / Rationale                                                                                                          |
| --------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `review-surface`            | `ARCHITECTURE` | **S1** — Review screen built from the public Headless UI Primitives; the only canned-admin surface used by PRM.           |
| `agent-staging`             | `ARCHITECTURE` | **S3** — Agent and import writes enter Governance as staged changes with per-actor attribution.                           |
| `mcp-and-client-parity`     | `ARCHITECTURE` | **S5** — Hosted `/api/mcp`, HTTP REST, and typed client share one operation contract and validation surface.              |
| `card-and-timeline-views`   | `ARCHITECTURE` | **S1 / S6** — Bespoke person cards and interaction timelines built over shared CMS data hooks and Headless UI Primitives. |
| `faceted-people-search`     | `ARCHITECTURE` | **S2 / S6** — First-class faceted search recalling people by what they do.                                                |
| `enrichment-snoop-pipeline` | `PRODUCT`      | Deep-snoop web/AI enrichment and per-field `personSource` provenance — PRM product feature, absent from `contact-cards`.  |
| `groups-and-events-tracker` | `PRODUCT`      | Recurring circles, time-bounded events, per-event roles/talks, and talked-with progress bar — PRM product feature.        |
| `mobile-pocket-capture`     | `PRODUCT`      | Mobile bottom navigation bar and quick `+` capture sheet for on-the-go logging — PRM product feature.                     |
| `prm-data-dir-and-invites`  | `PRODUCT`      | Self-contained `PRM_DATA_DIR` directory layout, snapshot backup CLI, and `/invite/$token` links — PRM product feature.    |
