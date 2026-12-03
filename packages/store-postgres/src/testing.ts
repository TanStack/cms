/**
 * Vitest setup module: restore the embedded Postgres engine (PGlite) as the
 * process-wide default storage, so tests that call `defineCms(...)` without an
 * explicit `storage` get the embedded engine — exactly the pre-seam dev
 * default. Reference it from a package's vitest config:
 *
 *   test: { setupFiles: ['@tanstack/cms-store-postgres/testing'] }
 *
 * This is test-only wiring. Shipped apps inject `storage` explicitly; core
 * never imports a storage package of its own.
 */
import { setDefaultStorageFactory } from '@tanstack/cms-core/server'
import { createPgliteStorage } from './pglite'

setDefaultStorageFactory(createPgliteStorage)
