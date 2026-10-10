import type { Pool, PoolConfig } from 'pg'
import type {
  StorageAdapter,
  StorageOps,
  StorageFilter,
  Page,
} from '@tanstack/cms-core/storage'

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
  pool?: Pool
  prefix?: string
  /** Overrides for adapter-owned pools; defaults: max 10, connection timeout 5s, statement timeout 30s. */
  poolOptions?: Omit<PoolConfig, 'connectionString'>
  /** Use a direct/session-pooled connection for migration session locks. */
  migrationConnectionString?: string | (() => string | undefined)
  migrationPool?: Pool
  migrationLockTimeoutMs?: number
  /** Maximum wait for a client, including queues in a host-owned pool. Default 5s. */
  acquisitionTimeoutMs?: number
}
