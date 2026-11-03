import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { runStorageConformance } from '@tanstack/cms-core/storage/conformance'
import { createLibsqlStorage } from '../src'

const dirs: Array<string> = []
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

runStorageConformance(
  'libsql (local file)',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-libsql-'))
    dirs.push(dir)
    return createLibsqlStorage({ url: `file:${join(dir, 'cms.db')}` })
  },
  { describe, it, expect },
)

it('resolves lazy connection options only when storage opens', async () => {
  let reads = 0
  const dir = mkdtempSync(join(tmpdir(), 'cms-libsql-lazy-'))
  dirs.push(dir)
  const storage = createLibsqlStorage({
    url: () => {
      reads++
      return `file:${join(dir, 'cms.db')}`
    },
    authToken: () => undefined,
  })
  expect(reads).toBe(0)
  await storage.init()
  expect(reads).toBe(1)
  await storage.close()
})

// Opt-in remote run: TURSO_TEST_URL=libsql://… TURSO_TEST_TOKEN=… pnpm test:lib
const remoteUrl = process.env.TURSO_TEST_URL
if (remoteUrl) {
  runStorageConformance(
    'libsql (remote)',
    () =>
      createLibsqlStorage({
        url: remoteUrl,
        authToken: process.env.TURSO_TEST_TOKEN,
      }),
    { describe, it, expect },
  )
}
