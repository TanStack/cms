# @tanstack/cms-starter-headless-api — agent notes

## What this is

The headless-api Kody variant of the monorepo starter `starters/headless-api`.
Only four things change from that starter (spec §3.1): storage (embedded →
external Postgres), the entry (node:http server → Kody `{ fetch }`), background
work (none → two Kody jobs), and the docs. The content schema
(`src/cms.definition.ts`) is carried over verbatim.

## Imports / shape

- `src/entry.ts` — `kody.app.entry`. Default-exports `{ fetch }`; lazily
  registers the CMS on the first request, then serves `createCmsApiHandler()`.
- `src/cms.config.ts` — `registerHeadlessCms()` / `ensureRegistered()` (singleton
  guard). Passes `storage: createPostgresStorage({ connectionString: () => getDatabaseUrl() })`.
- `src/secrets.ts` — `getDatabaseUrl()`. The **one go-day fill-in** (U1): a
  SYNCHRONOUS, context-free read of `CMS_DATABASE_URL` because the store's
  resolver is `() => string | undefined`, called at init outside request scope.
  Locally reads `process.env`; on Kody, read the package secret synchronously
  via `kody:runtime` — or capture it on first request if Kody only exposes it
  request-scoped.
- `src/jobs.ts` — `outboxDrain` → `runEventDispatch`, `schedulerTick` →
  `runScheduledPublishing` (both public `@tanstack/cms-core/server` exports that
  resolve storage internally). Declared under `package.json#kody.jobs`.

## Smoke test

Local (real Postgres, proves storage + auth + governance + jobs):

```sh
createdb kody_headless_smoke   # or any empty Postgres db
CMS_DATABASE_URL="postgres://user:pass@localhost:5432/kody_headless_smoke" \
  tsx scripts/local-smoke.mts   # expects "SMOKE PASS"
```

On Kody after publish: `appFetch` with `synthetic: true` —
`POST /api/cms/v1/ops/save_document` with header `x-cms-role: editor` stages a
write; `GET` reads it back after approval; `POST /api/mcp` lists tools.

## Edge cases / gotchas

- **Auth is the `x-cms-role` header**, not a bearer token, in this starter.
  Any role value authenticates as `actor-<role>`; `editor` can stage writes,
  `viewer` is denied (403). API-key/token issuance (`createApiKey`) is a
  separate path.
- **Writes stage into governance** — they are invisible until `approve()`.
- **`kody.jobs` schema is confirmed** (validated by `kody dev`): `entry:
  "./src/jobs.ts#<fn>"`, `schedule: { "type": "interval", "every": "5m" }` (or
  `{ "type": "cron", "expression": "<5-field>" }`). Bare cron strings and
  `type: "once"` are rejected.
- **`pg` does NOT load under Kody workerd (U2, confirmed via `kody dev`):**
  a DB request fails with `No such module "pg"`. Swap the pool for Neon's
  serverless driver behind the store's `PgPoolLike` interface — config-side
  only, no store-postgres change. Everything else bundles + runs under workerd.
- **Run `kody dev` from a standalone checkout, not nested in the monorepo** —
  nesting fails the snapshot with a misleading `bundle target(s) missing` error.
  See GO-DAY.md.
- `node_modules/` here is local symlink scaffolding for the smoke only; the real
  deps resolve from the pkg-pr-new URLs in `package.json` on Kody.
