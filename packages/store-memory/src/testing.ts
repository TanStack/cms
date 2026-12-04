/**
 * Vitest setup module: make the in-memory engine the process-wide default
 * storage, so tests that call `defineCms(...)` without an explicit `storage`
 * get a Map-backed adapter instead of the embedded Postgres (PGlite) engine.
 * Reference it from a package's vitest config:
 *
 *   test: { setupFiles: ['@tanstack/cms-store-memory/testing'] }
 *
 * The large share of core/api tests that only exercise the storage *contract*
 * (not Postgres semantics) run far faster this way: a `Map` is created
 * instantly, where booting a PGlite VM costs ~400ms (WASM + baked catalog).
 *
 * Isolation is keyed by the resolved data directory, exactly mirroring the
 * embedded default (which keyed its on-disk PGlite by `<dataDir>/pglite`):
 * configs with the same `dataDir` share one store — so a `close()` +
 * re-`defineCms` at the same `dataDir` still sees its data (cross-restart
 * tests) — and distinct `dataDir`s are isolated. A `createMemoryStorage()`
 * ignores its `ctx` for persistence (nothing to persist), so this wrapper owns
 * the share-by-dataDir behavior: it hands every adapter at a given `dataDir`
 * the same underlying ops by reusing one adapter instance per `dataDir`.
 *
 * This is test-only wiring. Shipped apps inject `storage` explicitly; core
 * never imports a storage package of its own.
 */
import { setDefaultStorageFactory } from '@tanstack/cms-core/server'
import { createMemoryStorage } from './index'
import type { MemoryStorage } from './index'

// Resolved data dir -> the one shared adapter for it. The same dir always maps
// to the same store (persistence across reopen); distinct dirs never collide.
const storageByDataDir = new Map<string, MemoryStorage>()

setDefaultStorageFactory((ctx) => {
  const existing = storageByDataDir.get(ctx.dataDir)
  if (existing) return existing
  // `close()` is a no-op for the memory adapter, so the shared store survives
  // a per-config teardown and is dropped only when the process exits.
  const storage = createMemoryStorage(ctx)
  storageByDataDir.set(ctx.dataDir, storage)
  return storage
})
