import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { sqliteStorage } from '../src/storage'
import { runStorageConformance } from '../src/storage/conformance'

const dirs: Array<string> = []
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

runStorageConformance(
  'sqlite (node:sqlite, file)',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-conformance-'))
    dirs.push(dir)
    return sqliteStorage({ path: join(dir, 'cms.db') })
  },
  { describe, it, expect },
)

runStorageConformance(
  'sqlite (node:sqlite, :memory:)',
  () => sqliteStorage({ path: ':memory:' }),
  { describe, it, expect },
)
