/**
 * Minimal async SQL driver contract for SQLite-dialect backends
 * (node:sqlite, libsql/Turso, …). `createSqlStorage(driver)` builds a full
 * `StorageAdapter` on top of any implementation.
 *
 * Client-safe (types only).
 */
export type SqlValue = string | number | bigint | null | Uint8Array

export interface SqlExecutor {
  all: <T = Record<string, unknown>>(
    sql: string,
    params?: Array<SqlValue>,
  ) => Promise<Array<T>>
  get: <T = Record<string, unknown>>(
    sql: string,
    params?: Array<SqlValue>,
  ) => Promise<T | undefined>
  run: (sql: string, params?: Array<SqlValue>) => Promise<void>
  /** Execute one or more statements without parameters. */
  exec: (sql: string) => Promise<void>
}

export interface SqlDriver extends SqlExecutor {
  readonly name: string
  readonly transactionMode?: 'atomic' | 'batch'
  /**
   * Run `fn` inside a single transaction. Implementations must serialize
   * transactions (and keep non-transactional statements out of an open one).
   */
  transaction: <T>(fn: (tx: SqlExecutor) => Promise<T>) => Promise<T>
  close: () => Promise<void>
}

/**
 * A tiny FIFO async mutex. Single-connection drivers use it to keep
 * transactions from interleaving across `await` points.
 */
export function createMutex() {
  let tail: Promise<unknown> = Promise.resolve()
  return function lock<T>(fn: () => Promise<T>): Promise<T> {
    const run = tail.then(fn, fn)
    tail = run.catch(() => undefined)
    return run
  }
}
