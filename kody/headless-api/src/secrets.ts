// --- The one go-day fill-in (spec §9-U1) -----------------------------------
// `createPostgresStorage`'s `connectionString` resolver is SYNCHRONOUS and runs
// at storage-init time, outside any request context
// (packages/store-postgres/src/types.ts:85 — `() => string | undefined`). So
// the CMS_DATABASE_URL secret must be readable *synchronously at module scope*.
//
// Locally we read it from the process env (set by scripts/local-smoke.mts).
// On Kody, replace the body with the synchronous `kody:runtime` package-secret
// read — IF Kody exposes package secrets synchronously at module scope. If it
// only exposes them request-scoped/async, take the §9-U1 branch: capture the
// value into `cached` on the first request before the pool first connects.
//
// Secret name (Kody package secret): CMS_DATABASE_URL.
let cached: string | undefined

export function getDatabaseUrl(): string | undefined {
  if (cached) return cached
  // go-day: `const { packageContext } = await import('kody:runtime')` etc.
  cached = process.env.CMS_DATABASE_URL
  return cached
}
