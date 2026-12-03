/**
 * Vitest setup module: restore the embedded Postgres engine (PGlite) as the
 * process-wide default storage, so tests that call `defineCms(...)` without an
 * explicit `storage` get the embedded engine. Reference it from a package's
 * vitest config:
 *
 *   test: { setupFiles: ['@tanstack/cms-store-postgres/testing'] }
 *
 * Booting a PGlite VM costs ~400ms (WASM + baked catalog); the CMS migrations
 * on top are only ~13ms. So rather than a fresh VM per `defineCms`, this shares
 * ONE in-memory VM per test process and gives each config an isolated, prefixed
 * schema — the 400ms boot is paid once, each config pays ~13ms. A passed-in
 * pool is never closed by `storage.close()` (see createPostgresStorage), so the
 * shared VM survives per-config teardown and is dropped when the process exits.
 *
 * Isolation is keyed by the resolved data directory, exactly mirroring the old
 * embedded default (which keyed its on-disk PGlite by `<dataDir>/pglite`):
 * configs with the same `dataDir` share a schema — so a close + re-`defineCms`
 * at the same `dataDir` still sees its data (cross-restart tests) — and distinct
 * `dataDir`s are isolated. Tests wanting on-disk files inject an explicit
 * `createPgliteStorage({ dataDir })` and get their own VM.
 *
 * This is test-only wiring. Shipped apps inject `storage` explicitly; core
 * never imports a storage package of its own.
 */
import { setDefaultStorageFactory } from '@tanstack/cms-core/server'
import { createPostgresStorage } from './index'
import { createPglitePool } from './pglite'
import type { PgPoolLike } from './types'

let sharedPool: PgPoolLike | undefined
let seq = 0
// Resolved data dir -> table prefix, so the same dir always maps to the same
// schema (persistence across reopen) and distinct dirs never collide.
const prefixByDataDir = new Map<string, string>()

setDefaultStorageFactory((ctx) => {
  // One in-memory PGlite VM for the whole process; opened lazily on first query.
  if (!sharedPool) sharedPool = createPglitePool()
  let prefix = prefixByDataDir.get(ctx.dataDir)
  if (!prefix) {
    prefix = `t${(seq++).toString(36)}_cms_`
    prefixByDataDir.set(ctx.dataDir, prefix)
  }
  return createPostgresStorage({
    pool: sharedPool,
    migrationPool: sharedPool,
    acquisitionTimeoutMs: 30_000,
    prefix,
  })
})
