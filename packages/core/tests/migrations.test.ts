import { describe, expect, it } from 'vitest'
import { runSqlMigrations, SQL_MIGRATIONS } from '../src/storage/migrations'
import { createNodeSqliteDriver } from '../src/storage/node-sqlite'

const insertRevision = (id: string, revision: number) =>
  `INSERT INTO revisions (id, collection, doc_id, revision, doc, actor, created_at)
   VALUES ('${id}', 'post', 'hello', ${revision}, '{}', 'u', '2026-01-01')`

describe('sql migrations', () => {
  it('enforces one pending slot and fails upgrades without discarding duplicate proposals', async () => {
    const driver = createNodeSqliteDriver(':memory:')
    try {
      await runSqlMigrations(
        driver,
        SQL_MIGRATIONS.filter((migration) => migration.version < 6),
      )
      for (const id of ['one', 'two'])
        await driver.run(
          `INSERT INTO pending (id, collection, doc_id, type, after_doc, actor, created_at) VALUES (?, 'post', 'same', 'create', '{}', 'agent', '2026-01-01')`,
          [id],
        )
      await expect(runSqlMigrations(driver)).rejects.toThrow(
        /unique|constraint/i,
      )
      expect(await driver.all('SELECT id FROM pending')).toHaveLength(2)
      await driver.run('DELETE FROM pending WHERE id = ?', ['two'])
      await runSqlMigrations(driver)
      await expect(
        driver.run(
          `INSERT INTO pending (id, collection, doc_id, type, after_doc, actor, created_at) VALUES ('three', 'post', 'same', 'create', '{}', 'agent', '2026-01-01')`,
        ),
      ).rejects.toThrow(/unique|constraint/i)
    } finally {
      await driver.close()
    }
  })
  it('applies every migration once and in order, fresh or from v15', async () => {
    const versions = SQL_MIGRATIONS.map((migration) => migration.version)
    expect(versions).toEqual(versions.map((_, i) => i + 1))
    const fresh = createNodeSqliteDriver(':memory:')
    try {
      expect(await runSqlMigrations(fresh)).toEqual(versions)
      expect(await runSqlMigrations(fresh)).toEqual([])
    } finally {
      await fresh.close()
    }
    const old = createNodeSqliteDriver(':memory:')
    try {
      await runSqlMigrations(
        old,
        SQL_MIGRATIONS.filter((migration) => migration.version <= 15),
      )
      expect(await runSqlMigrations(old)).toEqual(
        versions.filter((version) => version > 15),
      )
      const pending = await old.all<{ name: string }>(
        `SELECT name FROM pragma_table_info('pending')`,
      )
      expect(pending.map((c) => c.name)).toContain('workflow_state')
      expect(
        await old.all(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'locators'`,
        ),
      ).toHaveLength(1)
    } finally {
      await old.close()
    }
  })

  it('enforces unique revision numbers per document', async () => {
    const driver = createNodeSqliteDriver(':memory:')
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
