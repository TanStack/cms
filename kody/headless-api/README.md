# @tanstack/cms-starter-headless-api

A TanStack CMS headless backend — REST, a typed client, and MCP over a single
schema — running as a hosted Kody package app, with external Postgres as the
only infrastructure you bring.

## Intent

Run a TanStack CMS headless backend (REST + typed client + MCP over one schema)
as a hosted Kody app, with Postgres as the only infrastructure you bring. This
is the platform-proof starter: it establishes the dependency, storage, secret,
and job wiring that the UI starters (blog, contact-cards, themed-smb-site)
reuse unchanged. It is API-only — there is no admin UI and no public site; API
consumers and agents authenticate with a role and talk to one content schema
over three transports.

## Prerequisites

- A Postgres database. Put its connection string in the Kody package secret
  **`CMS_DATABASE_URL`** (never in source — see `src/secrets.ts`).
- The pkg-pr-new preview builds of `@tanstack/cms-core`, `-api`, `-client`, and
  `-store-postgres` (the `package.json` dependency URLs are pinned on go-day;
  see `GO-DAY.md`).

## Setup

1. Pin the four `@tanstack/cms-*` dependency URLs in `package.json` to the
   pkg-pr-new refs the Preview CI job reports.
2. Set the `CMS_DATABASE_URL` package secret.
3. Publish via the git lane (`packageGetGitRemote` → push →
   `packagePublishExternalPush`).

## How you know it's working

- `GET`/`POST` to `/api/cms/v1/ops/*` with an `x-cms-role` header reads and
  stages writes against the one content schema.
- `POST /api/mcp` lists and calls the same operations as MCP tools.
- Writes stage into governance and become visible after approval.
- The `cms-outbox-drain` and `cms-scheduler-tick` jobs run every 5 minutes.

The `scripts/local-smoke.mts` script proves all of this locally against a real
Postgres (see `AGENTS.md`).
