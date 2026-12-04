import { createPostgresStorage } from '@tanstack/cms-store-postgres'
import { createPglitePool } from '@tanstack/cms-store-postgres/pglite'
import type { StorageAdapter } from '@tanstack/cms-core/storage'

// A fresh, isolated storage on ONE shared in-memory PGlite VM.
//
// Suites that need real Postgres semantics (durable outbox, etc.) but create a
// storage per test used to each boot their own PGlite WASM instance (~400ms) —
// e.g. 37 boots in the workflow characterization. Here the VM boots once and
// every call gets its own prefixed schema (isolated + clean, migrated in
// ~13ms), the same trick the `@tanstack/cms-store-postgres/testing` setup uses.
// `close()` on a host-supplied pool is a no-op, so the shared VM survives each
// suite's per-test teardown.
//
// CAVEAT: the PGlite pool hands out ONE client at a time (FIFO), so a test that
// opens two of these storages and runs a *composite* transaction spanning both
// will deadlock. Such tests (e.g. readiness's per-collection-adapter cases)
// must keep separate `createPgliteStorage()` instances.
let pool: ReturnType<typeof createPglitePool> | undefined
let seq = 0

export function freshSharedPglite(): StorageAdapter {
  if (!pool) pool = createPglitePool()
  return makeStorage(`c${(seq++).toString(36)}_cms_`)
}

/**
 * A factory bound to ONE fixed schema on the shared VM: every call returns a
 * storage over the same prefix, so re-opening sees the data the previous one
 * wrote — the on-disk "same dataDir" reopen semantics (for persistence /
 * strategy-migration suites), minus the per-instance WASM boot.
 */
export function sharedPglitePersistent(): () => StorageAdapter {
  if (!pool) pool = createPglitePool()
  const prefix = `c${(seq++).toString(36)}_cms_`
  return () => makeStorage(prefix)
}

function makeStorage(prefix: string): StorageAdapter {
  return createPostgresStorage({
    pool: pool!,
    migrationPool: pool!,
    acquisitionTimeoutMs: 30_000,
    prefix,
  })
}
