/**
 * `createSqliteStorage()` — the default storage backend: Node's built-in
 * `node:sqlite` (no native addon), WAL mode, one file on disk.
 *
 * ```ts
 * import { createSqliteStorage } from '@tanstack/cms-core/storage'
 * defineCms({ collections, blockTypes, storage: createSqliteStorage({ path: '.data/cms.db' }) })
 * ```
 *
 * Safe to construct in isomorphic config: `node:sqlite` is loaded lazily on
 * first use, server-side only.
 */
import { getCmsConfig } from '../config'
import { nodeImport } from './node-import'
import type * as NodeFs from 'node:fs'
import type * as NodePath from 'node:path'
import { createMutex } from './sql-driver'
import { createSqlStorage } from './sql-storage'
import type { SqlDriver, SqlExecutor, SqlValue } from './sql-driver'
import type { StorageAdapter } from './types'

interface StatementSync {
  all: (...params: Array<SqlValue>) => Array<unknown>
  get: (...params: Array<SqlValue>) => unknown
  run: (...params: Array<SqlValue>) => unknown
}

interface DatabaseSyncLike {
  exec: (sql: string) => void
  prepare: (sql: string) => StatementSync
  close: () => void
}

export interface SqliteStorageOptions {
  /**
   * Database file path. Defaults to `<dataDir>/cms.db` (resolved when the
   * store first opens). Use `':memory:'` for ephemeral test databases.
   */
  path?: string | (() => string)
}

export function createNodeSqliteDriver(
  path: string | (() => string),
): SqlDriver {
  let db: DatabaseSyncLike | null = null
  let opening: Promise<DatabaseSyncLike> | null = null
  const lock = createMutex()

  async function open(): Promise<DatabaseSyncLike> {
    if (db) return db
    opening ??= (async () => {
      const file = typeof path === 'function' ? path() : path
      if (file !== ':memory:') {
        const fs = await nodeImport<typeof NodeFs>('node:fs')
        const nodePath = await nodeImport<typeof NodePath>('node:path')
        fs.mkdirSync(nodePath.dirname(file), { recursive: true })
      }
      const { DatabaseSync } = await nodeImport<{
        DatabaseSync: new (file: string) => DatabaseSyncLike
      }>('node:sqlite')
      const handle = new DatabaseSync(file)
      handle.exec(
        `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;`,
      )
      db = handle
      return handle
    })()
    return opening
  }

  function executor(getDb: () => DatabaseSyncLike): SqlExecutor {
    return {
      all: async <T>(sql: string, params: Array<SqlValue> = []) =>
        getDb()
          .prepare(sql)
          .all(...params) as Array<T>,
      get: async <T>(sql: string, params: Array<SqlValue> = []) =>
        getDb()
          .prepare(sql)
          .get(...params) as T | undefined,
      run: async (sql: string, params: Array<SqlValue> = []) => {
        getDb()
          .prepare(sql)
          .run(...params)
      },
      exec: async (sql: string) => {
        getDb().exec(sql)
      },
    }
  }

  // Statements outside a transaction wait for any open transaction to finish,
  // so they never execute inside (or get rolled back with) someone else's.
  async function locked<T>(fn: (ex: SqlExecutor) => Promise<T>): Promise<T> {
    const handle = await open()
    return lock(() => fn(executor(() => handle)))
  }

  return {
    name: 'sqlite',
    all: (sql, params) => locked((ex) => ex.all(sql, params)),
    get: (sql, params) => locked((ex) => ex.get(sql, params)),
    run: (sql, params) => locked((ex) => ex.run(sql, params)),
    exec: (sql) => locked((ex) => ex.exec(sql)),
    async transaction(fn) {
      const handle = await open()
      return lock(async () => {
        handle.exec('BEGIN IMMEDIATE')
        try {
          const result = await fn(executor(() => handle))
          handle.exec('COMMIT')
          return result
        } catch (err) {
          handle.exec('ROLLBACK')
          throw err
        }
      })
    },
    async close() {
      await lock(async () => {
        db?.close()
        db = null
        opening = null
      })
    },
  }
}

/** `<dataDir>/cms.db`, with `dataDir` defaulting to `$CMS_DATA_DIR`, then `<cwd>/.data`. */
export function defaultSqlitePath(): string {
  return `${resolveDataDir()}/cms.db`
}

export function resolveDataDir(): string {
  let dataDir: string | undefined
  try {
    dataDir = getCmsConfig().dataDir
  } catch {
    // config not registered yet — fall back to the cwd default
  }
  return (
    dataDir ??
    (process.env.CMS_DATA_DIR || undefined) ??
    `${process.cwd()}/.data`
  ).replace(/\/+$/, '')
}

/** Default SQLite storage on Node's built-in `node:sqlite`. */
export function createSqliteStorage(
  options: SqliteStorageOptions = {},
): StorageAdapter {
  return createSqlStorage(
    createNodeSqliteDriver(options.path ?? defaultSqlitePath),
  )
}

/** @deprecated Use `createNodeSqliteDriver`. Renamed for TanStack createNNN convention; removed before 1.0. */
export const nodeSqliteDriver = createNodeSqliteDriver

/** @deprecated Use `createSqliteStorage`. Renamed for TanStack createNNN convention; removed before 1.0. */
export const sqliteStorage = createSqliteStorage
