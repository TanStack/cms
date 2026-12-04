// --- The first go-day fill-in (spec §9-U1) ---------------------------------
// `createPostgresStorage`'s `connectionString` resolver is SYNCHRONOUS and runs
// at storage-init time (packages/store-postgres/src/types.ts:85 —
// `() => string | undefined`). So CMS_DATABASE_URL must be readable
// synchronously by the time the pool first connects.
//
// On Kody, a package app's secrets arrive request-scoped on the fetch
// handler's `env` argument (the `fetch(request, env, ctx)` contract), not at
// module scope. So the entry primes the value from `env` on the first request —
// before `ensureNeonRegistered()` builds the pool — and we cache it. Jobs do
// the same from their own invocation env. Locally, `scripts/local-smoke.mts`
// sets `process.env.CMS_DATABASE_URL`, which the fallback below reads.
//
// Secret name (Kody package secret): CMS_DATABASE_URL.
let cached: string | undefined

/** Capture the DB URL from a Kody runtime env before the pool connects. */
export function primeDatabaseUrl(
  env: Record<string, unknown> | undefined,
): void {
  if (cached) return
  const value = env?.['CMS_DATABASE_URL']
  if (typeof value === 'string' && value.length > 0) cached = value
}

export function getDatabaseUrl(): string | undefined {
  if (cached) return cached
  cached = process.env.CMS_DATABASE_URL
  return cached
}
