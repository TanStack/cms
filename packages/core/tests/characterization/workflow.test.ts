import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll } from 'vitest'
import { createSqliteStorage } from '../../src/storage'
import { runWorkflowCharacterization } from './workflow-suite'

const dirs: Array<string> = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

runWorkflowCharacterization('sqlite (built-in)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cms-characterization-'))
  dirs.push(dir)
  return createSqliteStorage({ path: join(dir, 'cms.db') })
})
