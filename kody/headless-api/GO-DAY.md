# Go-day deltas — headless-api

Built and validated two ways: (1) node + real Postgres via
`scripts/local-smoke.mts` → SMOKE PASS (CMS logic, auth, governance, jobs);
(2) **`kody dev` (local workerd)** — see "What kody dev proved" below.

## What `kody dev` already proved (local workerd, no publish)

- ✅ **The CMS graph bundles and boots under workerd** (same esbuild path as
  publish). The `{ fetch }` entry loads and the CMS API handler serves — `GET /`
  returns the CMS's own `404 {"code":"NOT_FOUND"}`.
- ✅ **`kody.jobs` manifest schema confirmed** (kody dev validated it):
  `"schedule": { "type": "interval", "every": "5m" }` (or
  `{ "type": "cron", "expression": "<5-field>" }`), `entry:
  "./src/jobs.ts#<fn>"`. A bare cron string and `schedule.type: "once"` are
  rejected.
- ⚠️ **U2 answer (local):** the first DB-touching request fails under workerd
  with **`Error: No such module "pg"`** during `migrateTo`. The stock `pg`
  driver does not load under Kody workerd. Everything upstream of the DB works.

## Must run `kody dev` from a STANDALONE checkout

`kody dev` snapshots the package via its git repo. Run inside this monorepo it
fails with `Package bundle target(s) missing from the repo session snapshot:
src/jobs.ts#...` — a **nesting artifact, not a real error**. In a standalone
git repo (how the go-day git lane works) the same files build cleanly. For local
iteration, copy the package to its own dir + `git init` (see the scratch at
`/tmp/kody-standalone` used during the spike), with `node_modules/@tanstack/*`
symlinked to the workspace packages and `node_modules/pg` to the pnpm store.

## Blocked until the Preview builds land

1. **Pin dependency URLs.** Replace `@REF` in `package.json` for the four
   `@tanstack/cms-*` deps with the pkg-pr-new refs. `pg` stays declared.

## Blocked on Kody (App install + `package:write` in the tanstack org)

2. **Resolve U2 — swap `pg` for a workerd-native driver.** Confirmed required
   (above). Use Neon's serverless driver behind the store's `PgPoolLike`
   interface — config-side only, no store-postgres change (the store types the
   pool structurally). Then re-run `kody dev` against a reachable Postgres and
   confirm a DB-backed request + a job succeed.
3. **Resolve U1 — secret accessor.** Fill `src/secrets.ts#getDatabaseUrl` with a
   synchronous `kody:runtime` package-secret read. NB under `kody dev --target
   mock` package secrets are **placeholders** by design, so a real DB URL can't
   flow through them locally — test U1 against the published app or with a
   `.kody/mocks.ts`-style stand-in.
4. **Publish via the git lane** (D3) and set the `CMS_DATABASE_URL` package
   secret.
5. **Public read for §8.** Grant anonymous read on `contentItem` so the seeded
   doc is readable over REST with no `x-cms-role` header (the `seed` itself is
   in place and validated).

## Post-publish acceptance (spec §8)

`appFetch` (`synthetic: true`): seeded doc readable over REST with no auth;
`x-cms-role` write succeeds and is attributed; MCP tool list answers; a second
package importing `@tanstack/cms-client` reads the same document.
