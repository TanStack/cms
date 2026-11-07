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

> **Actors are not one "user" — the CMS's own actors (staff and agent) and the host app's actors (member, customer, submitter) have distinct sessions and surface rights.**

Two groups of actors meet at the CMS boundary:

- **The CMS's own actors.** **Staff** run the CMS (`/content`, `/review`, `/agent`, `/settings`) with CMS roles (`viewer`, `author`, `editor`, `admin`). **Agents** — external (`/api/mcp`) or in-app (`/agent`, the editing agent) — act under a CMS identity too: either **on behest of** a signed-in staff user, or under their **own credential-bound** agent identity (an `agent.use` API key). Agent writes are attributable (`actor: mcp:<agent>`) and revocable.
- **The host app's actors.** Site **members** (Class #6 `editorial-publication`, #14 `membership-course`), store **customers** (#8 `ecommerce-storefront`), and directory **submitters** (#13 `directory-listings`) are users of the *host site*, not low-privilege CMS staff. The CMS holds no session for them and **fails closed** against them on every staff surface.

## The Actor × Surface Allow/Deny Matrix

Every actor type is explicitly allowed or denied on each surface. Host-app actors (`member`, `customer`, `submitter`) **fail closed** against the canned admin UI and MCP while succeeding at their designated site surfaces.

| Actor Type | Canned Admin (`/content`, `/review`, `/settings`) | Admin Write API (`save`, `approveChange`) | Staged Agent / Submission API (`proposeEdit`, `save_document`) | HTTP MCP (`/api/mcp`) | Public / Site Member / Store Surface |
| --- | --- | --- | --- | --- | --- |
| **`staff:admin`** | **ALLOW** (full admin + settings) | **ALLOW** (commit & approve) | **ALLOW** | **ALLOW** (`agent.use`) | **ALLOW** |
| **`staff:editor`** | **ALLOW** (`/content`, `/review`, `/agent`) | **ALLOW** (draft/publish; no settings) | **ALLOW** | **ALLOW** (`agent.use`) | **ALLOW** |
| **`staff:author`** | **ALLOW** (`/content` own drafts) | **DENY** direct publish (stages to `/review`) | **ALLOW** (stages to `/review`) | **ALLOW** (`agent.use` is a default author permission) | **ALLOW** |
| **`staff:viewer`** | **ALLOW** (read-only) | **DENY** (fail closed) | **DENY** | **DENY** (no `agent.use`) | **ALLOW** |
| **`agent:<name>`** (#10) | **DENY** interactive admin UI | governed by the document state strategy + permissions + audit (actor-neutral; no agent floor) | **ALLOW** (stages to `/review` with `actor: mcp:<name>`, S3) | **ALLOW** (credential-bound `agent.use` key, or on behest of a staff session) | **ALLOW** (read-only `/ask` or scoped reads) |
| **`member`** (#6, #14) | **DENY** (fail closed) | **DENY** (fail closed) | **DENY** | **DENY** | **ALLOW** (gated posts, course progress) |
| **`customer`** (#8) | **DENY** (fail closed) | **DENY** (fail closed) | **DENY** | **DENY** | **ALLOW** (persisted cart, own orders) |
| **`submitter`** (#13) | **DENY** (fail closed) | **DENY** (fail closed) | **ALLOW** (scoped listing submission into S3 review) | **DENY** | **ALLOW** (claim & view own listings) |
| **`tenant:admin`** / **`super-admin`** (#9) | _future (S8)_ | _future (S8)_ | _future (S8)_ | _future (S8)_ | _future (S8)_ |

> **Tenancy (S8) is not yet implemented.** The `tenant:admin` / `super-admin` rows describe the planned design (tenant scoping below the API on the single Postgres engine), tracked as a first contributor issue. Do not treat tenant actors as an existing capability.

Publish is **actor-neutral**: an agent publishes exactly where the collection's document state strategy and the caller's permissions allow (there is no agent-publish floor). Governance is the strategy + permissions + audit log. See [Review Queue & Governance](../agents/review-queue).

## Why Member and Customer Sessions Must Never Be Low-Privilege Staff Roles

If a paying newsletter subscriber (`member`) or storefront buyer (`customer`) is modelled as a CMS staff user with a minimal role, every new staff endpoint or admin screen must remember to exclude them — a privilege leak waiting for a default. Instead:

1. **Staff sessions** resolve via `defineCms({ auth })` to CMS roles (`viewer`, `author`, `editor`, `admin`). `author` and `editor` include `agent.use` by default, so they may drive the agent and MCP; `viewer` may not.
2. **Host-app actors (`member`, `customer`, `submitter`)** authenticate against their own domain collections or site session cookies and yield `null` (or zero CMS staff permissions) to the canned admin, so `/content`, `/review`, and `/settings` fail closed with `401` / `403`.
3. **Agent actors** authenticate via scoped API keys (`agent.use` + `content.read` / `content.write` without `review.decide` or `settings.manage`), or act on behest of a signed-in staff session. Either way the agent identity is **bound to the credential, never to a self-asserted request header**, so review-queue attribution is trustworthy by construction.

See [Authentication & Authorization](./authentication) and [Review Queue & Governance](../agents/review-queue) for configuration details.
