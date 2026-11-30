import { describe, expect, it } from 'vitest'
import { runStorageConformance } from '@tanstack/cms-core/storage/conformance'
import { createPgliteStorage } from '../src/pglite'

// The embedded Postgres engine (PGlite) runs the shared storage conformance
// suite in-process — no external Postgres needed, so this always runs (D12).
runStorageConformance(
  'pglite (embedded Postgres)',
  () => createPgliteStorage(),
  {
    describe,
    it,
    expect,
  },
)
