# Go-day deltas — headless-api

Everything in this package is built and **locally validated** (real Postgres,
`scripts/local-smoke.mts` → SMOKE PASS) against the workspace packages. What
remains is only what requires the external blockers to clear.

## Blocked until the Preview builds land

1. **Pin dependency URLs.** Replace `@REF` in `package.json` for the four
   `@tanstack/cms-*` deps with the pkg-pr-new refs the Preview CI job reports
   (spec §7-1). `pg` stays an npm dep.

## Blocked on Kody (App install + `package:write` in the tanstack org)

2. **Publish via the git lane** (D3): `packageGetGitRemote({ create: true,
   name: '@tanstack/cms-starter-headless-api' })` → clone → copy this package in
   → push → `packagePublishExternalPush`. If it returns `locked`, open the
   `approval_url`.
3. **Set the `CMS_DATABASE_URL` package secret** to the prod Postgres string.
4. **Resolve U1 (secret accessor).** Fill `src/secrets.ts#getDatabaseUrl` with
   the synchronous `kody:runtime` package-secret read. Confirm whether the value
   is available synchronously at module scope; if only request-scoped, capture
   it into the module cache on the first request (the resolver is sync by
   design — store types.ts:85).
5. **Confirm `kody.jobs` field schema** via `repoRunChecks` (the manifest
   validator). Current best-effort shape: `{ entry: "./src/jobs.ts#<fn>",
   schedule: "*/5 * * * *" }`.
6. **Run U2 test** (spec §7-5): the first REST call on the published app is the
   pg-over-workerd-TCP test. If egress fails, swap the pool for Neon's serverless
   driver — config-side only (`PgPoolLike` is a structural interface).

## Post-publish acceptance (spec §8)

`appFetch` (`synthetic: true`): seeded doc readable over REST with no auth;
`x-cms-role` write succeeds and is attributed; MCP tool list answers; a second
package importing `@tanstack/cms-client` reads the same document.

> Note: the §8 "seeded document readable with **no auth**" check — the `seed` is
> now in place (`src/seed.ts`, validated by the smoke). What remains is granting
> **public (anonymous) read access** on `contentItem` so the seeded doc is
> readable over REST with no `x-cms-role` header; confirm on go-day.
