import { CmsError } from '@tanstack/cms-core'
import { fieldPath } from '@tanstack/cms-core/storage'
import type { AsyncLocalStorage } from 'node:async_hooks'
import type * as AsyncHooks from 'node:async_hooks'
import type * as Crypto from 'node:crypto'
import type * as Pg from 'pg'
import type {
  ApiKeyRecord,
  AuditRecord,
  AuthUserRecord,
  CommentRecord,
  DeadLetterRecord,
  DocumentIndex,
  EventRecord,
  EventStatus,
  IndexedDocumentRecord,
  MediaListFilter,
  MediaRecord,
  PendingRecord,
  ReleaseRecord,
  RevisionRecord,
  ScheduleRecord,
  UserRoleMappingRecord,
} from '@tanstack/cms-core/storage'
import {
  Parameters,
  filterQuery,
  identifier,
  jsonField,
  literal,
  orderQuery,
  pageQuery,
} from './query'
import {
  LATEST_POSTGRES_SCHEMA_VERSION,
  runPostgresMigrations,
  tableNames,
} from './migrations'
import type {
  PgClientLike,
  PgPoolLike,
  PostgresOps,
  PostgresOutboxEvent,
  PostgresStorage,
  PostgresStorageOptions,
} from './types'

/** Minimal row-shape constraint — matches `pg.QueryResultRow` structurally. */
type QueryResultRow = Record<string, unknown>

export {
  POSTGRES_MIGRATIONS,
  LATEST_POSTGRES_SCHEMA_VERSION,
} from './migrations'
export type { MigrationContext, PostgresMigration } from './migrations'
export type {
  PostgresFilter,
  PostgresOps,
  PostgresOutboxEvent,
  PostgresStorage,
  PostgresStorageOptions,
} from './types'

interface TransactionContext {
  client: PgClientLike
  active: boolean
  nesting: boolean
}

interface DocumentRow extends QueryResultRow {
  collection: string
  id: string
  doc: IndexedDocumentRecord['doc']
  index_data: DocumentIndex
  updated_at: Date | string
  pending_release_revision: number | null
  pending_release_unpublish: boolean
}

interface RecordRow<T> extends QueryResultRow {
  record: T
}

function toDocument(row: DocumentRow): IndexedDocumentRecord {
  return {
    // index_data should hold only DocumentIndex columns, but spread it FIRST so
    // a stray record field (doc/collection/id/updatedAt) that an older write
    // persisted into it can never shadow the authoritative columns below.
    ...row.index_data,
    collection: row.collection,
    id: row.id,
    doc: row.doc,
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : row.updated_at,
    // Pending-release state is owned by its own columns, not index_data, so a
    // content write cannot clobber it; surface it here after the spread.
    pendingReleaseRevision: row.pending_release_revision,
    pendingReleaseUnpublish: row.pending_release_unpublish,
  }
}

/** Postgres returns TIMESTAMPTZ columns as `Date`; the engine works in ISO strings. */
function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}
function isoOrNull(value: Date | string | null): string | null {
  return value === null ? null : iso(value)
}

interface EventOutboxRow extends QueryResultRow {
  id: string
  type: string
  collection: string | null
  doc_id: string | null
  actor: string
  occurred_at: Date | string
  data: EventRecord['data']
  status: EventStatus
  attempts: number
  next_attempt_at: Date | string | null
  causation_id: string | null
  causation_depth: number
}

interface DeadLetterRow extends QueryResultRow {
  id: string
  type: string
  collection: string | null
  doc_id: string | null
  actor: string
  occurred_at: Date | string
  data: DeadLetterRecord['data']
  attempts: number
  causation_id: string | null
  error: string
  failed_at: Date | string
}

interface ScheduleRow extends QueryResultRow {
  id: string
  handler_id: string
  cron: string
  next_run_at: Date | string
  payload: ScheduleRecord['payload']
}

function toEventRecord(row: EventOutboxRow): EventRecord {
  return {
    id: row.id,
    type: row.type,
    collection: row.collection,
    docId: row.doc_id,
    actor: row.actor,
    occurredAt: iso(row.occurred_at),
    data: row.data,
    status: row.status,
    attempts: Number(row.attempts),
    nextAttemptAt: isoOrNull(row.next_attempt_at),
    causationId: row.causation_id,
    causationDepth: Number(row.causation_depth),
  }
}

function toDeadLetterRecord(row: DeadLetterRow): DeadLetterRecord {
  return {
    id: row.id,
    type: row.type,
    collection: row.collection,
    docId: row.doc_id,
    actor: row.actor,
    occurredAt: iso(row.occurred_at),
    data: row.data,
    attempts: Number(row.attempts),
    causationId: row.causation_id,
    error: row.error,
    failedAt: iso(row.failed_at),
  }
}

function toScheduleRecord(row: ScheduleRow): ScheduleRecord {
  return {
    id: row.id,
    handlerId: row.handler_id,
    cron: row.cron,
    nextRunAt: iso(row.next_run_at),
    payload: row.payload ?? null,
  }
}

function resolve(
  value: string | (() => string | undefined) | undefined,
): string | undefined {
  return typeof value === 'function' ? value() : value
}

/** Hidden from browser bundlers: construction in cms.config.ts performs no Node imports or I/O. */
function runtimeImport<T>(specifier: string): Promise<T> {
  return import(/* @vite-ignore */ specifier) as Promise<T>
}

/** Short deterministic index identifiers, including Unicode/long collection names without truncation collisions. */
async function indexName(
  prefix: string,
  kind: string,
  key: unknown,
): Promise<string> {
  const { createHash } = await runtimeImport<typeof Crypto>('node:crypto')
  return (
    prefix +
    kind +
    createHash('sha256').update(JSON.stringify(key)).digest('hex').slice(0, 16)
  )
}

export function createPostgresStorage(
  options: PostgresStorageOptions,
): PostgresStorage {
  const prefix = options.prefix ?? 'cms_'
  const t = tableNames(prefix)
  if (!options.pool && !options.connectionString)
    throw new Error(
      'createPostgresStorage requires a connectionString or an existing pg Pool.',
    )
  if (
    options.acquisitionTimeoutMs !== undefined &&
    (!Number.isFinite(options.acquisitionTimeoutMs) ||
      options.acquisitionTimeoutMs <= 0)
  )
    throw new Error(
      'Postgres acquisitionTimeoutMs must be a positive finite number.',
    )
  let pool: PgPoolLike | undefined
  let migrationPool: PgPoolLike | undefined
  let opening: Promise<PgPoolLike> | undefined
  let migrationOpening: Promise<PgPoolLike> | undefined
  let initialized: Promise<void> | undefined
  let closed = false
  let context: AsyncLocalStorage<TransactionContext> | undefined
  let savepoint = 0
  const uniqueIndexes = new Map<string, { collection: string; field: string }>()

  async function getPool(): Promise<PgPoolLike> {
    if (closed) throw new Error('CMS Postgres storage is closed.')
    opening ??= (async () => {
      const { AsyncLocalStorage: Context } =
        await runtimeImport<typeof AsyncHooks>('node:async_hooks')
      context = new Context<TransactionContext>()
      if (options.pool) return (pool = options.pool)
      const pg = await runtimeImport<typeof Pg>('pg')
      const connectionString = resolve(options.connectionString)
      if (!connectionString)
        throw new Error(
          'CMS Postgres connectionString resolved to an empty value.',
        )
      pool = new pg.Pool({
        max: 10,
        connectionTimeoutMillis: 5000,
        statement_timeout: 30_000,
        ...options.poolOptions,
        connectionString,
      })
      // Idle connection failures are otherwise unhandled EventEmitter errors.
      pool.on('error', () => {
        /* pg evicts the failed idle client; later operations acquire a new one. */
      })
      return pool
    })().catch((error: unknown) => {
      opening = undefined
      throw error
    })
    return opening
  }

  function mapError(error: unknown): unknown {
    if (!error || typeof error !== 'object') return error
    const pg = error as { code?: string; constraint?: string; message?: string }
    if (pg.code === '23505') {
      if (pg.constraint === prefix + 'locators_unique')
        return new CmsError(
          'Another document already has this locator (its slug, or its id) in this collection and locale.',
          'VALIDATION_FAILED',
          [
            {
              path: ['locator'],
              message: 'Must be unique.',
              reason: 'unique_violation',
            },
          ],
        )
      const spec = uniqueIndexes.get(pg.constraint ?? '')
      if (spec)
        return new CmsError(
          `Invalid ${spec.collection} document: ${spec.field}: must be unique.`,
          'VALIDATION_FAILED',
          [
            {
              path: [spec.field],
              message: 'Must be unique.',
              reason: 'unique_violation',
            },
          ],
        )
      return new CmsError(
        'A CMS record with this unique value already exists.',
        'CONFLICT',
        { reason: 'unique_violation', constraint: pg.constraint },
      )
    }
    if (pg.code === '23503')
      return new CmsError(
        'The referenced CMS document does not exist or was deleted.',
        'CONFLICT',
        { constraint: pg.constraint },
      )
    if (pg.code === '40P01' || pg.code === '40001')
      return new CmsError(
        'Concurrent CMS writes conflicted. Retry the operation.',
        'CONFLICT',
        { postgresCode: pg.code },
      )
    return error
  }

  async function acquire(source: PgPoolLike): Promise<PgClientLike> {
    let expired = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const connecting = source.connect()
    // A host pool may have no timeout. Release clients granted after our deadline
    // so an abandoned FIFO waiter never leaks a checked-out connection.
    void connecting.then(
      (client) => {
        if (expired) client.release()
      },
      () => {},
    )
    try {
      return await Promise.race([
        connecting,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            expired = true
            reject(new Error('CMS Postgres acquisition timeout'))
          }, options.acquisitionTimeoutMs ?? 5000)
        }),
      ])
    } catch (error) {
      if (error instanceof Error && /timeout|timed out/i.test(error.message)) {
        throw new CmsError(
          'CMS Postgres connection acquisition timed out. Check pool sizing, unreleased clients, and your database connection limit.',
          'INTERNAL',
        )
      }
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  function transactionContext(
    explicit?: TransactionContext,
  ): TransactionContext | undefined {
    const tx = explicit ?? context?.getStore()
    if (tx && !tx.active)
      throw new Error('CMS Postgres transaction is no longer active.')
    return tx
  }

  async function query<R extends QueryResultRow>(
    sql: string,
    values: Array<unknown> = [],
    explicit?: TransactionContext,
  ): Promise<Array<R>> {
    const source = await getPool()
    const tx = transactionContext(explicit)
    const client = tx?.client ?? (await acquire(source))
    try {
      return (await client.query<R>(sql, values)).rows
    } catch (error) {
      throw mapError(error)
    } finally {
      if (!tx) client.release()
    }
  }

  async function lock(
    category: string,
    key: string,
    explicit?: TransactionContext,
  ): Promise<void> {
    if (transactionContext(explicit)) {
      await query(
        'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
        [prefix + category, key],
        explicit,
      )
    }
  }

  function opsFor(explicit?: TransactionContext): PostgresOps {
    const q = <R extends QueryResultRow>(
      sql: string,
      values: Array<unknown> = [],
    ) => query<R>(sql, values, explicit)
    const records = async <R>(sql: string, values: Array<unknown> = []) =>
      (await q<RecordRow<R>>(sql, values)).map((row) => row.record)
    const one = async <R>(name: string, id: string): Promise<R | null> =>
      (
        await records<R>(`SELECT record FROM ${t(name)} WHERE id = $1`, [id])
      )[0] ?? null
    const putRecord = async (
      name: string,
      record: { id: string },
      timestamp: string,
      column = 'created_at',
    ) => {
      await q(
        `INSERT INTO ${t(name)}(id, record, ${column}) VALUES ($1, $2::jsonb, $3) ON CONFLICT(id) DO UPDATE SET record = excluded.record || jsonb_build_object('createdAt', ${t(name)}.record->'createdAt')`,
        [record.id, JSON.stringify(record), timestamp],
      )
    }
    return {
      lockCollection: (collection) => lock('collection', collection, explicit),
      async getDocument(collection, id) {
        await lock('document', JSON.stringify([collection, id]), explicit)
        const [row] = await q<DocumentRow>(
          `SELECT d.* FROM ${t('documents')} d WHERE collection = $1 AND id = $2`,
          [collection, id],
        )
        return row ? toDocument(row) : null
      },
      async getDocuments(collection, ids) {
        if (!ids.length) return []
        for (const id of [...new Set(ids)].sort()) {
          await lock('document', JSON.stringify([collection, id]), explicit)
        }
        const rows = await q<DocumentRow>(
          `SELECT d.* FROM ${t('documents')} d WHERE collection = $1 AND id = ANY($2::text[])`,
          [collection, ids],
        )
        const byId = new Map(rows.map((row) => [row.id, toDocument(row)]))
        return ids.flatMap((id) => {
          const row = byId.get(id)
          return row ? [row] : []
        })
      },
      async findDocumentsBySlug(collection, slug) {
        return (
          await q<DocumentRow>(
            `SELECT d.* FROM ${t('documents')} d WHERE collection = $1 AND slug = $2 AND deleted_at IS NULL ORDER BY sequence`,
            [collection, slug.replace(/^\/+/, '')],
          )
        ).map(toDocument)
      },
      async findDocumentsByLocator(collection, locator, locale) {
        return q<{ id: string; locale: string }>(
          `SELECT doc_id AS id, locale FROM ${t('locators')} WHERE collection = $1 AND locator = $2${locale === undefined ? '' : ' AND locale = $3'}`,
          locale === undefined
            ? [collection, locator]
            : [collection, locator, locale],
        )
      },
      async queryDocuments(filter) {
        if (!filter.collections.length) return { items: [], total: 0 }
        const p = new Parameters()
        const where = filterQuery(filter, p)
        const [count] = await q<{ n: string }>(
          `SELECT count(*) AS n FROM ${t('documents')} d WHERE ${where}`,
          [...p.values],
        )
        const order = orderQuery(filter, p)
        const page = pageQuery(filter, p)
        const items = (
          await q<DocumentRow>(
            `SELECT d.* FROM ${t('documents')} d WHERE ${where} ORDER BY ${order}${page}`,
            p.values,
          )
        ).map(toDocument)
        return { items, total: Number(count?.n ?? 0) }
      },
      async findDueScheduled(nowIso) {
        return (
          await q<DocumentRow>(
            `SELECT d.* FROM ${t('documents')} d WHERE publish_at <= $1 AND published = FALSE AND deleted_at IS NULL ORDER BY publish_at, sequence`,
            [nowIso],
          )
        ).map(toDocument)
      },
      async findDueUnpublish(nowIso) {
        return (
          await q<DocumentRow>(
            `SELECT d.* FROM ${t('documents')} d WHERE unpublish_at <= $1 AND published = TRUE AND deleted_at IS NULL ORDER BY unpublish_at, sequence`,
            [nowIso],
          )
        ).map(toDocument)
      },
      async putDocument(record, index) {
        await lock(
          'document',
          JSON.stringify([record.collection, record.id]),
          explicit,
        )
        const parent =
          typeof record.doc.translationOf === 'string' &&
          record.doc.translationOf
            ? record.doc.translationOf
            : null
        await q(
          `INSERT INTO ${t('documents')}(collection, id, doc, doc_text, index_data, updated_at, publish_at, unpublish_at, translation_collection, translation_of, deleted_at)
          VALUES ($1, $2, $3::text::jsonb, $3::text, $4::jsonb, $5, $6, $7, $8, $9, $10)
          ON CONFLICT(collection, id) DO UPDATE SET doc = excluded.doc, doc_text = excluded.doc_text, index_data = excluded.index_data,
            updated_at = excluded.updated_at, publish_at = excluded.publish_at, unpublish_at = excluded.unpublish_at,
            translation_collection = excluded.translation_collection, translation_of = excluded.translation_of,
            deleted_at = excluded.deleted_at`,
          [
            record.collection,
            record.id,
            JSON.stringify(record.doc),
            // Pending-release state lives in its own columns (`setPendingRelease`),
            // never in index_data — strip it so a content write cannot clobber it.
            JSON.stringify({
              ...index,
              locators: undefined,
              pendingReleaseRevision: undefined,
              pendingReleaseUnpublish: undefined,
              // Defend against a caller handing a full IndexedDocumentRecord as
              // the index: record fields must never land in index_data, or a
              // stale `doc` here would read back over the real `doc` column.
              doc: undefined,
              collection: undefined,
              id: undefined,
              updatedAt: undefined,
            }),
            record.updatedAt,
            index.publishAt,
            index.unpublishAt,
            parent ? record.collection : null,
            parent,
            index.deletedAt ?? null,
          ],
        )
        if (!index.locators) return
        await q(
          `DELETE FROM ${t('locators')} WHERE collection = $1 AND doc_id = $2`,
          [record.collection, record.id],
        )
        if (index.locators.length === 0) return
        await q(
          `INSERT INTO ${t('locators')}(collection, locale, locator, doc_id)
          SELECT $1, locale, locator, $2 FROM unnest($3::text[], $4::text[]) AS l(locale, locator)`,
          [
            record.collection,
            record.id,
            index.locators.map((l) => l.locale),
            index.locators.map((l) => l.locator),
          ],
        )
      },
      async deleteDocument(collection, id) {
        await lock('document', JSON.stringify([collection, id]), explicit)
        await q(
          `DELETE FROM ${t('documents')} WHERE collection = $1 AND id = $2`,
          [collection, id],
        )
      },
      async getPending(id) {
        const pending = await one<PendingRecord>('pending', id)
        if (!pending || !transactionContext(explicit)) return pending
        await lock(
          'document',
          JSON.stringify([pending.collection, pending.docId]),
          explicit,
        )
        // Lock first, then read the version: a decision/replacement may have
        // completed while we were waiting for the document's pending slot.
        return one<PendingRecord>('pending', id)
      },
      async getPendingFor(collection, docId) {
        await lock('document', JSON.stringify([collection, docId]), explicit)
        return (
          (
            await records<PendingRecord>(
              `SELECT record FROM ${t('pending')} WHERE collection = $1 AND doc_id = $2 ORDER BY created_at DESC, sequence DESC LIMIT 1`,
              [collection, docId],
            )
          )[0] ?? null
        )
      },
      async listPending(page) {
        const p = new Parameters()
        return records<PendingRecord>(
          `SELECT record FROM ${t('pending')} ORDER BY created_at DESC, sequence DESC${pageQuery(page, p)}`,
          p.values,
        )
      },
      async listPendingCreates(collection, locale) {
        return records<PendingRecord>(
          `SELECT p.record FROM ${t('pending')} p WHERE p.collection = $1 AND p.record->>'type' = 'create'
          AND NOT EXISTS(SELECT 1 FROM ${t('documents')} d WHERE d.collection = p.collection AND d.id = p.doc_id)
          ${locale ? "AND coalesce(nullif(p.record->'after'->>'locale', ''), 'en') = $2" : ''} ORDER BY p.created_at, p.sequence`,
          locale ? [collection, locale] : [collection],
        )
      },
      async putPending(record) {
        await lock(
          'document',
          JSON.stringify([record.collection, record.docId]),
          explicit,
        )
        await q(
          `INSERT INTO ${t('pending')}(id, collection, doc_id, document_id, record, created_at, workflow_strategy, workflow_state, publish_at)
          VALUES ($1, $2, $3, CASE WHEN EXISTS(SELECT 1 FROM ${t('documents')} WHERE collection = $2 AND id = $3) OR $5 <> 'create' THEN $3 ELSE NULL END, $4::jsonb, $6, $7, $8::jsonb, $9)
          ON CONFLICT(id) DO UPDATE SET collection = excluded.collection, doc_id = excluded.doc_id, document_id = excluded.document_id, record = excluded.record, created_at = excluded.created_at,
            workflow_strategy = excluded.workflow_strategy, workflow_state = excluded.workflow_state, publish_at = excluded.publish_at`,
          [
            record.id,
            record.collection,
            record.docId,
            JSON.stringify(record),
            record.type,
            record.createdAt,
            record.workflow?.strategy ?? null,
            record.workflow ? JSON.stringify(record.workflow.state) : null,
            record.publishAt ?? null,
          ],
        )
      },
      findDuePendingPublish: (nowIso) =>
        records<PendingRecord>(
          `SELECT record FROM ${t('pending')} WHERE publish_at <= $1 ORDER BY publish_at, sequence`,
          [nowIso],
        ),
      async deletePending(id) {
        const pending = await one<PendingRecord>('pending', id)
        if (pending) {
          await lock(
            'document',
            JSON.stringify([pending.collection, pending.docId]),
            explicit,
          )
        }
        await q(`DELETE FROM ${t('pending')} WHERE id = $1`, [id])
      },
      async deletePendingFor(collection, docId) {
        await lock('document', JSON.stringify([collection, docId]), explicit)
        await q(
          `DELETE FROM ${t('pending')} WHERE collection = $1 AND doc_id = $2`,
          [collection, docId],
        )
      },
      listRevisions: (collection, docId) =>
        records<RevisionRecord>(
          `SELECT record FROM ${t('revisions')} WHERE collection = $1 AND doc_id = $2 ORDER BY revision DESC`,
          [collection, docId],
        ),
      async maxRevision(collection, docId) {
        await lock('document', JSON.stringify([collection, docId]), explicit)
        const [row] = await q<{ n: number }>(
          `SELECT coalesce(max(revision), 0) AS n FROM ${t('revisions')} WHERE collection = $1 AND doc_id = $2`,
          [collection, docId],
        )
        return Number(row?.n ?? 0)
      },
      async insertRevision(record) {
        // A rejected pending create has no committed parent. Cascading stores
        // retain its audit entry, but cannot retain a deleted-document revision.
        if (record.doc._deleted === true) {
          const rows = await q(
            `SELECT id FROM ${t('documents')} WHERE collection = $1 AND id = $2`,
            [record.collection, record.docId],
          )
          if (!rows.length) return
        }
        await q(
          `INSERT INTO ${t('revisions')}(id, collection, doc_id, revision, record, created_at) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
          [
            record.id,
            record.collection,
            record.docId,
            record.revision,
            JSON.stringify(record),
            record.createdAt,
          ],
        )
      },
      // Released publishing (ReleaseOps). ---------------------------------
      async setPendingRelease(collection, id, pending) {
        await lock('document', JSON.stringify([collection, id]), explicit)
        const revision =
          pending && 'revision' in pending ? pending.revision : null
        const unpublish = pending !== null && 'unpublish' in pending
        await q(
          `UPDATE ${t('documents')} SET pending_release_revision = $3, pending_release_unpublish = $4 WHERE collection = $1 AND id = $2`,
          [collection, id, revision, unpublish],
        )
      },
      async listPendingReleaseChanges() {
        const rows = await q<{
          collection: string
          id: string
          pending_release_revision: number | null
          pending_release_unpublish: boolean
        }>(
          `SELECT collection, id, pending_release_revision, pending_release_unpublish
           FROM ${t('documents')}
           WHERE pending_release_revision IS NOT NULL OR pending_release_unpublish = TRUE
           ORDER BY collection, id`,
        )
        return rows.map((r) => ({
          collection: r.collection,
          id: r.id,
          pendingReleaseRevision: r.pending_release_revision,
          pendingReleaseUnpublish: r.pending_release_unpublish,
        }))
      },
      async createRelease(record) {
        await q(
          `INSERT INTO ${t('releases')}(id, record, created_at) VALUES ($1, $2::jsonb, $3)`,
          [record.id, JSON.stringify(record), record.createdAt],
        )
      },
      async listReleases(limit) {
        return records<ReleaseRecord>(
          `SELECT record FROM ${t('releases')} ORDER BY sequence DESC LIMIT $1`,
          [limit],
        )
      },
      async getRelease(id) {
        return one<ReleaseRecord>('releases', id)
      },
      async getLiveRelease() {
        return (
          (
            await records<ReleaseRecord>(
              `SELECT record FROM ${t('releases')} WHERE status = 'live' ORDER BY sequence DESC LIMIT 1`,
            )
          )[0] ?? null
        )
      },
      async updateReleaseStatus(id, status) {
        await q(
          `UPDATE ${t('releases')} SET record = jsonb_set(record, '{status}', to_jsonb($2::text)) WHERE id = $1`,
          [id, status],
        )
      },
      async listAudit(page) {
        const p = new Parameters()
        return records<AuditRecord>(
          `SELECT record FROM ${t('audit')} ORDER BY at DESC, sequence DESC${pageQuery(page, p)}`,
          p.values,
        )
      },
      async insertAudit(record) {
        await q(
          `INSERT INTO ${t('audit')}(id, collection, doc_id, record, at, change_set) VALUES ($1, $2, $3, $4::jsonb, $5, $6)
          ON CONFLICT(id) DO UPDATE SET collection = excluded.collection, doc_id = excluded.doc_id, record = excluded.record, at = excluded.at, change_set = excluded.change_set`,
          [
            record.id,
            record.collection ?? null,
            record.docId ?? null,
            JSON.stringify(record),
            record.at,
            record.changeSet ?? null,
          ],
        )
      },
      async insertComment(record) {
        await q(
          `INSERT INTO ${t('comments')}(id, collection, doc_id, parent_id, resolved, record, created_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
          [
            record.id,
            record.collection,
            record.docId,
            record.parentId,
            record.resolved,
            JSON.stringify(record),
            record.createdAt,
          ],
        )
      },
      getComment: (id) => one<CommentRecord>('comments', id),
      listComments: (collection, docId) =>
        records<CommentRecord>(
          `SELECT record FROM ${t('comments')} WHERE collection = $1 AND doc_id = $2 ORDER BY created_at, sequence`,
          [collection, docId],
        ),
      async setCommentResolved(id, resolved, resolvedBy, resolvedAt) {
        await q(
          `UPDATE ${t('comments')} SET resolved = $2,
             record = record || jsonb_build_object('resolved', $2::boolean, 'resolvedBy', $3::text, 'resolvedAt', $4::text)
           WHERE id = $1`,
          [id, resolved, resolvedBy, resolvedAt],
        )
      },
      async deleteComment(id) {
        await q(
          `DELETE FROM ${t('comments')} WHERE id = $1 OR parent_id = $1`,
          [id],
        )
      },
      async deleteCommentsFor(collection, docId) {
        await q(
          `DELETE FROM ${t('comments')} WHERE collection = $1 AND doc_id = $2`,
          [collection, docId],
        )
      },
      async countOpenComments(collection, docIds) {
        if (docIds.length === 0) return {}
        const rows = await q<{ doc_id: string; n: string }>(
          `SELECT doc_id, count(*) AS n FROM ${t('comments')}
           WHERE collection = $1 AND resolved = false AND doc_id = ANY($2::text[])
           GROUP BY doc_id`,
          [collection, [...docIds]],
        )
        const out: Record<string, number> = {}
        for (const row of rows) out[row.doc_id] = Number(row.n)
        return out
      },
      getMedia: (id) => one<MediaRecord>('media', id),
      async listMedia(filter?: MediaListFilter) {
        const where: Array<string> = []
        const countParams = new Parameters()
        if (filter?.kind) {
          where.push(
            filter.kind === 'image'
              ? `(record->>'kind' = ${countParams.add(filter.kind)} OR record->>'kind' IS NULL)`
              : `record->>'kind' = ${countParams.add(filter.kind)}`,
          )
        }
        if (filter?.search) {
          const like = `%${filter.search.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`
          const pat = countParams.add(like)
          where.push(
            `(lower(record->>'filename') LIKE ${pat} ESCAPE '\\'` +
              ` OR lower(coalesce(record->>'alt', '')) LIKE ${pat} ESCAPE '\\'` +
              ` OR lower(coalesce(record->>'tags', '')) LIKE ${pat} ESCAPE '\\')`,
          )
        }
        const whereClause = where.length ? ` WHERE ${where.join(' AND ')}` : ''
        const [row] = await q<{ n: string }>(
          `SELECT count(*) AS n FROM ${t('media')}${whereClause}`,
          countParams.values,
        )
        // Rebuild params for the data query (same predicates, fresh placeholders).
        const p = new Parameters()
        const dataWhere: Array<string> = []
        if (filter?.kind) {
          dataWhere.push(
            filter.kind === 'image'
              ? `(record->>'kind' = ${p.add(filter.kind)} OR record->>'kind' IS NULL)`
              : `record->>'kind' = ${p.add(filter.kind)}`,
          )
        }
        if (filter?.search) {
          const like = `%${filter.search.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`
          const pat = p.add(like)
          dataWhere.push(
            `(lower(record->>'filename') LIKE ${pat} ESCAPE '\\'` +
              ` OR lower(coalesce(record->>'alt', '')) LIKE ${pat} ESCAPE '\\'` +
              ` OR lower(coalesce(record->>'tags', '')) LIKE ${pat} ESCAPE '\\')`,
          )
        }
        const dataWhereClause = dataWhere.length
          ? ` WHERE ${dataWhere.join(' AND ')}`
          : ''
        const items = await records<MediaRecord>(
          `SELECT record FROM ${t('media')}${dataWhereClause} ORDER BY created_at DESC, sequence DESC${pageQuery(filter, p)}`,
          p.values,
        )
        return { items, total: Number(row?.n ?? 0) }
      },
      putMedia: (record) => putRecord('media', record, record.createdAt),
      async deleteMedia(id) {
        await q(`DELETE FROM ${t('media')} WHERE id = $1`, [id])
      },
      async findDocumentsContaining(needle, limit = 50) {
        if (!needle) return []
        return q<{ collection: string; id: string }>(
          `SELECT collection, id FROM ${t('documents')} WHERE strpos(doc_text, $1) > 0 ORDER BY collection, id LIMIT $2`,
          [needle, limit],
        )
      },
      async getApiKeyByHash(hash) {
        return (
          (
            await records<ApiKeyRecord>(
              `SELECT record FROM ${t('api_keys')} WHERE hash = $1`,
              [hash],
            )
          )[0] ?? null
        )
      },
      listApiKeys: () =>
        records<ApiKeyRecord>(
          `SELECT record FROM ${t('api_keys')} ORDER BY created_at DESC, id`,
        ),
      async putApiKey(record) {
        await q(
          `INSERT INTO ${t('api_keys')}(id, hash, record, created_at) VALUES ($1, $2, $3::jsonb, $4)
          ON CONFLICT(id) DO UPDATE SET record = excluded.record || jsonb_build_object('hash', ${t('api_keys')}.hash, 'prefix', ${t('api_keys')}.record->'prefix', 'createdAt', ${t('api_keys')}.record->'createdAt')`,
          [record.id, record.hash, JSON.stringify(record), record.createdAt],
        )
      },
      listUserRoleMappings: () =>
        records<UserRoleMappingRecord>(
          `SELECT record FROM ${t('user_roles')} ORDER BY created_at DESC, id`,
        ),
      async getUserRoleMappingByUserId(userId) {
        return (
          (
            await records<UserRoleMappingRecord>(
              `SELECT record FROM ${t('user_roles')} WHERE user_id = $1`,
              [userId],
            )
          )[0] ?? null
        )
      },
      async getUserRoleMappingByEmail(email) {
        return (
          (
            await records<UserRoleMappingRecord>(
              `SELECT record FROM ${t('user_roles')} WHERE email = $1`,
              [email],
            )
          )[0] ?? null
        )
      },
      async putUserRoleMapping(record) {
        await q(
          `INSERT INTO ${t('user_roles')}(id, user_id, email, record, created_at) VALUES ($1, $2, $3, $4::jsonb, $5)
          ON CONFLICT(id) DO UPDATE SET user_id = excluded.user_id, email = excluded.email,
            record = excluded.record || jsonb_build_object('createdAt', ${t('user_roles')}.record->'createdAt')`,
          [
            record.id,
            record.userId ?? null,
            record.email ?? null,
            JSON.stringify(record),
            record.createdAt,
          ],
        )
      },
      async deleteUserRoleMapping(id) {
        await q(`DELETE FROM ${t('user_roles')} WHERE id = $1`, [id])
      },
      async getAuthUserById(id) {
        return (
          (
            await records<AuthUserRecord>(
              `SELECT record FROM ${t('auth_users')} WHERE id = $1`,
              [id],
            )
          )[0] ?? null
        )
      },
      async getAuthUserByEmail(email) {
        return (
          (
            await records<AuthUserRecord>(
              `SELECT record FROM ${t('auth_users')} WHERE email = $1`,
              [email],
            )
          )[0] ?? null
        )
      },
      async getAuthUserByInviteTokenHash(hash) {
        return (
          (
            await records<AuthUserRecord>(
              `SELECT record FROM ${t('auth_users')} WHERE invite_token_hash = $1`,
              [hash],
            )
          )[0] ?? null
        )
      },
      listAuthUsers: () =>
        records<AuthUserRecord>(
          `SELECT record FROM ${t('auth_users')} ORDER BY created_at DESC, id`,
        ),
      async putAuthUser(record) {
        await q(
          `INSERT INTO ${t('auth_users')}(id, email, invite_token_hash, record, created_at) VALUES ($1, $2, $3, $4::jsonb, $5)
          ON CONFLICT(id) DO UPDATE SET email = excluded.email, invite_token_hash = excluded.invite_token_hash,
            record = excluded.record || jsonb_build_object('createdAt', ${t('auth_users')}.record->'createdAt')`,
          [
            record.id,
            record.email,
            record.inviteTokenHash ?? null,
            JSON.stringify(record),
            record.createdAt,
          ],
        )
      },
      async getMeta(key) {
        await lock('meta', key, explicit)
        const [row] = await q<{ value: string }>(
          `SELECT value FROM ${t('meta')} WHERE key = $1`,
          [key],
        )
        return row?.value ?? null
      },
      async setMeta(key, value) {
        await lock('meta', key, explicit)
        await q(
          `INSERT INTO ${t('meta')}(key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          [key, value],
        )
      },
      async count(collection, filter = {}) {
        const p = new Parameters()
        const [row] = await q<{ n: string }>(
          `SELECT count(*) AS n FROM ${t('documents')} d WHERE ${filterQuery({ ...filter, collections: [collection] }, p)}`,
          p.values,
        )
        return Number(row?.n ?? 0)
      },
      async groupBy(collection, field, filter = {}) {
        const p = new Parameters()
        const column: Record<string, string> = {
          id: 'id',
          title: 'title',
          slug: 'slug',
          locale: 'locale',
          published: 'published',
          updatedAt: 'updated_at',
          publishAt: 'publish_at',
          unpublishAt: 'unpublish_at',
        }
        fieldPath(field)
        const expr = column[field]
          ? `to_jsonb(d.${column[field]})`
          : `NULLIF(${jsonField(field)}, 'null'::jsonb)`
        const rows = await q<{ value: unknown; n: string }>(
          `SELECT ${expr} AS value, count(*) AS n FROM ${t('documents')} d WHERE ${filterQuery({ ...filter, collections: [collection] }, p)} GROUP BY ${expr} ORDER BY ${expr} NULLS LAST`,
          p.values,
        )
        return rows.map(({ value, n }) => ({
          value: value ?? null,
          count: Number(n),
        }))
      },
      async insertOutboxEvent(event) {
        const scoped = event.documentScoped ?? event.event !== 'delete'
        if (scoped && (!event.collection || !event.docId))
          throw new Error(
            'Document-scoped outbox events require collection and docId.',
          )
        await q(
          `INSERT INTO ${t('events')}(id, collection, doc_id, record, created_at, available_at, attempts) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
          [
            event.id,
            scoped ? event.collection : null,
            scoped ? event.docId : null,
            JSON.stringify(event),
            event.createdAt,
            event.availableAt ?? event.createdAt,
            event.attempts ?? 0,
          ],
        )
      },
      async listOutboxEvents(filter = {}) {
        const p = new Parameters()
        const clauses: Array<string> = []
        if (filter.collection)
          clauses.push(`record->>'collection' = ${p.add(filter.collection)}`)
        if (filter.docId)
          clauses.push(`record->>'docId' = ${p.add(filter.docId)}`)
        if (filter.dueAt) clauses.push(`available_at <= ${p.add(filter.dueAt)}`)
        return records<PostgresOutboxEvent>(
          `SELECT record FROM ${t('events')}${clauses.length ? ` WHERE ${clauses.join(' AND ')}` : ''} ORDER BY available_at, created_at, id${pageQuery(filter, p)}`,
          p.values,
        )
      },
      async deleteOutboxEvent(id) {
        await q(`DELETE FROM ${t('events')} WHERE id = $1`, [id])
      },

      // --- Engine async-event outbox (core `OutboxOps`) --------------------
      async insertEvent(event: EventRecord) {
        await q(
          `INSERT INTO ${t('event_outbox')}
             (id, type, collection, doc_id, actor, occurred_at, data, status, attempts, next_attempt_at, causation_id, causation_depth)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12)`,
          [
            event.id,
            event.type,
            event.collection,
            event.docId,
            event.actor,
            event.occurredAt,
            JSON.stringify(event.data),
            event.status,
            event.attempts,
            event.nextAttemptAt,
            event.causationId,
            event.causationDepth,
          ],
        )
      },
      async claimEvents(nowIso, limit) {
        // Atomic claim: `FOR UPDATE SKIP LOCKED` lets many dispatchers pull
        // disjoint rows without blocking each other (one statement = one tx).
        // The CTE's outer ORDER BY matters: `UPDATE … RETURNING` does not
        // preserve the subquery's order, so sort the claimed rows by insertion
        // order (`occurred_at, seq`) to deliver events in the order they fired.
        const rows = await q<EventOutboxRow>(
          `WITH claimed AS (
             UPDATE ${t('event_outbox')} SET status = 'claimed', claimed_at = $1
             WHERE id IN (
               SELECT id FROM ${t('event_outbox')}
               WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= $1)
               ORDER BY occurred_at, seq
               FOR UPDATE SKIP LOCKED
               LIMIT $2
             )
             RETURNING *
           )
           SELECT * FROM claimed ORDER BY occurred_at, seq`,
          [nowIso, limit],
        )
        return rows.map(toEventRecord)
      },
      async markEventDone(id) {
        await q(`DELETE FROM ${t('event_outbox')} WHERE id = $1`, [id])
      },
      async markEventFailed(id, attempts, nextAttemptAt, _error, data) {
        await q(
          `UPDATE ${t('event_outbox')}
             SET status = 'pending', attempts = $2, next_attempt_at = $3, claimed_at = NULL, data = coalesce($4::jsonb, data)
           WHERE id = $1`,
          [
            id,
            attempts,
            nextAttemptAt,
            data === undefined ? null : JSON.stringify(data),
          ],
        )
      },
      async deadLetterEvent(event: EventRecord, error: string) {
        // Move to the dead-letter table and drop from the outbox, atomically.
        // `q` is bound to `explicit`; inside `transact` with no explicit
        // context it still resolves the async-local transaction client.
        await transact(async () => {
          await q(
            `INSERT INTO ${t('event_dead_letters')}
               (id, type, collection, doc_id, actor, occurred_at, data, attempts, causation_id, error, failed_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11)
             ON CONFLICT(id) DO UPDATE SET error = excluded.error, failed_at = excluded.failed_at`,
            [
              event.id,
              event.type,
              event.collection,
              event.docId,
              event.actor,
              event.occurredAt,
              JSON.stringify(event.data),
              event.attempts,
              event.causationId,
              error,
              new Date().toISOString(),
            ],
          )
          await q(`DELETE FROM ${t('event_outbox')} WHERE id = $1`, [event.id])
        }, explicit)
      },
      async reclaimStaleEvents(olderThanIso: string) {
        const rows = await q<{ id: string }>(
          `UPDATE ${t('event_outbox')} SET status = 'pending', claimed_at = NULL
           WHERE status = 'claimed' AND claimed_at IS NOT NULL AND claimed_at < $1
           RETURNING id`,
          [olderThanIso],
        )
        return rows.length
      },
      async listDeadLetters(page) {
        const p = new Parameters()
        return (
          await q<DeadLetterRow>(
            `SELECT * FROM ${t('event_dead_letters')} ORDER BY failed_at DESC, id${pageQuery(page ?? {}, p)}`,
            p.values,
          )
        ).map(toDeadLetterRecord)
      },
      async upsertSchedule(schedule: ScheduleRecord) {
        await q(
          `INSERT INTO ${t('event_schedules')}(id, handler_id, cron, next_run_at, payload)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT(id) DO UPDATE SET
             handler_id = excluded.handler_id, cron = excluded.cron,
             next_run_at = excluded.next_run_at, payload = excluded.payload`,
          [
            schedule.id,
            schedule.handlerId,
            schedule.cron,
            schedule.nextRunAt,
            schedule.payload === null ? null : JSON.stringify(schedule.payload),
          ],
        )
      },
      async deleteSchedulesExcept(ids) {
        if (ids.length === 0) {
          await q(`DELETE FROM ${t('event_schedules')}`)
          return
        }
        await q(
          `DELETE FROM ${t('event_schedules')} WHERE id <> ALL($1::text[])`,
          [[...ids]],
        )
      },
      async dueSchedules(nowIso) {
        return (
          await q<ScheduleRow>(
            `SELECT * FROM ${t('event_schedules')} WHERE next_run_at <= $1 ORDER BY next_run_at${transactionContext(explicit) ? ' FOR UPDATE SKIP LOCKED' : ''}`,
            [nowIso],
          )
        ).map(toScheduleRecord)
      },
      async setScheduleNextRun(id, nextRunAt) {
        await q(
          `UPDATE ${t('event_schedules')} SET next_run_at = $2 WHERE id = $1`,
          [id, nextRunAt],
        )
      },
      async listSchedules() {
        return (
          await q<ScheduleRow>(
            `SELECT * FROM ${t('event_schedules')} ORDER BY next_run_at`,
          )
        ).map(toScheduleRecord)
      },

      transact: (fn) => transact(fn, explicit),
    }
  }

  async function transact<T>(
    fn: (tx: PostgresOps) => Promise<T>,
    explicit?: TransactionContext,
  ): Promise<T> {
    const source = await getPool()
    const scope = context
    if (!scope)
      throw new Error('CMS Postgres transaction context is unavailable.')
    const parent = transactionContext(explicit)
    if (parent) {
      if (parent.nesting)
        throw new Error(
          'Overlapping nested CMS transactions are unsupported; await each nested transaction.',
        )
      parent.nesting = true
      const name = `cms_savepoint_${++savepoint}`
      const child: TransactionContext = {
        client: parent.client,
        active: true,
        nesting: false,
      }
      try {
        await parent.client.query(`SAVEPOINT ${name}`)
        try {
          const result = await scope.run(child, () => fn(opsFor(child)))
          await parent.client.query(`RELEASE SAVEPOINT ${name}`)
          return result
        } catch (error) {
          await parent.client.query(`ROLLBACK TO SAVEPOINT ${name}`)
          await parent.client.query(`RELEASE SAVEPOINT ${name}`)
          throw mapError(error)
        }
      } finally {
        child.active = false
        parent.nesting = false
      }
    }
    const client = await acquire(source)
    const tx: TransactionContext = { client, active: true, nesting: false }
    let destroyed = false
    try {
      await client.query('BEGIN')
      const result = await scope.run(tx, () => fn(opsFor(tx)))
      const committed = await client.query('COMMIT')
      if (committed.command !== 'COMMIT')
        throw new CmsError(
          'CMS Postgres transaction was aborted by a failed statement. Use a nested transact() savepoint to recover from an expected database error.',
          'CONFLICT',
        )
      return result
    } catch (error) {
      try {
        await client.query('ROLLBACK')
      } catch {
        client.release(true)
        destroyed = true
        throw mapError(error)
      }
      throw mapError(error)
    } finally {
      tx.active = false
      if (!destroyed) client.release()
    }
  }

  async function getMigrationPool(): Promise<PgPoolLike> {
    if (closed) throw new Error('CMS Postgres storage is closed.')
    if (options.migrationPool) return options.migrationPool
    if (!options.migrationConnectionString) return getPool()
    migrationOpening ??= (async () => {
      const pg = await runtimeImport<typeof Pg>('pg')
      const connectionString = resolve(options.migrationConnectionString)
      if (!connectionString)
        throw new Error(
          'CMS Postgres migrationConnectionString resolved to an empty value.',
        )
      migrationPool = new pg.Pool({
        max: 1,
        connectionTimeoutMillis: 5000,
        ...options.poolOptions,
        connectionString,
      })
      migrationPool.on('error', () => {})
      return migrationPool
    })().catch((error: unknown) => {
      migrationOpening = undefined
      throw error
    })
    return migrationOpening
  }

  async function migrateTo(version: number): Promise<Array<number>> {
    if (transactionContext())
      throw new Error(
        'Run CMS schema migrations outside document transactions.',
      )
    const client = await acquire(await getMigrationPool())
    try {
      return await runPostgresMigrations(
        client,
        prefix,
        version,
        options.migrationLockTimeoutMs,
      )
    } finally {
      client.release()
    }
  }

  return {
    name: 'postgres',
    version: 1,
    transactionMode: 'atomic',
    ...opsFor(),
    transaction: (fn) => transact(fn),
    init() {
      initialized ??= migrateTo(LATEST_POSTGRES_SCHEMA_VERSION)
        .then(() => {})
        .catch((error: unknown) => {
          initialized = undefined
          throw error
        })
      return initialized
    },
    async migrate() {
      const versions = await migrateTo(LATEST_POSTGRES_SCHEMA_VERSION)
      initialized = Promise.resolve()
      return versions
    },
    async migrateTo(version) {
      const versions = await migrateTo(version)
      initialized =
        version === LATEST_POSTGRES_SCHEMA_VERSION
          ? Promise.resolve()
          : undefined
      return versions
    },
    async schemaStatus() {
      const [exists] = await query<{ name: string | null }>(
        'SELECT to_regclass($1)::text AS name',
        [prefix + 'schema_migrations'],
      )
      const [row] = exists?.name
        ? await query<{ n: number }>(
            `SELECT coalesce(max(version), 0) AS n FROM ${t('schema_migrations')}`,
          )
        : []
      return {
        current: Number(row?.n ?? 0),
        latest: LATEST_POSTGRES_SCHEMA_VERSION,
      }
    },
    async ensureIndexes(fields) {
      for (const field of new Set(fields)) {
        fieldPath(field)
        const name = await indexName(prefix, 'idx_field_', field)
        await query(
          `CREATE INDEX IF NOT EXISTS ${identifier(name)} ON ${t('documents')}(collection, (${jsonField(field).replace('d.doc', 'doc')}))`,
        )
      }
    },
    async ensureUniqueIndexes(specs) {
      const wanted = new Map<string, { collection: string; field: string }>()
      for (const spec of specs) {
        fieldPath(spec.field)
        wanted.set(
          await indexName(prefix, 'uidx_', [spec.collection, spec.field]),
          spec,
        )
      }
      const source = await getPool()
      const client = await acquire(source)
      try {
        await client.query('BEGIN')
        await client.query(
          'SELECT pg_advisory_xact_lock(hashtext(current_database()), hashtext($1))',
          [prefix + 'unique-indexes'],
        )
        const existing = await client.query<{ indexname: string }>(
          `SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND tablename = $1`,
          [prefix + 'documents'],
        )
        for (const { indexname } of existing.rows)
          if (indexname.startsWith(prefix + 'uidx_') && !wanted.has(indexname))
            await client.query(`DROP INDEX ${identifier(indexname)}`)
        for (const [name, spec] of wanted) {
          const expr = jsonField(spec.field).replace('d.doc', 'doc')
          await client.query(
            `CREATE UNIQUE INDEX IF NOT EXISTS ${identifier(name)} ON ${t('documents')}((${expr})) WHERE collection = ${literal(spec.collection)} AND ${expr} IS NOT NULL AND ${expr} <> 'null'::jsonb AND ${expr} <> '""'::jsonb`,
          )
        }
        await client.query('COMMIT')
        uniqueIndexes.clear()
        for (const [name, spec] of wanted) uniqueIndexes.set(name, spec)
      } catch (error) {
        await client.query('ROLLBACK')
        throw new CmsError(
          'Cannot enforce CMS unique fields. Fix duplicate existing values before migrating.',
          'CONFLICT',
          {
            fields: specs,
            cause: error instanceof Error ? error.message : String(error),
          },
        )
      } finally {
        client.release()
      }
    },
    async close() {
      if (transactionContext())
        throw new Error(
          'Cannot close CMS Postgres storage inside a transaction.',
        )
      if (closed) return
      closed = true
      if (opening) await opening.catch(() => {})
      if (migrationOpening) await migrationOpening.catch(() => {})
      if (pool && !options.pool) await pool.end()
      if (migrationPool) await migrationPool.end()
      context?.disable()
    },
  }
}

/** @deprecated Use `createPostgresStorage`. Renamed for TanStack createNNN convention; removed before 1.0. */
export const postgresStorage = createPostgresStorage
