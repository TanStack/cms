import { describe, expect, it } from 'vitest'
import { runSqlMigrations } from '../src/storage/migrations'
import { nodeSqliteDriver } from '../src/storage/node-sqlite'

const insertRevision = (id: string, revision: number) =>
  `INSERT INTO revisions (id, collection, doc_id, revision, doc, actor, created_at)
   VALUES ('${id}', 'post', 'hello', ${revision}, '{}', 'u', '2026-01-01')`

describe('sql migrations', () => {
  it('enforces unique revision numbers per document', async () => {
    const driver = nodeSqliteDriver(':memory:')
    try {
      await runSqlMigrations(driver)
      await driver.exec(insertRevision('r1', 1))
      await driver.exec(insertRevision('r2', 2))
      // A second row with the same (collection, doc_id, revision) must fail
      // rather than silently duplicate and corrupt the revision history.
      await expect(driver.exec(insertRevision('r3', 1))).rejects.toThrow(
        /unique|constraint/i,
      )
    } finally {
      await driver.close()
    }
  })
})
