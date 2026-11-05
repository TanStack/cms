# Data (TanStack Base) Scope Provenance (`app/base`)

`app/base` is the **Data banner app** for **Class #12 (Generated app — user/AI-defined schema, forms & views)**.

> **Reference only — do not clone as a starter.**
> To start a new runtime-schema generated app in class #12, use the **Runtime Tables** starter (`runtime-tables` at [`starters/runtime-tables/`](../../starters/runtime-tables/README.md)). `app/base` is a complete self-hosted database appliance whose `PRODUCT`-tagged areas below are specific to this app, not requirements of TanStack CMS.

## Scope provenance tags

Every major area in `app/base` is tagged either `ARCHITECTURE` (proves a CMS seam / stress cell) or `PRODUCT` (specific to the Data / TanStack Base appliance). These keys match the `data` reference entry in [`starters/catalog.json`](../../starters/catalog.json).

| Area key                             | Tag            | Seam / Rationale                                                                                                                                      |
| ------------------------------------ | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime-schema-storage`             | `ARCHITECTURE` | **S2** — Database-stored collection and field definitions propagating at runtime to API, MCP, admin forms, and search.                                |
| `reviewed-schema-changes`            | `ARCHITECTURE` | **S3** — Runtime schema additions and edits enter Governance review before publishing.                                                                |
| `generated-collection-views`         | `ARCHITECTURE` | **S1 / S6** — Metadata-driven forms and TanStack DB live-query collection views built from the Headless UI Primitives.                                |
| `events-and-snippets`                | `ARCHITECTURE` | **S3** — Deterministic Code Mode snippet execution composing with Governance outside the isolate.                                                     |
| `coffee-shop-template-onboarding`    | `PRODUCT`      | Pre-seeded coffee-shop schema, low-stock comparisons, and guided shop preferences wizard — Data banner product feature, absent from `runtime-tables`. |
| `appliance-docker-tailnet-packaging` | `PRODUCT`      | Self-hosted Docker Compose, Tailscale sidecar (`compose.tailnet.yaml`), and `CMS_DATA_DIR` appliance runtime — Data banner product feature.           |
