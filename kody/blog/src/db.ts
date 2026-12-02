import { neon } from '@neondatabase/serverless'
import { packageStorage } from 'kody:runtime'
import type { ReadRecord, ReadStore } from '@tanstack/cms-core/read'

// Lightweight Neon integration: the HTTP (`neon()`) driver is a stateless
// fetch-per-query — no WebSocket, no pool, nothing to instantiate at boot.

const DB_KEY = 'DATABASE_URL'

export async function getConnectionString(): Promise<string | undefined> {
  const value = await packageStorage().get(DB_KEY)
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export async function setConnectionString(value: string): Promise<void> {
  await packageStorage().set(DB_KEY, value)
}

function toRecord(row: { id: unknown; doc: unknown }): ReadRecord {
  const doc =
    row.doc && typeof row.doc === 'object'
      ? (row.doc as Record<string, unknown>)
      : typeof row.doc === 'string'
        ? (JSON.parse(row.doc) as Record<string, unknown>)
        : {}
  return { id: String(row.id), doc }
}

/**
 * A ~15-line `ReadStore` (from `@tanstack/cms-core/read`) over the CMS's
 * `cms_documents` table via the Neon HTTP driver. This is the whole DB layer a
 * public site needs — no engine, no pool.
 */
export function makeReadStore(connectionString: string): ReadStore {
  const sql = neon(connectionString)
  return {
    async getDocument(collection, id) {
      const rows = (await sql`
        select id, doc from cms_documents
        where collection = ${collection} and id = ${id}
        limit 1
      `) as Array<{ id: unknown; doc: unknown }>
      return rows.length ? toRecord(rows[0]) : null
    },
    async queryDocuments({ collections, limit = 100 }) {
      const collection = collections[0]
      const rows = (await sql`
        select id, doc from cms_documents
        where collection = ${collection} and published = true
        order by (doc->>'publishedDate') desc nulls last
        limit ${limit}
      `) as Array<{ id: unknown; doc: unknown }>
      const items = rows.map(toRecord)
      return { items, total: items.length }
    },
  }
}
