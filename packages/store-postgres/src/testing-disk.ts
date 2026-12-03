/**
 * Vitest setup variant that wires the default storage to an **on-disk** PGlite
 * per `<dataDir>/pglite` (one VM per data dir). Use this instead of
 * `@tanstack/cms-store-postgres/testing` (shared in-memory) when a suite needs
 * real file persistence — e.g. an integration test that spawns a subprocess
 * reading the same database. Slower (each distinct `dataDir` boots a VM), but
 * faithful to a deployed app's on-disk engine.
 *
 *   test: { setupFiles: ['@tanstack/cms-store-postgres/testing-disk'] }
 */
import { setDefaultStorageFactory } from '@tanstack/cms-core/server'
import { createPgliteStorage } from './pglite'

setDefaultStorageFactory(createPgliteStorage)
