/**
 * Embedded Postgres via PGlite (D12): the dev/embedded variant of the Postgres
 * engine. PGlite is a single in-process WASM Postgres, so the pool shim serves
 * one client at a time (a queue), which is all the engine needs — it holds a
 * single client per transaction and never nests `connect()` calls. The same
 * instance backs both the main pool and the migration pool.
 *
 * `@electric-sql/pglite` is an optional peer: this module is only imported when
 * an app opts into the embedded engine (e.g. `init`'s dev default).
 */
import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { createPostgresStorage } from './index'
import type { PgClientLike, PgPoolLike, PostgresStorage } from './types'

export interface PgliteStorageOptions {
  /** Directory to persist the database in; omit for an ephemeral in-memory db. */
  dataDir?: string
  /** Table/function name prefix, to share one database across CMS instances. */
  prefix?: string
  /**
   * How long a client checkout may wait before failing. Defaults to 30s for the
   * embedded engine (vs the server default of 5s): PGlite is a single in-process
   * connection served FIFO, so a cold WASM/initdb start or a concurrent holder
   * (SSE stream, scheduled snapshot worker, a request transaction) can legitimately
   * make the next waiter wait several seconds — a 5s cap turns that contention into
   * spurious "acquisition timed out" failures under load.
   */
  acquisitionTimeoutMs?: number
}

/**
 * A `PgPoolLike` backed by one PGlite instance. Clients are handed out one at a
 * time (FIFO): `connect()` waits for the previous client's `release()`. PGlite
 * serializes queries internally; this serializes transaction boundaries so two
 * `BEGIN`s never overlap on the single connection.
 */
export function createPglitePool(
  options: { dataDir?: string } = {},
): PgPoolLike {
  let db: PGlite | undefined
  let tail: Promise<void> = Promise.resolve()

  const open = async (): Promise<PGlite> => {
    if (!db) {
      if (options.dataDir) {
        // Mirror a file-backed SQL driver: ensure the directory exists (and is
        // recreated if a caller removed it) before PGlite opens it.
        const { mkdirSync } = await import('node:fs')
        mkdirSync(options.dataDir, { recursive: true })
      }
      db = await PGlite.create({
        ...(options.dataDir ? { dataDir: options.dataDir } : {}),
        extensions: { pg_trgm },
      })
    }
    return db
  }

  return {
    async connect(): Promise<PgClientLike> {
      // Take a turn in the queue: wait for the previous client to release.
      let release!: () => void
      const mine = new Promise<void>((resolve) => {
        release = resolve
      })
      const prior = tail
      tail = mine
      await prior
      const instance = await open()
      let released = false
      return {
        async query<R extends Record<string, unknown>>(
          sql: string,
          values?: Array<unknown>,
        ): Promise<{ rows: Array<R>; command?: string }> {
          // Mirror the Postgres wire protocol: a parameterized query uses the
          // extended protocol (one statement only), while an unparameterized
          // one uses the simple protocol, which allows multiple statements
          // (migrations, trigger DDL). PGlite exposes these as query() vs
          // exec(); route accordingly so multi-statement DDL doesn't fail with
          // "cannot insert multiple commands into a prepared statement".
          if (!values || values.length === 0) {
            const results = await instance.exec(sql)
            // oxlint-disable-next-line eslint-js/no-restricted-syntax -- PGlite's exec() returns its own Results[] shape with no structural overlap with R; narrow to the engine's row type.
            const last = results[results.length - 1] as unknown as
              | { rows?: Array<R>; command?: string }
              | undefined
            return { rows: last?.rows ?? [], command: last?.command }
          }
          // oxlint-disable-next-line eslint-js/no-restricted-syntax -- PGlite's query() result type doesn't structurally overlap with R; narrow to the engine's row type.
          const result = (await instance.query<R>(
            sql,
            values as Array<unknown>,
          )) as unknown as { rows: Array<R>; command?: string }
          return { rows: result.rows, command: result.command }
        },
        release() {
          if (released) return
          released = true
          release()
        },
      }
    },
    on() {
      return undefined
    },
    async end(): Promise<void> {
      const current = db
      db = undefined
      await current?.close()
    },
  }
}

/**
 * The Postgres engine running on an embedded PGlite instance — the dev default.
 * Same adapter and migration ladder as a Postgres server; just a different
 * connection. The one PGlite instance serves both reads/writes and migrations.
 */
export function createPgliteStorage(
  options: PgliteStorageOptions = {},
): PostgresStorage {
  const pool = createPglitePool(
    options.dataDir ? { dataDir: options.dataDir } : {},
  )
  const storage = createPostgresStorage({
    pool,
    migrationPool: pool,
    acquisitionTimeoutMs: options.acquisitionTimeoutMs ?? 30_000,
    ...(options.prefix ? { prefix: options.prefix } : {}),
  })
  // `createPostgresStorage` deliberately leaves a *caller-supplied* pool open on
  // `close()` — a server app (and the shared-pool test harness) owns its own
  // `pg.Pool` lifecycle. Here the pool is ours: created just above and passed as
  // both the main and migration pool, so we own its teardown and must end it.
  // Without this the embedded PGlite instance is never closed, and the Emscripten
  // `setitimer` timers its WASM arms for Postgres transaction timeouts stay
  // ref'd on the Node event loop — so a one-shot process (the CLI, a seed/export
  // script, the packed-consumer smoke) runs to completion but then never exits.
  const closeStorage = storage.close
  storage.close = async () => {
    await closeStorage()
    await pool.end()
  }
  return storage
}
