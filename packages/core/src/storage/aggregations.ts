import { fieldPath, recordValue } from './where'
import type {
  IndexedDocumentRecord,
  StorageGroup,
  StorageOps,
  StorageFilter,
} from './types'

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)]),
    )
  }
  return value
}

/** Fallback for read-only/file adapters and custom adapters without SQL aggregations. */
export function groupRecords(
  records: ReadonlyArray<IndexedDocumentRecord>,
  field: string,
): Array<StorageGroup> {
  fieldPath(field)
  const groups = new Map<string, StorageGroup>()
  for (const record of records) {
    const value = recordValue(record, field) ?? null
    const key = JSON.stringify(canonical(value))
    const group = groups.get(key)
    if (group) group.count++
    else groups.set(key, { value, count: 1 })
  }
  return [...groups.values()]
}

export async function countFor(
  adapter: StorageOps,
  collection: string,
  filter: StorageFilter = {},
): Promise<number> {
  return adapter.count
    ? adapter.count(collection, filter)
    : (
        await adapter.queryDocuments({
          ...filter,
          collections: [collection],
          limit: 0,
        })
      ).total
}

export async function groupByFor(
  adapter: StorageOps,
  collection: string,
  field: string,
  filter: StorageFilter = {},
): Promise<Array<StorageGroup>> {
  return adapter.groupBy
    ? adapter.groupBy(collection, field, filter)
    : groupRecords(
        (await adapter.queryDocuments({ ...filter, collections: [collection] }))
          .items,
        field,
      )
}
