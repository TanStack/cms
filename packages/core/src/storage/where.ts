/**
 * The filter language of `StorageQuery.where`, shared by every adapter.
 *
 * A `where` list is AND-ed. Each clause is a predicate on one field path or a
 * boolean group. Adapters translate clauses natively (SQL) or evaluate them
 * with `matchesWhere` (in-memory); either way they must reject what they
 * can't run instead of ignoring it, and pass the conformance suite.
 *
 * Client-safe.
 */
import type { IndexedDocumentRecord } from './types'

export type WhereScalar = string | number | boolean

export type WhereOperator =
  /** Equal. On an array-valued field: the array contains the value. */
  | 'eq'
  /** Not `eq`. Missing values match. */
  | 'ne'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  /** `eq` any of `value` (an array). */
  | 'in'
  /** `ne` all of `value` (an array). Missing values match. */
  | 'nin'
  /** Case-insensitive substring of a string value. */
  | 'contains'
  /** Case-sensitive prefix of a string value. */
  | 'startsWith'
  /** `value: true` matches present (non-null) values, `false` missing ones. */
  | 'exists'

export const WHERE_OPERATORS: ReadonlyArray<WhereOperator> = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'nin',
  'contains',
  'startsWith',
  'exists',
]

export interface WherePredicate {
  /**
   * A document field, or a dotted path into `group` fields (`seo.title`).
   * `id`, `published`, `locale`, `slug`, `title`, `updatedAt`, `publishAt`,
   * `unpublishAt`, and `deletedAt` address the record's indexed columns.
   */
  field: string
  /** Default `eq`. */
  op?: WhereOperator
  value: WhereScalar | ReadonlyArray<WhereScalar>
  /**
   * The field never holds an array, so the adapter can use a plain
   * comparison (and any `index: true` index) instead of also searching array
   * members.
   */
  scalar?: boolean
}

export type WhereClause =
  | WherePredicate
  | { and: ReadonlyArray<WhereClause> }
  | { or: ReadonlyArray<WhereClause> }
  | { not: WhereClause }

/** One path segment: a plain identifier. */
export const SAFE_FIELD_SEGMENT = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Indexed record columns a single-segment path can address. */
export const RECORD_COLUMNS = new Set([
  'id',
  'published',
  'locale',
  'slug',
  'title',
  'updatedAt',
  'publishAt',
  'unpublishAt',
  'deletedAt',
])

/** Split and validate a field path; throws on anything but `a.b.c` identifiers. */
export function fieldPath(field: string): Array<string> {
  const parts = field.split('.')
  if (parts.length > 8 || !parts.every((p) => SAFE_FIELD_SEGMENT.test(p))) {
    throw new Error(`Invalid field path in storage query: ${field}`)
  }
  return parts
}

export function isWherePredicate(c: WhereClause): c is WherePredicate {
  return typeof (c as WherePredicate).field === 'string'
}

function isScalar(v: unknown): v is WhereScalar {
  return (
    typeof v === 'string' ||
    (typeof v === 'number' && Number.isFinite(v)) ||
    typeof v === 'boolean'
  )
}

/** Throw unless `clause` is well-formed (operators known, values typed). */
export function assertWhereClause(clause: WhereClause): void {
  if ('and' in clause || 'or' in clause) {
    const list = 'and' in clause ? clause.and : clause.or
    if (!Array.isArray(list)) throw new Error('`and`/`or` takes an array.')
    for (const c of list) assertWhereClause(c)
    return
  }
  if ('not' in clause) {
    assertWhereClause(clause.not)
    return
  }
  if (!isWherePredicate(clause)) throw new Error('Invalid where clause.')
  fieldPath(clause.field)
  const op = clause.op ?? 'eq'
  if (!WHERE_OPERATORS.includes(op)) {
    throw new Error(`Unknown where operator: ${String(op)}`)
  }
  const v = clause.value
  if (op === 'in' || op === 'nin') {
    if (!Array.isArray(v) || !v.every(isScalar)) {
      throw new Error(
        `\`${op}\` takes an array of strings, numbers, or booleans.`,
      )
    }
  } else if (op === 'exists') {
    if (typeof v !== 'boolean') throw new Error('`exists` takes a boolean.')
  } else if (op === 'contains' || op === 'startsWith') {
    if (typeof v !== 'string') throw new Error(`\`${op}\` takes a string.`)
  } else if (!isScalar(v)) {
    throw new Error(`\`${op}\` takes a string, number, or boolean.`)
  }
}

/** The value of `field` on a record, from its columns or its document. */
export function recordValue(r: IndexedDocumentRecord, field: string): unknown {
  const parts = fieldPath(field)
  if (parts.length === 1 && RECORD_COLUMNS.has(field)) {
    switch (field) {
      case 'id':
        return r.id
      case 'published':
        return r.published
      case 'locale':
        return r.locale
      case 'slug':
        return r.slug
      case 'title':
        return r.title
      case 'updatedAt':
        return r.updatedAt
      case 'publishAt':
        return r.publishAt
      case 'unpublishAt':
        return r.unpublishAt
      case 'deletedAt':
        return r.deletedAt
    }
  }
  let cur: unknown = r.doc
  for (const p of parts) {
    if (cur === null || typeof cur !== 'object' || Array.isArray(cur)) {
      return undefined
    }
    cur = (cur as Record<string, unknown>)[p]
  }
  return cur
}

function eq(actual: unknown, expected: WhereScalar, field: string): boolean {
  const want =
    field === 'slug' && typeof expected === 'string'
      ? expected.replace(/^\/+/, '')
      : expected
  if (Array.isArray(actual)) return actual.includes(want)
  return actual === want
}

function compare(actual: unknown, expected: WhereScalar): number | null {
  if (actual === null || actual === undefined) return null
  if (typeof actual === 'number' && typeof expected === 'number') {
    return actual - expected
  }
  if (typeof actual === 'string' && typeof expected === 'string') {
    return actual < expected ? -1 : actual > expected ? 1 : 0
  }
  if (typeof actual === 'boolean' && typeof expected === 'boolean') {
    return Number(actual) - Number(expected)
  }
  return null
}

/** Evaluate one clause against a record (the in-memory reference semantics). */
export function matchesClause(
  r: IndexedDocumentRecord,
  clause: WhereClause,
): boolean {
  if ('and' in clause) return clause.and.every((c) => matchesClause(r, c))
  if ('or' in clause) return clause.or.some((c) => matchesClause(r, c))
  if ('not' in clause) return !matchesClause(r, clause.not)
  const { field, value } = clause
  const actual = recordValue(r, field)
  switch (clause.op ?? 'eq') {
    case 'eq':
      return eq(actual, value as WhereScalar, field)
    case 'ne':
      return !eq(actual, value as WhereScalar, field)
    case 'in':
      return (value as ReadonlyArray<WhereScalar>).some((v) =>
        eq(actual, v, field),
      )
    case 'nin':
      return !(value as ReadonlyArray<WhereScalar>).some((v) =>
        eq(actual, v, field),
      )
    case 'gt': {
      const c = compare(actual, value as WhereScalar)
      return c !== null && c > 0
    }
    case 'gte': {
      const c = compare(actual, value as WhereScalar)
      return c !== null && c >= 0
    }
    case 'lt': {
      const c = compare(actual, value as WhereScalar)
      return c !== null && c < 0
    }
    case 'lte': {
      const c = compare(actual, value as WhereScalar)
      return c !== null && c <= 0
    }
    case 'contains':
      return (
        typeof actual === 'string' &&
        actual.toLowerCase().includes(String(value).toLowerCase())
      )
    case 'startsWith':
      return typeof actual === 'string' && actual.startsWith(String(value))
    case 'exists':
      return (actual !== null && actual !== undefined) === value
  }
}

/** True when the record satisfies every clause of `where`. */
export function matchesWhere(
  r: IndexedDocumentRecord,
  where: ReadonlyArray<WhereClause> | undefined,
): boolean {
  return (where ?? []).every((c) => matchesClause(r, c))
}
