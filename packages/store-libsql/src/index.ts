/**
 * `createLibsqlStorage()` — TanStack CMS storage on libSQL: a local file, an
 * embedded replica, or a remote Turso database.
 *
 * ```ts
 * import { createLibsqlStorage } from '@tanstack/cms-store-libsql'
 * defineCms({
 *   collections,
 *   blockTypes,
 *   storage: createLibsqlStorage({
 *     url: process.env.TURSO_DATABASE_URL!,
 *     authToken: process.env.TURSO_AUTH_TOKEN,
 *   }),
 * })
 * ```
 *
 * Safe to construct in isomorphic config: the client is created lazily on
 * first use, server-side only.
 */
import { createMutex, createSqlStorage } from '@tanstack/cms-core/storage'
import type {
  SqlDriver,
  SqlExecutor,
  SqlValue,
  StorageAdapter,
} from '@tanstack/cms-core/storage'
import type { Client, Config, InStatement, ResultSet } from '@libsql/client'

export interface LibsqlStorageOptions {
  /**
   * `libsql://…` / `https://…` for Turso, `file:path/to/cms.db` for a local
   * file. Ignored when `client` is passed.
   */
  url?: string | (() => string | undefined)
  authToken?: string | (() => string | undefined)
  /**
   * Embedded replica: the remote Turso database (`libsql://…`) that the local
   * `file:` database in `url` syncs with.
   */
  syncUrl?: string | (() => string | undefined)
  syncInterval?: number
  /** Extra `createClient` options. */
  config?: Partial<Config>
  /** Bring your own client instead (the adapter won't close it). */
  client?: Client
}

interface TxLike {
  execute: (stmt: InStatement) => Promise<ResultSet>
  executeMultiple: (sql: string) => Promise<void>
}

function toRows<T>(rs: ResultSet): Array<T> {
  return rs.rows.map((row) => {
    const out: Record<string, unknown> = {}
    rs.columns.forEach((col, i) => {
      const v = row[i]
      out[col] = typeof v === 'bigint' ? Number(v) : v
    })
    return out as T
  })
}

function executor(target: () => TxLike): SqlExecutor {
  return {
    all: async <T>(sql: string, params: Array<SqlValue> = []) =>
      toRows<T>(await target().execute({ sql, args: params })),
    get: async <T>(sql: string, params: Array<SqlValue> = []) =>
      toRows<T>(await target().execute({ sql, args: params }))[0],
    run: async (sql: string, params: Array<SqlValue> = []) => {
      await target().execute({ sql, args: params })
    },
    exec: async (sql: string) => {
      await target().executeMultiple(sql)
    },
  }
}

export function createLibsqlDriver(options: LibsqlStorageOptions): SqlDriver {
  let client: Client | null = options.client ?? null
  let opening: Promise<Client> | null = null
  const ownsClient = !options.client
  // One write transaction at a time per process; libSQL runs each transaction
  // on its own connection, so plain statements don't need to wait on it.
  const txLock = createMutex()

  async function open(): Promise<Client> {
    if (client) return client
    opening ??= (async () => {
      const url =
        typeof options.url === 'function' ? options.url() : options.url
      if (!url) {
        throw new Error('createLibsqlStorage: `url` (or `client`) is required.')
      }
      const { createClient } = await import('@libsql/client')
      const c = createClient({
        url,
        authToken:
          typeof options.authToken === 'function'
            ? options.authToken()
            : options.authToken,
        syncUrl:
          typeof options.syncUrl === 'function'
            ? options.syncUrl()
            : options.syncUrl,
        syncInterval: options.syncInterval,
        intMode: 'number',
        ...options.config,
      })
      if (url.startsWith('file:') || url === ':memory:') {
        await c.executeMultiple(
          `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;`,
        )
      }
      client = c
      return c
    })()
    return opening
  }

  async function direct(): Promise<SqlExecutor> {
    const c = await open()
    return executor(() => c)
  }

  return {
    name: 'libsql',
    all: async (sql, params) => (await direct()).all(sql, params),
    get: async (sql, params) => (await direct()).get(sql, params),
    run: async (sql, params) => (await direct()).run(sql, params),
    exec: async (sql) => (await direct()).exec(sql),
    async transaction(fn) {
      const c = await open()
      return txLock(async () => {
        const tx = await c.transaction('write')
        try {
          const result = await fn(executor(() => tx))
          await tx.commit()
          return result
        } catch (err) {
          await tx.rollback().catch(() => {})
          throw err
        } finally {
          tx.close()
        }
      })
    },
    async close() {
      await txLock(async () => {
        if (client && ownsClient) client.close()
        if (ownsClient) client = null
        opening = null
      })
    },
  }
}

/** CMS storage on libSQL / Turso. */
export function createLibsqlStorage(
  options: LibsqlStorageOptions,
): StorageAdapter {
  return createSqlStorage(createLibsqlDriver(options))
}

/** @deprecated Use `createLibsqlDriver`. Renamed for TanStack createNNN convention; removed before 1.0. */
export const libsqlDriver = createLibsqlDriver

/** @deprecated Use `createLibsqlStorage`. Renamed for TanStack createNNN convention; removed before 1.0. */
export const libsqlStorage = createLibsqlStorage
