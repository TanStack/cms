/**
 * `createD1Storage()` — Cloudflare D1 storage adapter for TanStack CMS.
 *
 * Wraps any Cloudflare Workers D1 binding (`env.DB`) in the standard
 * `SqlDriver` / `createSqlStorage` contract without requiring `@cloudflare/workers-types`
 * at compile time.
 *
 * ```ts
 * import { createD1Storage } from '@tanstack/cms-core/storage'
 *
 * defineCms({
 *   collections,
 *   blockTypes,
 *   storage: createD1Storage({ binding: () => env.DB }),
 * })
 * ```
 */
import { createMutex } from './sql-driver'
import { createSqlStorage } from './sql-storage'
import { CmsError } from '../errors'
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
  batch?: (
    statements: Array<D1PreparedStatementLike>,
  ) => Promise<Array<unknown>>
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

function bindStmt(
  db: D1DatabaseLike,
  sql: string,
  params: Array<SqlValue> = [],
): D1PreparedStatementLike {
  const stmt = db.prepare(sql)
  return params.length > 0 ? stmt.bind(...params) : stmt
}

function createD1Executor(db: D1DatabaseLike): SqlExecutor {
  return {
    async all<T>(sql: string, params: Array<SqlValue> = []): Promise<Array<T>> {
      const res = await bindStmt(db, sql, params).all<T>()
      return res.results ?? []
    },
    async get<T>(
      sql: string,
      params: Array<SqlValue> = [],
    ): Promise<T | undefined> {
      const row = await bindStmt(db, sql, params).first<T>()
      return row ?? undefined
    },
    async run(sql: string, params: Array<SqlValue> = []): Promise<void> {
      await bindStmt(db, sql, params).run()
    },
    async exec(sql: string): Promise<void> {
      await db.exec(sql)
    },
  }
}

type PendingSql =
  | { op: 'run'; sql: string; params: Array<SqlValue> }
  | { op: 'exec'; sql: string }

/**
 * Journal writes and submit each contiguous run of prepared statements with
 * `db.batch()`, which is D1's atomic transaction. D1 auto-commits every
 * individual `prepare().run()`, so SAVEPOINT across round trips does not roll
 * back. A read flushes the journal first (D1 cannot see uncommitted writes
 * from the same Worker); statements flushed that way are already committed
 * if a later statement throws.
 */
function createBatchingExecutor(db: D1DatabaseLike): {
  executor: SqlExecutor
  finish: () => Promise<void>
  discard: () => void
} {
  const pending: Array<PendingSql> = []
  const direct = createD1Executor(db)

  async function flush(): Promise<void> {
    if (pending.length === 0) return
    const ops = pending.splice(0, pending.length)
    let runs: Array<{ sql: string; params: Array<SqlValue> }> = []
    const emitRuns = async () => {
      if (runs.length === 0) return
      const stmts = runs.map((r) => bindStmt(db, r.sql, r.params))
      runs = []
      if (!db.batch)
        throw new CmsError(
          'Experimental D1 storage requires a binding with batch().',
          'NOT_CONFIGURED',
        )
      await db.batch(stmts)
    }
    for (const op of ops) {
      if (op.op === 'run') {
        runs.push({ sql: op.sql, params: op.params })
      } else {
        await emitRuns()
        await db.exec(op.sql)
      }
    }
    await emitRuns()
  }

  return {
    executor: {
      async all<T>(sql: string, params: Array<SqlValue> = []) {
        await flush()
        return direct.all<T>(sql, params)
      },
      async get<T>(sql: string, params: Array<SqlValue> = []) {
        await flush()
        return direct.get<T>(sql, params)
      },
      async run(sql: string, params: Array<SqlValue> = []) {
        pending.push({ op: 'run', sql, params })
      },
      async exec(sql: string) {
        pending.push({ op: 'exec', sql })
      },
    },
    finish: flush,
    discard() {
      pending.length = 0
    },
  }
}

/** Create a `SqlDriver` over a Cloudflare D1 binding. */
export function createD1Driver(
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

  async function locked<T>(fn: (ex: SqlExecutor) => Promise<T>): Promise<T> {
    const db = await resolveDb()
    return txLock(() => fn(createD1Executor(db)))
  }

  return {
    name: 'd1',
    transactionMode: 'batch',
    all: (sql, params) => locked((ex) => ex.all(sql, params)),
    get: (sql, params) => locked((ex) => ex.get(sql, params)),
    run: (sql, params) => locked((ex) => ex.run(sql, params)),
    exec: (sql) => locked((ex) => ex.exec(sql)),
    async transaction(fn) {
      const db = await resolveDb()
      if (!db.batch)
        throw new CmsError(
          'Experimental D1 storage requires a binding with batch().',
          'NOT_CONFIGURED',
        )
      return txLock(async () => {
        const batch = createBatchingExecutor(db)
        try {
          const result = await fn(batch.executor)
          await batch.finish()
          return result
        } catch (err) {
          batch.discard()
          throw err
        }
      })
    },
    async close() {
      await txLock(async () => {
        resolvedDb = typeof source === 'function' ? null : source
        opening = null
      })
    },
  }
}

/** CMS `StorageAdapter` backed by Cloudflare D1. */
export function createD1Storage(
  options: D1StorageOptions | D1DatabaseLike,
): StorageAdapter {
  return createSqlStorage(createD1Driver(options))
}

/** @deprecated Use `createD1Driver`. Renamed for TanStack createNNN convention; removed before 1.0. */
export const d1Driver = createD1Driver

/** @deprecated Use `createD1Storage`. Renamed for TanStack createNNN convention; removed before 1.0. */
export const d1Storage = createD1Storage
