import { randomUUID } from 'node:crypto'
import { afterAll, afterEach } from 'vitest'
import { Pool } from 'pg'
import type { DocumentIndex } from '@tanstack/cms-core/storage'
import { createPostgresStorage } from '../src'
import type { PostgresStorage } from '../src'

export const url = process.env.POSTGRES_TEST_URL
export const pool = url
  ? new Pool({ connectionString: url, max: 15, connectionTimeoutMillis: 3000 })
  : undefined
export const now = '2026-01-01T00:00:00.000Z'
const prefixes = new Set<string>()
const storages: Array<PostgresStorage> = []

export function newPrefix(): string {
  const prefix = `test_${randomUUID().replaceAll('-', '').slice(0, 16)}_`
  prefixes.add(prefix)
  return prefix
}

export function createStorage(prefix = newPrefix()): PostgresStorage {
  if (!pool)
    throw new Error('Set POSTGRES_TEST_URL to run Postgres integration tests.')
  const storage = createPostgresStorage({ pool, prefix })
  storages.push(storage)
  return storage
}

export async function readyStorage(): Promise<PostgresStorage> {
  const storage = createStorage()
  await storage.init()
  return storage
}

export function index(
  title: string,
  extra: Partial<DocumentIndex> = {},
): DocumentIndex {
  return {
    title,
    published: false,
    slug: null,
    locale: 'en',
    publishAt: null,
    unpublishAt: null,
    deletedAt: null,
    ...extra,
  }
}

afterEach(async () => {
  for (const storage of storages.splice(0)) await storage.close()
  if (!pool) return
  for (const prefix of prefixes) {
    const { rows } = await pool.query<{ tablename: string }>(
      'SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND left(tablename, length($1)) = $1',
      [prefix],
    )
    for (const { tablename } of rows)
      await pool.query(`DROP TABLE IF EXISTS "${tablename}" CASCADE`)
    await pool.query(
      `DROP FUNCTION IF EXISTS "${prefix}unlink_translation"(); DROP FUNCTION IF EXISTS "${prefix}attach_pending"()`,
    )
  }
  prefixes.clear()
})

afterAll(async () => {
  await pool?.end()
})
