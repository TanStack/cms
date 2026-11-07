/** Server-only adapter. Search packages never import the CMS. */
import {
  createSearchEngine,
  facetDefinition,
  rangeEpsilon,
  SearchValidationError,
  validateFilter,
} from '@tanstack/search-core'
import {
  groupDocumentsAs,
  publicContext,
  searchAs,
} from '@tanstack/cms-core/server'
import type { AccessContext } from '@tanstack/cms-core/server'
import type { Collection, Doc, Field } from '@tanstack/cms-core'
import type { WhereClause } from '@tanstack/cms-core/storage'
import type {
  FieldRegistry,
  Filter,
  Queryable,
  QueryPlan,
  SearchEngine,
  SearchField,
  SearchRequest,
  ValueCount,
} from '@tanstack/search-core'

export interface CmsSearchHit {
  id: string
  doc: Doc
}

/**
 * Field types that index as a search `string` on their own (scalar text-like
 * values). The rest are decided case by case in `searchFieldType`.
 */
const STRING_FIELD_TYPES: ReadonlySet<string> = new Set([
  'text',
  'textarea',
  'markdown',
  'select',
  'slug',
  'email',
  'url',
  'color',
  'date',
  'datetime',
])

/**
 * The field-type → search-field-type rule table (D9): a 1:1 replacement for the
 * former nested ternaries, evaluated top to bottom. Returns the search `type`,
 * or `undefined` when the field is neither searchable nor facetable as indexed.
 *   - `number` / `boolean` map to themselves.
 *   - scalar text-like types (`STRING_FIELD_TYPES`) map to `string`.
 *   - a single `relation` is a `string` (its id).
 *   - a many `relation` or a `multiselect` is a `string` only as a
 *     non-searchable facet (it indexes as a faceted value list).
 */
function searchFieldType(
  field: Field,
  path: string,
  searchable: ReadonlySet<string>,
): SearchField['type'] | undefined {
  if (field.type === 'number') return 'number'
  if (field.type === 'boolean') return 'boolean'
  if (STRING_FIELD_TYPES.has(field.type)) return 'string'
  if (field.type === 'relation' && !field.many) return 'string'
  if (
    field.type === 'relation' &&
    field.many &&
    field.facet &&
    !searchable.has(path)
  )
    return 'string'
  if (field.type === 'multiselect' && field.facet && !searchable.has(path))
    return 'string'
  return undefined
}

export function cmsSearchFields(collection: Collection): FieldRegistry {
  const fields: Record<string, SearchField> = {}
  const searchable = new Set(
    collection.search?.fields ?? [collection.titleField],
  )
  function visit(items: ReadonlyArray<Field>, prefix = '') {
    for (const field of items) {
      const path = prefix + field.name
      if (field.type === 'group' && field.fields) {
        visit(field.fields, path + '.')
        continue
      }
      const type = searchFieldType(field, path, searchable)
      if (!type) {
        if (field.facet || searchable.has(path))
          throw new SearchValidationError(`Unsupported search field: ${path}`)
        continue
      }
      fields[path] = {
        type,
        ...(field.facet ? { facet: field.facet } : {}),
        ...(field.type === 'multiselect' ||
        (field.type === 'relation' && field.many)
          ? { scalar: false }
          : {}),
        searchable: searchable.has(path),
      }
    }
  }
  visit(collection.fields)
  for (const name of searchable)
    if (!Object.hasOwn(fields, name) || fields[name].type !== 'string')
      throw new SearchValidationError(`Invalid searchable field: ${name}`)
  return fields
}
/** Validate before producing storage predicates, even when used outside the engine. */
export function compileCmsFilter(
  filter: Filter,
  registry: FieldRegistry,
): WhereClause {
  return compileValidatedFilter(validateFilter(filter, registry), registry)
}
function compileValidatedFilter(
  filter: Filter,
  registry: FieldRegistry,
): WhereClause {
  if ('and' in filter)
    return {
      and: filter.and.map((child) => compileValidatedFilter(child, registry)),
    }
  if ('or' in filter)
    return {
      or: filter.or.map((child) => compileValidatedFilter(child, registry)),
    }
  if ('not' in filter)
    return { not: compileValidatedFilter(filter.not, registry) }
  const field = filter.field
  if ('eq' in filter)
    return filter.eq === null
      ? { field, op: 'exists', value: false }
      : {
          field,
          value: filter.eq,
          scalar: registry[field]?.scalar !== false,
        }
  if ('in' in filter)
    return {
      or: filter.in.map((value) =>
        compileValidatedFilter({ field, eq: value }, registry),
      ),
    }
  if ('text' in filter)
    return { field, op: 'contains', value: filter.text, scalar: true }
  if ('range' in filter) {
    const and: Array<WhereClause> = []
    if (filter.range.min !== undefined)
      and.push({
        field,
        op: 'gte',
        value: Math.max(
          -Number.MAX_VALUE,
          filter.range.min - rangeEpsilon(filter.range.min),
        ),
        scalar: true,
      })
    if (filter.range.max !== undefined)
      and.push({
        field,
        op: 'lte',
        value: Math.min(
          Number.MAX_VALUE,
          filter.range.max + rangeEpsilon(filter.range.max),
        ),
        scalar: true,
      })
    return { and }
  }
  const definition = facetDefinition(registry[field])
  const separator =
    definition?.type === 'hierarchy' ? (definition.separator ?? '/') : '/'
  return {
    or: [
      { field, value: filter.prefix, scalar: true },
      {
        field,
        op: 'startsWith',
        value: filter.prefix + separator,
        scalar: true,
      },
    ],
  }
}
export interface CmsSearchOptions {
  collection: Collection
  /**
   * Who searches, and in which mode: `publicContext()` for a public site
   * search (the default), `accessContext({ session, mode: 'edit' })` for an
   * editor searching drafts. Results are what this context may read.
   */
  access?: AccessContext
  locale?: string
}

export function createCmsSearch(options: CmsSearchOptions) {
  const fields = cmsSearchFields(options.collection)
  const access = options.access ?? publicContext()
  const base = {
    collection: options.collection.name,
    locale: options.locale,
  }
  const where = (plan: QueryPlan): Array<WhereClause> =>
    plan.filter ? [compileCmsFilter(plan.filter, fields)] : []
  const textQuery = (plan: QueryPlan) =>
    plan.terms.length
      ? { fields: plan.textFields, terms: plan.terms }
      : undefined
  const queryable: Queryable<CmsSearchHit> = {
    async search(plan, signal) {
      signal?.throwIfAborted()
      const result = await searchAs(access, {
        ...base,
        where: where(plan),
        textQuery: textQuery(plan),
        limit: plan.limit,
        offset: plan.offset,
        ...(plan.sort === 'relevance'
          ? { relevance: textQuery(plan) }
          : { sort: plan.sort }),
      })
      signal?.throwIfAborted()
      return {
        hits: result.items.map(({ id, doc }) => ({ id, doc })),
        total: result.total,
      }
    },
    async groupBy(field, plan, signal) {
      signal?.throwIfAborted()
      const groups = await groupDocumentsAs(access, field, {
        ...base,
        where: where(plan),
        textQuery: textQuery(plan),
      })
      signal?.throwIfAborted()
      return groups as Array<ValueCount>
    },
  }
  return createSearchEngine({ fields, queryable })
}

/**
 * Returns a WinterTC-style `(request: Request) => Promise<Response>` that
 * exposes a search engine over HTTP.
 *
 * - POST: body is a JSON `SearchRequest`; responds with `SearchResult<Doc>`.
 * - GET:  `?input=<url-encoded JSON SearchRequest>`; same response shape.
 *
 * The request's `AbortSignal` is threaded to the engine so the caller can
 * cancel in-flight queries (e.g. on client disconnect).
 *
 * Place this in search-cms (server-only adapter) rather than search-core
 * because (a) search-cms is already the server-side boundary, (b) search-core
 * is kept isomorphic so it can run in browsers and tests, and (c) the handler
 * is always server-only — no browser will instantiate it.
 */
export function createSearchHandler<Doc>(
  engine: SearchEngine<Doc>,
): (request: Request) => Promise<Response> {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  return async (request: Request): Promise<Response> => {
    const signal = request.signal
    let searchRequest: SearchRequest
    try {
      if (request.method === 'POST') {
        let body: unknown
        try {
          body = await request.json()
        } catch {
          return json({ error: 'Request body must be JSON' }, 400)
        }
        if (!body || typeof body !== 'object' || Array.isArray(body))
          return json({ error: 'Request body must be a JSON object' }, 400)
        searchRequest = body as SearchRequest
      } else if (request.method === 'GET') {
        const url = new URL(request.url)
        const raw = url.searchParams.get('input')
        if (!raw) return json({ error: 'Missing ?input= parameter' }, 400)
        let parsed: unknown
        try {
          parsed = JSON.parse(raw)
        } catch {
          return json({ error: '?input must be JSON' }, 400)
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          return json({ error: '?input must be a JSON object' }, 400)
        searchRequest = parsed as SearchRequest
      } else {
        return json({ error: 'Method not allowed' }, 405)
      }
      const result = await engine.search(searchRequest, signal)
      return json(result)
    } catch (error) {
      if (error instanceof SearchValidationError)
        return json({ error: error.message }, 400)
      if (
        error instanceof Error &&
        (error.name === 'AbortError' || signal?.aborted)
      )
        return json({ error: 'Request aborted' }, 499)
      return json({ error: 'Internal search error' }, 500)
    }
  }
}
