import type {
  StorageAdapter,
  StorageOps,
  StorageFilter,
  Page,
} from '@tanstack/cms-core/storage'

/**
 * Structural subset of `pg.Pool` — only the members this adapter uses at
 * runtime. A real `pg.Pool` is assignable here; consumers do not need
 * `@types/pg` to satisfy this type.
 */
export interface PgPoolLike {
  connect: () => Promise<PgClientLike>
  on: (event: 'error', listener: (err: Error) => void) => unknown
  end: () => Promise<void>
}

/**
 * Structural subset of `pg.PoolClient` — only the members this adapter uses
 * at runtime. A real `pg.PoolClient` is assignable here.
 */
export interface PgClientLike {
  query: <R extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    values?: Array<unknown>,
  ) => Promise<{ rows: Array<R>; command?: string }>
  release: (destroy?: boolean) => void
}

/**
 * Structural subset of `pg.PoolConfig` — only the shape needed to let callers
 * pass pool-construction overrides without importing `@types/pg`. This is
 * intentionally wide (index signature) so any valid `pg.PoolConfig` is
 * assignable.
 */
export type PgPoolConfigLike = {
  max?: number
  connectionTimeoutMillis?: number
  statement_timeout?: number
  [key: string]: unknown
}

export type PostgresFilter = StorageFilter

export interface PostgresOutboxEvent {
  id: string
  event: string
  collection?: string
  docId?: string
  payload: unknown
  createdAt: string
  availableAt?: string
  attempts?: number
  /** Delete events must survive their document; defaults to false for `delete`. */
  documentScoped?: boolean
}

export interface PostgresOps extends StorageOps {
  count: (collection: string, filter?: PostgresFilter) => Promise<number>
  groupBy: (
    collection: string,
    field: string,
    filter?: PostgresFilter,
  ) => Promise<Array<{ value: unknown; count: number }>>
  insertOutboxEvent: (event: PostgresOutboxEvent) => Promise<void>
  listOutboxEvents: (
    filter?: Page & { collection?: string; docId?: string; dueAt?: string },
  ) => Promise<Array<PostgresOutboxEvent>>
  deleteOutboxEvent: (id: string) => Promise<void>
  /** Nested calls on this transaction use savepoints on the same client. */
  transact: <T>(fn: (tx: PostgresOps) => Promise<T>) => Promise<T>
}

export interface PostgresStorage
  extends Omit<StorageAdapter, keyof PostgresOps>, PostgresOps {
  migrate: () => Promise<Array<number>>
  schemaStatus: () => Promise<{ current: number; latest: number }>
  ensureIndexes: NonNullable<StorageAdapter['ensureIndexes']>
  ensureUniqueIndexes: NonNullable<StorageAdapter['ensureUniqueIndexes']>
  migrateTo: (version: number) => Promise<Array<number>>
}

export interface PostgresStorageOptions {
  connectionString?: string | (() => string | undefined)
  /** Host-owned pools are never closed by the adapter. */
  pool?: PgPoolLike
  prefix?: string
  /** Overrides for adapter-owned pools; defaults: max 10, connection timeout 5s, statement timeout 30s. */
  poolOptions?: Omit<PgPoolConfigLike, 'connectionString'>
  /** Use a direct/session-pooled connection for migration session locks. */
  migrationConnectionString?: string | (() => string | undefined)
  migrationPool?: PgPoolLike
  migrationLockTimeoutMs?: number
  /** Maximum wait for a client, including queues in a host-owned pool. Default 5s. */
  acquisitionTimeoutMs?: number
}
