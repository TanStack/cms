import { assertWhereClause, fieldPath } from '@tanstack/cms-core/storage'
import type {
  Page,
  StorageQuery,
  WhereClause,
  WhereScalar,
} from '@tanstack/cms-core/storage'

const columns: Record<string, { sql: string; type: string }> = {
  id: { sql: 'd.id', type: 'string' },
  title: { sql: 'd.title', type: 'string' },
  slug: { sql: 'd.slug', type: 'string' },
  locale: { sql: 'd.locale', type: 'string' },
  published: { sql: 'd.published', type: 'boolean' },
  updatedAt: { sql: 'd.updated_at', type: 'string' },
  publishAt: { sql: 'd.publish_at', type: 'string' },
  unpublishAt: { sql: 'd.unpublish_at', type: 'string' },
  deletedAt: { sql: 'd.deleted_at', type: 'string' },
}

export class Parameters {
  readonly values: Array<unknown> = []
  add(value: unknown): string {
    this.values.push(value)
    return `$${this.values.length}`
  }
}

export function identifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`
}

export function literal(value: string): string {
  // Explicit escape strings are safe regardless of a host pool's
  // standard_conforming_strings setting (DDL cannot bind constants).
  return `E'${value.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`
}

export function jsonField(field: string): string {
  return `d.doc #> ARRAY[${fieldPath(field).map(literal).join(',')}]::text[]`
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

export function compileClause(clause: WhereClause, params: Parameters): string {
  assertWhereClause(clause)
  if ('and' in clause || 'or' in clause) {
    const clauses = 'and' in clause ? clause.and : clause.or
    if (!clauses.length) return 'and' in clause ? 'TRUE' : 'FALSE'
    return `(${clauses.map((c) => compileClause(c, params)).join('and' in clause ? ' AND ' : ' OR ')})`
  }
  if ('not' in clause) return `NOT (${compileClause(clause.not, params)})`
  const { field, value } = clause
  const col = columns[field]
  const expr = col?.sql ?? jsonField(field)
  const op = clause.op ?? 'eq'
  const normalize = (v: WhereScalar) =>
    field === 'slug' && typeof v === 'string' ? v.replace(/^\/+/, '') : v
  const eq = (v: WhereScalar): string => {
    const expected = normalize(v)
    if (col)
      return typeof expected === col.type
        ? `COALESCE(${expr} = ${params.add(expected)}, FALSE)`
        : 'FALSE'
    const parameter = params.add(JSON.stringify(expected))
    const scalar = `${expr} = ${parameter}::jsonb`
    return `COALESCE((${scalar}${clause.scalar ? '' : ` OR (jsonb_typeof(${expr}) = 'array' AND ${expr} @> jsonb_build_array(${parameter}::jsonb))`}), FALSE)`
  }
  if (op === 'eq' || op === 'ne') {
    const sql = eq(value as WhereScalar)
    return op === 'eq' ? sql : `NOT (${sql})`
  }
  if (op === 'in' || op === 'nin') {
    const list = value as ReadonlyArray<WhereScalar>
    const sql = list.length ? `(${list.map(eq).join(' OR ')})` : 'FALSE'
    return op === 'in' ? sql : `NOT (${sql})`
  }
  if (op === 'exists') {
    const present = col
      ? `${expr} IS NOT NULL`
      : `(${expr} IS NOT NULL AND ${expr} <> 'null'::jsonb)`
    return value ? present : `NOT (${present})`
  }
  if (op === 'contains' || op === 'startsWith') {
    if (col && col.type !== 'string') return 'FALSE'
    const text = col ? `${expr}::text` : `(${expr} #>> '{}')`
    const guard = col ? '' : `jsonb_typeof(${expr}) = 'string' AND `
    const pattern =
      op === 'contains'
        ? `%${escapeLike(String(value))}%`
        : `${escapeLike(String(value))}%`
    return `COALESCE((${guard}${text} ${op === 'contains' ? 'ILIKE' : 'LIKE'} ${params.add(pattern)} ESCAPE ${literal('\\')}), FALSE)`
  }
  const expected = value as WhereScalar
  if (col && typeof expected !== col.type) return 'FALSE'
  const symbol = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[op]
  if (col) return `COALESCE(${expr} ${symbol} ${params.add(expected)}, FALSE)`
  const type = typeof expected
  const cast =
    type === 'number' ? 'numeric' : type === 'boolean' ? 'boolean' : 'text'
  // CASE, rather than AND, prevents the planner evaluating a cast on the wrong JSON type.
  return `COALESCE((CASE WHEN jsonb_typeof(${expr}) = ${literal(type)} THEN (${expr} #>> '{}')::${cast} ${symbol} ${params.add(expected)} ELSE FALSE END), FALSE)`
}

export function filterQuery(query: StorageQuery, params: Parameters): string {
  const clauses = [
    `d.collection = ANY(${params.add(query.collections)}::text[])`,
  ]
  // Soft-deleted (trashed) rows are hidden by default.
  if (query.trashedOnly) clauses.push('d.deleted_at IS NOT NULL')
  else if (!query.includeDeleted) clauses.push('d.deleted_at IS NULL')
  if (query.publishedOnly) clauses.push('d.published = TRUE')
  if (query.locale) clauses.push(`d.locale = ${params.add(query.locale)}`)
  if (query.search?.trim()) {
    const pattern = params.add(`%${escapeLike(query.search.trim())}%`)
    // Two separate fields match SQLite's FTS columns, without matching across their boundary.
    clauses.push(
      `(d.title ILIKE ${pattern} ESCAPE ${literal('\\')} OR d.doc_text ILIKE ${pattern} ESCAPE ${literal('\\')})`,
    )
  }
  for (const term of query.textQuery?.terms ?? []) {
    if (/^[a-z0-9]{3,}$/i.test(term)) {
      const pattern = params.add(`%${term}%`)
      clauses.push(`(d.title ILIKE ${pattern} OR d.doc_text ILIKE ${pattern})`)
    }
    clauses.push(
      compileClause(
        {
          or: (query.textQuery?.fields ?? []).map((field) => ({
            field,
            op: 'contains',
            value: term,
            scalar: true,
          })),
        },
        params,
      ),
    )
  }
  for (const clause of query.where ?? [])
    clauses.push(compileClause(clause, params))
  return clauses.join(' AND ')
}

export function orderQuery(query: StorageQuery, params: Parameters): string {
  const collectionOrder =
    query.collections.length > 1
      ? `array_position(${params.add(query.collections)}::text[], d.collection), `
      : ''
  if (
    !query.sort &&
    query.relevance?.terms.length &&
    query.relevance.fields.length
  ) {
    const relevance = query.relevance
    const scores = relevance.fields.flatMap((field) =>
      relevance.terms.map(
        (term) =>
          `CASE WHEN ${compileClause({ field, op: 'contains', value: term, scalar: true }, params)} THEN 1 ELSE 0 END`,
      ),
    )
    return `(${scores.join(' + ')}) DESC, ${collectionOrder}d.sequence`
  }
  if (!query.sort) return `${collectionOrder}d.sequence`
  const dir = query.sort.dir === 'desc' ? 'DESC' : 'ASC'
  const field =
    query.sort.field === '_updatedAt' ? 'updatedAt' : query.sort.field
  const col = columns[field]
  const expr = col?.sql ?? `NULLIF(${jsonField(field)}, 'null'::jsonb)`
  return `${expr} ${dir} NULLS LAST, ${collectionOrder}d.sequence ${col && ['id', 'updatedAt'].includes(field) ? dir : 'ASC'}`
}

export function pageQuery(page: Page | undefined, params: Parameters): string {
  const limit =
    typeof page?.limit === 'number' && page.limit >= 0
      ? ` LIMIT ${params.add(page.limit)}`
      : ''
  const offset = page?.offset
    ? ` OFFSET ${params.add(Math.max(0, page.offset))}`
    : ''
  return limit + offset
}
