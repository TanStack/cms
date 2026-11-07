/**
 * In-memory `StorageQuery` evaluator — filters, scores, sorts, and paginates a
 * set of already-loaded records the same way the SQL engine does. Used to merge
 * results when a query spans more than one storage adapter (per-collection
 * storage composed under one CMS).
 */
import { assertWhereClause, matchesWhere, recordValue } from './where'
import type {
  IndexedDocumentRecord,
  StorageQuery,
  StorageQueryResult,
} from './types'

function extractSortValue(
  r: IndexedDocumentRecord,
  field: string,
): string | number | boolean | null | undefined {
  switch (field) {
    case 'id':
      return r.id
    case 'title':
      return r.title
    case 'updatedAt':
    case '_updatedAt':
      return r.updatedAt
    case 'publishAt':
      return r.publishAt
    case 'unpublishAt':
      return r.unpublishAt
    case 'published':
      return r.published ? 1 : 0
    case 'locale':
      return r.locale
    case 'slug':
      return r.slug
    default: {
      const v = recordValue(r, field)
      if (
        typeof v === 'string' ||
        typeof v === 'number' ||
        typeof v === 'boolean'
      ) {
        return v
      }
      return null
    }
  }
}

/**
 * Evaluate a `StorageQuery` against an in-memory record set. Used by
 * cross-adapter composite queries.
 */
export function evaluateStorageQuery(
  allRecords: ReadonlyArray<IndexedDocumentRecord>,
  query: StorageQuery,
): StorageQueryResult {
  if (query.collections.length === 0) return { items: [], total: 0 }
  for (const clause of query.where ?? []) assertWhereClause(clause)
  const colOrder = new Map(query.collections.map((c, idx) => [c, idx]))
  const needle = query.search?.trim().toLowerCase()

  const filtered = allRecords.filter((r) => {
    if (!colOrder.has(r.collection)) return false
    if (query.trashedOnly) {
      if (!r.deletedAt) return false
    } else if (!query.includeDeleted && r.deletedAt) return false
    if (query.publishedOnly && !r.published) return false
    if (query.locale && r.locale !== query.locale) return false
    if (needle) {
      const hay = `${r.title}\n${r.id}\n${JSON.stringify(r.doc)}`.toLowerCase()
      if (!hay.includes(needle)) return false
    }
    if (
      query.textQuery &&
      !query.textQuery.terms.every((term) =>
        query.textQuery?.fields.some((field) => {
          const value = recordValue(r, field)
          return (
            typeof value === 'string' &&
            value.toLowerCase().includes(term.toLowerCase())
          )
        }),
      )
    )
      return false
    return matchesWhere(r, query.where)
  })

  const relevance = query.relevance
  const score = (record: IndexedDocumentRecord) =>
    relevance?.fields.reduce((sum, field) => {
      const value = recordValue(record, field)
      return (
        sum +
        (typeof value === 'string'
          ? relevance.terms.filter((term) =>
              value.toLowerCase().includes(term.toLowerCase()),
            ).length
          : 0)
      )
    }, 0) ?? 0
  const sorted = [...filtered].sort((a, b) => {
    if (!query.sort && relevance) {
      const difference = score(b) - score(a)
      if (difference) return difference
    }
    if (query.sort) {
      const dir = query.sort.dir === 'desc' ? -1 : 1
      const va = extractSortValue(a, query.sort.field)
      const vb = extractSortValue(b, query.sort.field)
      const aMissing = va === null || va === undefined || va === ''
      const bMissing = vb === null || vb === undefined || vb === ''
      if (aMissing && !bMissing) return 1
      if (!aMissing && bMissing) return -1
      if (!aMissing && !bMissing && va !== vb) {
        return (va < vb ? -1 : 1) * dir
      }
    } else {
      const ca = colOrder.get(a.collection) ?? 0
      const cb = colOrder.get(b.collection) ?? 0
      if (ca !== cb) return ca - cb
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })

  const total = sorted.length
  const offset = Math.max(0, query.offset ?? 0)
  const items =
    typeof query.limit === 'number' && query.limit >= 0
      ? sorted.slice(offset, offset + query.limit)
      : sorted.slice(offset)

  return { items, total }
}
