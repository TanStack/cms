import {
  excludeFacet,
  facetDefinition,
  fieldValue,
  matchesFilter,
  searchField,
  SearchValidationError,
  validateFilter,
} from './filter'
import { shapeFacet } from './facets'
import type {
  FieldRegistry,
  Queryable,
  QueryPlan,
  SearchRequest,
  SearchResult,
  ValueCount,
} from './types'

export type * from './types'
export {
  excludeFacet,
  facetDefinition,
  fieldValue,
  matchesFilter,
  rangeEpsilon,
  searchField,
  SearchValidationError,
  validateFilter,
} from './filter'
export { shapeFacet } from './facets'

export function textTerms(text: string): Array<string> {
  return [...new Set(text.toLowerCase().trim().split(/\s+/u).filter(Boolean))]
}
export function planSearch(
  request: SearchRequest,
  registry: FieldRegistry,
): QueryPlan {
  if (!request || typeof request !== 'object' || Array.isArray(request))
    throw new SearchValidationError('Search request must be an object')
  const limit = request.limit ?? 20,
    offset = request.offset ?? 0
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 1000 ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw new SearchValidationError('Invalid search pagination')
  if (
    request.text !== undefined &&
    (typeof request.text !== 'string' || request.text.length > 2000)
  )
    throw new SearchValidationError('Invalid search text')
  const terms = textTerms(request.text ?? '')
  if (terms.length > 32)
    throw new SearchValidationError('Too many search terms')
  const textFields = Object.keys(registry).filter(
    (name) => registry[name].searchable && registry[name].type === 'string',
  )
  if (terms.length && !textFields.length)
    throw new SearchValidationError('No searchable text fields declared')
  const sort = request.sort ?? 'relevance'
  if (sort !== 'relevance') {
    if (
      !sort ||
      typeof sort !== 'object' ||
      typeof sort.field !== 'string' ||
      !['asc', 'desc'].includes(sort.dir)
    )
      throw new SearchValidationError('Invalid search sort')
    searchField(registry, sort.field)
  }
  return {
    filter:
      request.filter === undefined
        ? undefined
        : validateFilter(request.filter, registry),
    terms,
    textFields,
    sort,
    limit,
    offset,
  }
}
export interface SearchEngineOptions<Doc> {
  fields: FieldRegistry
  queryable: Queryable<Doc>
}
export interface SearchEngine<Doc> {
  search: (
    request?: SearchRequest,
    signal?: AbortSignal,
  ) => Promise<SearchResult<Doc>>
}
export function createSearchEngine<Doc>(
  options: SearchEngineOptions<Doc>,
): SearchEngine<Doc> {
  const { queryable } = options
  const fields = structuredClone(options.fields)
  for (const [name, field] of Object.entries(fields)) {
    if (!field || !['string', 'number', 'boolean'].includes(field.type))
      throw new SearchValidationError(`Invalid search field: ${name}`)
    if (
      name
        .split('.')
        .some((part) =>
          ['__proto__', 'constructor', 'prototype'].includes(part),
        )
    )
      throw new SearchValidationError(`Invalid search field: ${name}`)
    const definition = facetDefinition(field)
    if (
      (definition?.type === 'range' && field.type !== 'number') ||
      (definition?.type === 'hierarchy' && field.type !== 'string')
    )
      throw new SearchValidationError(`Incompatible facet: ${name}`)
    if (definition) shapeFacet([], definition)
  }
  return {
    async search(
      request: SearchRequest = {},
      signal?: AbortSignal,
    ): Promise<SearchResult<Doc>> {
      const plan = planSearch(request, fields)
      const facets =
        request.facets ??
        Object.keys(fields).filter((name) => fields[name].facet)
      if (
        !Array.isArray(facets) ||
        facets.length > 32 ||
        new Set(facets).size !== facets.length
      )
        throw new SearchValidationError('Invalid requested facets')
      const definitions = facets.map((name) => {
        const definition = facetDefinition(searchField(fields, name))
        if (!definition)
          throw new SearchValidationError(`Field is not a facet: ${name}`)
        // Validate declarations even when the backend returns no groups.
        shapeFacet([], definition)
        return definition
      })
      const [result, counts] = await Promise.all([
        queryable.search(plan, signal),
        Promise.all(
          facets.map(async (field, index) =>
            shapeFacet(
              await queryable.groupBy(
                field,
                {
                  ...plan,
                  filter: excludeFacet(plan.filter, field),
                  offset: 0,
                },
                signal,
              ),
              definitions[index],
            ),
          ),
        ),
      ])
      return {
        ...result,
        facetCounts: Object.fromEntries(
          facets.map((field, index) => [field, counts[index]]),
        ),
      }
    },
  }
}
export function relevanceScore(doc: unknown, plan: QueryPlan): number {
  return plan.textFields.reduce((sum, field) => {
    const value = fieldValue(doc, field)
    return (
      sum +
      (typeof value === 'string'
        ? plan.terms.filter((term) => value.toLowerCase().includes(term)).length
        : 0)
    )
  }, 0)
}
export function createMemoryQueryable<Doc>(
  documents: ReadonlyArray<Doc>,
  fields: FieldRegistry,
): Queryable<Doc> {
  const matching = (plan: QueryPlan) =>
    documents.filter(
      (doc) =>
        matchesFilter(doc, plan.filter, fields) &&
        plan.terms.every((term) =>
          plan.textFields.some((field) => {
            const value = fieldValue(doc, field)
            return (
              typeof value === 'string' && value.toLowerCase().includes(term)
            )
          }),
        ),
    )
  return {
    async search(plan, signal) {
      signal?.throwIfAborted()
      const hits = matching(plan)
      const sort = plan.sort
      hits.sort((a, b) => {
        if (sort === 'relevance')
          return relevanceScore(b, plan) - relevanceScore(a, plan)
        const av = fieldValue(a, sort.field),
          bv = fieldValue(b, sort.field)
        if (av == null) return bv == null ? 0 : 1
        if (bv == null) return -1
        const comparison =
          typeof av === 'number' && typeof bv === 'number'
            ? av - bv
            : String(av).localeCompare(String(bv))
        return comparison * (sort.dir === 'desc' ? -1 : 1)
      })
      return {
        hits: hits.slice(plan.offset, plan.offset + plan.limit),
        total: hits.length,
      }
    },
    async groupBy(field, plan, signal) {
      signal?.throwIfAborted()
      const groups = new Map<string, ValueCount>()
      for (const doc of matching(plan)) {
        const value = (fieldValue(doc, field) ?? null) as ValueCount['value']
        const key = JSON.stringify(value)
        const group = groups.get(key)
        if (group) group.count++
        else groups.set(key, { value, count: 1 })
      }
      return [...groups.values()]
    },
  }
}
