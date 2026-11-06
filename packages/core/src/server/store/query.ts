/**
 * The query API: `searchAs` with where clauses, full-text search, sort, and
 * cursor paging, plus grouping and reindexing.
 *
 * Server-only.
 */
import { groupRecords, groupByFor } from '../../storage/aggregations'
import { CmsError } from '../../errors'
import { isCollectionReadOnly } from '../../schema'
import {
  assertWhereClause,
  fieldPath,
  WHERE_OPERATORS,
} from '../../storage/where'
import { assertQueryableFields } from '../access'
import {
  bypassesRules,
  canReadCollection,
  isLiveRead,
  publicContext,
  queryReadableDocuments,
  redactFor,
  storageVisibility,
} from '../access-context'
import { denormalize } from '../indexing'
import { getStorage } from '../storage'
import { applyPostRead, collections, isScalarField } from './internal'
import { resolveRelationsAs, wantsRelations } from './read'
import type { PopulateSelection } from '../../ops'
import type { AccessContext } from '../access-context'
import type { Doc } from '../../schema'
import type {
  StorageGroup,
  WhereClause,
  WhereOperator,
  WherePredicate,
  WhereScalar,
} from '../../storage/types'

export interface QueryDocumentsOptions {
  collection?: string
  /** Restrict a cross-collection query to these collections. */
  collections?: Array<string>
  query?: string
  textQuery?: { fields: ReadonlyArray<string>; terms: ReadonlyArray<string> }
  locale?: string
  /**
   * Related documents under each item's `relations`: every relation path
   * (`true`), or these paths and the ones under them. Default `false`.
   */
  populate?: PopulateSelection
  /**
   * Filters. An object maps field paths to a value (`eq`), an array (`in`),
   * `null` (missing), or an operator object (`{ gte: 3, lt: 10 }`); `and`,
   * `or`, and `not` keys group conditions. A `WhereClause` array is passed to
   * storage as is. Anything else is rejected with `BAD_REQUEST`.
   */
  where?: WhereInput
  sort?: { field: string; dir?: 'asc' | 'desc' }
  relevance?: { fields: ReadonlyArray<string>; terms: ReadonlyArray<string> }
  limit?: number
  offset?: number
  /** Continue from a previous result's `nextCursor` (replaces `offset`). */
  cursor?: string
}

/** The `where` forms `searchAs` and `listAs` accept. */
export type WhereInput = Record<string, unknown> | ReadonlyArray<WhereClause>

export interface QueryDocumentsResult {
  items: Array<{
    id: string
    collection: string
    title: string
    doc: Doc
    published: boolean
    relations?: Record<string, Doc | Array<Doc> | null>
  }>
  total: number
  /** Pass as `cursor` to read the next page; absent on the last page. */
  nextCursor?: string
}

function isScalar(value: unknown): value is WhereScalar {
  const t = typeof value
  return t === 'string' || t === 'number' || t === 'boolean'
}

function badWhere(message: string): never {
  throw new CmsError(`Invalid where: ${message}`, 'BAD_REQUEST')
}

/**
 * Translate the object form of `where` into storage `WhereClause`s,
 * marking top-level scalar fields so adapters can use plain comparisons.
 */
export function normalizeWhere(
  collectionNames: ReadonlyArray<string>,
  where: WhereInput | undefined,
): Array<WhereClause> {
  if (!where) return []
  const out: Array<WhereClause> = Array.isArray(where)
    ? [...(where as ReadonlyArray<WhereClause>)]
    : objectWhere(collectionNames, where as Record<string, unknown>)
  for (const clause of out) {
    try {
      assertWhereClause(clause)
    } catch (e) {
      badWhere(e instanceof Error ? e.message : String(e))
    }
  }
  return out
}

function objectWhere(
  names: ReadonlyArray<string>,
  where: Record<string, unknown>,
): Array<WhereClause> {
  const out: Array<WhereClause> = []
  const nested = (v: unknown): WhereClause => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
      badWhere('`and`, `or`, and `not` take where objects.')
    }
    return { and: objectWhere(names, v as Record<string, unknown>) }
  }
  for (const [key, value] of Object.entries(where)) {
    if (key === 'and' || key === 'or') {
      if (!Array.isArray(value)) badWhere(`\`${key}\` takes an array.`)
      const list = value.map(nested)
      out.push(key === 'and' ? { and: list } : { or: list })
      continue
    }
    if (key === 'not') {
      out.push({ not: nested(value) })
      continue
    }
    try {
      fieldPath(key)
    } catch {
      badWhere(`"${key}" is not a field path.`)
    }
    const scalar =
      !key.includes('.') &&
      names.every((c) =>
        isScalarField(collections()[c]?.fields.find((f) => f.name === key)),
      )
    const pred = (op: WhereOperator, v: unknown): WherePredicate => ({
      field: key,
      op,
      value: v as WherePredicate['value'],
      ...(scalar ? { scalar } : {}),
    })
    if (value === null) out.push(pred('exists', false))
    else if (isScalar(value)) out.push(pred('eq', value))
    else if (Array.isArray(value)) out.push(pred('in', value))
    else if (typeof value === 'object') {
      const ops = Object.entries(value as Record<string, unknown>)
      if (ops.length === 0) badWhere(`"${key}" has an empty condition.`)
      for (const [op, v] of ops) {
        if (!WHERE_OPERATORS.includes(op as WhereOperator)) {
          badWhere(`unknown operator "${op}" on "${key}".`)
        }
        out.push(pred(op as WhereOperator, v))
      }
    } else badWhere(`unsupported value for "${key}".`)
  }
  return out
}

/** A short, stable fingerprint of a query, so a cursor can't be replayed on another. */
function queryFingerprint(value: unknown): string {
  const s = JSON.stringify(value)
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

// NOTE: the cursor encodes a numeric offset, not a keyset. Paging is therefore
// not stable across concurrent inserts/deletes or re-sorts (rows at the moving
// boundary can be skipped or duplicated). The fingerprint only prevents a
// cursor from being replayed against a different query.
function encodeCursor(offset: number, fingerprint: string): string {
  return btoa(JSON.stringify({ o: offset, f: fingerprint }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function decodeCursor(cursor: string, fingerprint: string): number {
  try {
    const raw = cursor.replace(/-/g, '+').replace(/_/g, '/')
    const { o, f } = JSON.parse(atob(raw)) as { o: unknown; f: unknown }
    if (f === fingerprint && typeof o === 'number' && o >= 0) return o
  } catch {
    // fall through
  }
  throw new CmsError(
    'Invalid cursor (it must come from the same query).',
    'BAD_REQUEST',
  )
}

/**
 * `searchAs` as `publicContext()`: published documents, redacted as for an
 * anonymous visitor.
 *
 * @deprecated Removed in the next alpha. Use `listAs(ctx, options)` (or
 * `searchAs(ctx, options)` for full-text `query`, `textQuery`, `relevance`
 * or several `collections`); `pnpm codemod read-verbs` rewrites calls.
 */
export function queryDocuments(
  options?: QueryDocumentsOptions,
): Promise<QueryDocumentsResult> {
  return searchAs(publicContext(), options)
}

/**
 * `searchAs` under its older name.
 *
 * @deprecated Removed in the next alpha. Use `listAs(ctx, options)` (or
 * `searchAs(ctx, options)` for full-text `query`, `textQuery`, `relevance`
 * or several `collections`); `pnpm codemod read-verbs` rewrites calls.
 */
export function queryDocumentsAs(
  ctx: AccessContext,
  options?: QueryDocumentsOptions,
): Promise<QueryDocumentsResult> {
  return searchAs(ctx, options)
}

/**
 * Search, filter, sort, and paginate the documents `ctx` may read across
 * one, several (`collections`) or all collections: the server form of the
 * `search_documents` tool. `query` is a full-text search, and `textQuery` /
 * `relevance` match and rank by terms in named fields. Results are redacted
 * for `ctx`, and filtering or sorting on a field it may not read is
 * `FORBIDDEN`. Without `limit` it returns every match. For a plain read of
 * one collection, use `listAs`.
 */
export async function searchAs(
  ctx: AccessContext,
  options?: QueryDocumentsOptions,
): Promise<QueryDocumentsResult> {
  const storage = await getStorage()
  const names = (
    options?.collection
      ? [options.collection]
      : (options?.collections ?? Object.keys(collections()))
  ).filter((c) => collections()[c])
  if (names.length === 0) return { items: [], total: 0 }
  const where = normalizeWhere(names, options?.where)
  const sortField = options?.sort?.field
  if (sortField) {
    try {
      fieldPath(sortField)
    } catch {
      throw new CmsError(`Invalid sort field: ${sortField}`, 'BAD_REQUEST')
    }
  }
  if (ctx.session) {
    assertQueryableFields(names, where, sortField, ctx.session)
  }
  for (const text of [options?.relevance, options?.textQuery]) {
    if (!text) continue
    for (const field of text.fields) {
      fieldPath(field)
      if (ctx.session)
        assertQueryableFields(names, undefined, field, ctx.session)
    }
    if (
      text.fields.length > 32 ||
      text.terms.length > 32 ||
      text.terms.some((term) => typeof term !== 'string' || term.length > 2000)
    )
      throw new CmsError('Invalid relevance query.', 'BAD_REQUEST')
  }
  const fingerprint = queryFingerprint([
    names,
    where,
    options?.sort ?? null,
    options?.relevance ?? null,
    options?.textQuery ?? null,
    options?.query ?? null,
    options?.locale ?? null,
    isLiveRead(ctx) ? true : null,
  ])
  const offset = options?.cursor
    ? decodeCursor(options.cursor, fingerprint)
    : Math.max(0, options?.offset ?? 0)
  const limit = options?.limit
  const result = await queryReadableDocuments(
    storage,
    {
      collections: names,
      locale: options?.locale,
      search: options?.query,
      textQuery: options?.textQuery,
      where,
      sort: options?.sort,
      relevance: options?.relevance,
      limit,
      offset,
    },
    ctx,
  )

  const page: QueryDocumentsResult['items'] = []
  for (const row of result.items) {
    const doc = await applyPostRead(row.collection, row.id, row.doc, ctx)
    const visible = redactFor(ctx, row.collection, doc)
    const title = visible[collections()[row.collection]?.titleField ?? 'title']
    page.push({
      id: row.id,
      collection: row.collection,
      title: bypassesRules(ctx)
        ? row.title
        : typeof title === 'string' && title
          ? title
          : row.id,
      doc: visible,
      published: row.published,
    })
  }
  const populate = options?.populate
  if (wantsRelations(populate)) {
    const relations = await resolveRelationsAs(ctx, page, populate)
    page.forEach((item, i) => {
      item.relations = relations[i]
    })
  }
  const total = result.total
  const next = offset + page.length
  const nextCursor =
    typeof limit === 'number' && page.length > 0 && next < total
      ? encodeCursor(next, fingerprint)
      : undefined
  return { items: page, total, ...(nextCursor ? { nextCursor } : {}) }
}

/** Recompute every document's denormalized index columns (after config changes). */
export async function reindexDocuments(): Promise<number> {
  const storage = await getStorage()
  let count = 0
  for (const name of Object.keys(collections())) {
    if (isCollectionReadOnly(name)) continue
    const { items } = await storage.queryDocuments({ collections: [name] })
    await storage.transaction(async (tx) => {
      for (const row of items) {
        await tx.putDocument(
          {
            collection: name,
            id: row.id,
            doc: row.doc,
            updatedAt: row.updatedAt,
          },
          denormalize(name, row.id, row.doc),
        )
        count++
      }
    })
  }
  return count
}

/**
 * Aggregate persisted values of the documents `ctx` may read, with the same
 * constraints as `searchAs`.
 */
export async function groupDocumentsAs(
  ctx: AccessContext,
  field: string,
  options: QueryDocumentsOptions,
): Promise<Array<StorageGroup>> {
  const names = (
    options.collection
      ? [options.collection]
      : (options.collections ?? Object.keys(collections()))
  ).filter((name) => collections()[name])
  fieldPath(field)
  const where = normalizeWhere(names, options.where)
  if (ctx.session) {
    assertQueryableFields(names, where, field, ctx.session)
    for (const textField of options.textQuery?.fields ?? [])
      assertQueryableFields(names, undefined, textField, ctx.session)
  }
  const storage = await getStorage()
  const publicPublished = ctx.publicRead && isLiveRead(ctx)
  const groups = await Promise.all(
    names.map(async (name) => {
      const collection = collections()[name]
      const filter = {
        where,
        search: options.query,
        textQuery: options.textQuery,
        locale: options.locale,
      }
      if (!canReadCollection(ctx, name)) return []
      const restricted =
        Boolean(ctx.scope) ||
        (!bypassesRules(ctx) &&
          ((!publicPublished &&
            (typeof collection.access?.read === 'function' ||
              ctx.publicRead)) ||
            Boolean(options.query)))
      if (restricted) {
        const result = await queryReadableDocuments(
          storage,
          { ...filter, collections: [name] },
          ctx,
        )
        return groupRecords(result.items, field)
      }
      return groupByFor(storage, name, field, {
        ...filter,
        ...storageVisibility(ctx),
      })
    }),
  )
  const merged = new Map<string, StorageGroup>()
  const addGroup = (value: unknown, count: number) => {
    const key = JSON.stringify(value)
    const current = merged.get(key)
    if (current) current.count += count
    else merged.set(key, { value: value as StorageGroup['value'], count })
  }
  for (const group of groups.flat()) {
    if (Array.isArray(group.value)) {
      for (const item of group.value) addGroup(item, group.count)
    } else {
      addGroup(group.value, group.count)
    }
  }
  return [...merged.values()]
}
