/** Server-only adapter. Search packages never import the CMS. */
import {
  createSearchEngine,
  facetDefinition,
  rangeEpsilon,
  SearchValidationError,
  validateFilter,
} from '@tanstack/search-core'
import { UNAUTHENTICATED_SESSION } from '@tanstack/cms-core'
import { groupDocuments, queryDocuments } from '@tanstack/cms-core/server'
import type { CmsSession, Collection, Doc, Field } from '@tanstack/cms-core'
import type { WhereClause } from '@tanstack/cms-core/storage'
import type {
  FieldRegistry,
  Filter,
  Queryable,
  QueryPlan,
  SearchField,
  ValueCount,
} from '@tanstack/search-core'

export interface CmsSearchHit {
  id: string
  doc: Doc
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
      const type =
        field.type === 'number'
          ? 'number'
          : field.type === 'boolean'
            ? 'boolean'
            : [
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
                ].includes(field.type) ||
                (field.type === 'relation' && !field.many) ||
                (field.type === 'relation' &&
                  field.many &&
                  field.facet &&
                  !searchable.has(path)) ||
                (field.type === 'multiselect' &&
                  field.facet &&
                  !searchable.has(path))
              ? 'string'
              : undefined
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
export function createCmsSearch(options: {
  collection: Collection
  session?: CmsSession
  publishedOnly?: boolean
  publicRead?: boolean
  locale?: string
}) {
  const fields = cmsSearchFields(options.collection)
  const base = {
    collection: options.collection.name,
    session: options.session ?? UNAUTHENTICATED_SESSION,
    publishedOnly: options.publishedOnly ?? true,
    publicRead: options.publicRead ?? !options.session?.isAuthenticated,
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
      const result = await queryDocuments({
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
      const groups = await groupDocuments(field, {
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
