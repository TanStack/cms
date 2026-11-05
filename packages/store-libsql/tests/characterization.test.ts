import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll } from 'vitest'
import { runWorkflowCharacterization } from '../../core/tests/characterization/workflow-suite'
import { createLibsqlStorage } from '../src'

const dirs: Array<string> = []
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

runWorkflowCharacterization('libsql (local file)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cms-libsql-characterization-'))
  dirs.push(dir)
  return createLibsqlStorage({ url: `file:${join(dir, 'cms.db')}` })
})
