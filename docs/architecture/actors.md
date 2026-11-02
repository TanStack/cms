---
title: Actor Model & Surface Matrix (Seam S4)
id: actors
order: 6
description: "How TanStack CMS separates staff, member, customer, submitter, tenant, and per-agent actors across admin, API, MCP, and public surfaces (Seam S4)."
keywords:
  - tanstack cms
  - actors
  - authentication
  - authorization
  - seam s4
  - staff vs member
  - customer auth
  - agent actor
---

Seam **S4** establishes a critical architectural rule:

> **Actors are not one "user" — staff, member, customer, submitter, tenant, and agent actors have distinct sessions and surface rights.**

Staff run the CMS (`/content`, `/review`, `/agent`, `/settings`). Site members (Class #6 `editorial-publication`, Class #14 `membership-course`), store customers (Class #8 `ecommerce-storefront`), and directory submitters (Class #13 `directory-listings`) are users of the *site*, not low-privilege staff members of the CMS. External and in-app agents act as named, per-agent actors (Class #10 `contact-cards`) whose writes are attributable and revocable.

## The Actor × Surface Allow/Deny Matrix

Every actor type is explicitly allowed or denied on each surface. Non-staff tokens (`member`, `customer`, `submitter`, and `agent`) **fail closed** against the canned admin UI while succeeding at their designated surfaces.

| Actor Type | Canned Admin (`/content`, `/review`, `/settings`) | Admin Write API (`saveDoc`, `approveChange`) | Staged Agent / Submission API (`proposeEdit`, `create_document`) | HTTP MCP (`/api/mcp`) | Public / Site Member / Store Surface |
| --- | --- | --- | --- | --- | --- |
| **`staff:admin`** | **ALLOW** (full admin + settings) | **ALLOW** (commit & approve) | **ALLOW** | **ALLOW** | **ALLOW** |
| **`staff:editor`** | **ALLOW** (`/content`, `/review`, `/agent`) | **ALLOW** (draft/publish; no settings) | **ALLOW** | **ALLOW** | **ALLOW** |
| **`staff:author`** | **ALLOW** (`/content` own drafts) | **DENY** direct publish (stages to `/review`) | **ALLOW** (stages to `/review`) | **DENY** (unless granted `agent.use`) | **ALLOW** |
| **`member`** (#6, #14) | **DENY** (fail closed) | **DENY** (fail closed) | **DENY** | **DENY** | **ALLOW** (gated posts, course progress) |
| **`customer`** (#8) | **DENY** (fail closed) | **DENY** (fail closed) | **DENY** | **DENY** | **ALLOW** (persisted cart, own orders) |
| **`submitter`** (#13) | **DENY** (fail closed) | **DENY** (fail closed) | **ALLOW** (scoped listing submission into S3 review) | **DENY** | **ALLOW** (claim & view own listings) |
| **`tenant:admin`** (#9) | **ALLOW** (scoped to own tenant only, S8) | **ALLOW** (scoped to own tenant only, S8) | **ALLOW** (scoped to own tenant) | **ALLOW** (scoped to own tenant) | **ALLOW** (scoped to own tenant) |
| **`super-admin`** (#9) | **ALLOW** (audited cross-tenant actor, S8) | **ALLOW** (audited cross-tenant actor) | **ALLOW** | **ALLOW** | **ALLOW** |
| **`agent:<name>`** (#10) | **DENY** interactive admin UI | **DENY** direct commit or `approveChange` | **ALLOW** (stages to `/review` with `actor: agent:<name>`, S3) | **ALLOW** (with `agent.use` API key) | **ALLOW** (read-only `/ask` or scoped reads) |

## Why Member and Customer Sessions Must Never Be Low-Privilege Staff Roles

If a paying newsletter subscriber (`member`) or storefront buyer (`customer`) is modelled as a CMS staff user with a minimal role, every new staff endpoint or admin screen must remember to exclude them — a privilege leak waiting for a default. Instead:

1. **Staff sessions** resolve via `defineCms({ auth })` to roles with CMS permissions (`content.read`, `content.write`, `content.publish`, `review.decide`, `settings.manage`).
2. **Site actors (`member`, `customer`, `submitter`)** authenticate against their own domain collections or site session cookies and yield `null` (or zero CMS staff permissions) to the canned admin, so `/content`, `/review`, and `/settings` fail closed with `401` / `403`.
3. **Agent actors (`agent:<name>`)** authenticate via scoped API keys (`agent.use` + `content.read` / `content.write` without `review.decide` or `settings.manage`), ensuring every write enters the S3 review queue attributed to the named agent and can never self-approve.

See [Authentication & Authorization](./authentication) and [Review Queue & Governance](../agents/review-queue) for configuration details.
