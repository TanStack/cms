/**
 * `d1Storage()` — Cloudflare D1 storage adapter for TanStack CMS.
 *
 * Wraps any Cloudflare Workers D1 binding (`env.DB`) in the standard
 * `SqlDriver` / `createSqlStorage` contract without requiring `@cloudflare/workers-types`
 * at compile time.
 *
 * ```ts
 * import { d1Storage } from '@tanstack/cms-core/storage'
 *
 * defineCms({
 *   collections,
 *   blockTypes,
 *   storage: d1Storage({ binding: () => env.DB }),
 * })
 * ```
 */
import { createMutex } from './sql-driver'
import { createSqlStorage } from './sql-storage'
import type { SqlDriver, SqlExecutor, SqlValue } from './sql-driver'
import type { StorageAdapter } from './types'

/** Structural subset of Cloudflare's `D1PreparedStatement`. */
export interface D1PreparedStatementLike {
  bind: (...values: Array<unknown>) => D1PreparedStatementLike
  all: <T = Record<string, unknown>>() => Promise<{ results?: Array<T> }>
  first: <T = Record<string, unknown>>(colName?: string) => Promise<T | null>
  run: () => Promise<unknown>
}

/** Structural subset of Cloudflare's `D1Database` binding (`env.DB`). */
export interface D1DatabaseLike {
  prepare: (query: string) => D1PreparedStatementLike
  exec: (query: string) => Promise<unknown>
  batch?: (statements: Array<D1PreparedStatementLike>) => Promise<Array<unknown>>
}

export type D1BindingSource =
  | D1DatabaseLike
  | (() => D1DatabaseLike | Promise<D1DatabaseLike>)

export interface D1StorageOptions {
  /**
   * The Cloudflare D1 database binding (`env.DB`), or a lazy getter
   * `() => env.DB` resolved on the server.
   */
  binding: D1BindingSource
}

function createD1Executor(db: D1DatabaseLike): SqlExecutor {
  const bindStmt = (sql: string, params: Array<SqlValue> = []) => {
    const stmt = db.prepare(sql)
    return params.length > 0 ? stmt.bind(...params) : stmt
  }

  return {
    async all<T>(sql: string, params: Array<SqlValue> = []): Promise<Array<T>> {
      const res = await bindStmt(sql, params).all<T>()
      return res.results ?? []
    },
    async get<T>(
      sql: string,
      params: Array<SqlValue> = [],
    ): Promise<T | undefined> {
      const row = await bindStmt(sql, params).first<T>()
      return row ?? undefined
    },
    async run(sql: string, params: Array<SqlValue> = []): Promise<void> {
      await bindStmt(sql, params).run()
    },
    async exec(sql: string): Promise<void> {
      await db.exec(sql)
    },
  }
}

/** Create a `SqlDriver` over a Cloudflare D1 binding. */
export function d1Driver(
  options: D1StorageOptions | D1DatabaseLike,
): SqlDriver {
  const source: D1BindingSource =
    'binding' in options ? options.binding : options
  const txLock = createMutex()
  let resolvedDb: D1DatabaseLike | null =
    typeof source === 'function' ? null : source
  let opening: Promise<D1DatabaseLike> | null = null

  async function resolveDb(): Promise<D1DatabaseLike> {
    if (resolvedDb) return resolvedDb
    opening ??= Promise.resolve(
      typeof source === 'function' ? source() : source,
    ).then((db) => {
      resolvedDb = db
      return db
    })
    return opening
  }

  async function direct(): Promise<SqlExecutor> {
    return createD1Executor(await resolveDb())
  }

  return {
    name: 'd1',
    all: async (sql, params) => (await direct()).all(sql, params),
    get: async (sql, params) => (await direct()).get(sql, params),
    run: async (sql, params) => (await direct()).run(sql, params),
    exec: async (sql) => (await direct()).exec(sql),
    async transaction(fn) {
      const db = await resolveDb()
      const exec = createD1Executor(db)
      return txLock(async () => {
        await exec.run('SAVEPOINT cms_d1_tx')
        try {
          const result = await fn(exec)
          await exec.run('RELEASE SAVEPOINT cms_d1_tx')
          return result
        } catch (err) {
          await exec
            .run('ROLLBACK TO SAVEPOINT cms_d1_tx')
            .catch(() => {})
          await exec
            .run('RELEASE SAVEPOINT cms_d1_tx')
            .catch(() => {})
          throw err
        }
      })
    },
    async close() {
      resolvedDb = typeof source === 'function' ? null : source
      opening = null
    },
  }
}

/** CMS `StorageAdapter` backed by Cloudflare D1. */
export function d1Storage(
  options: D1StorageOptions | D1DatabaseLike,
): StorageAdapter {
  return createSqlStorage(d1Driver(options))
}
