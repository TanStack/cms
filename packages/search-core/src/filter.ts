import type {
  FacetDefinition,
  FieldRegistry,
  Filter,
  FilterValue,
  SearchField,
} from './types'

export class SearchValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SearchValidationError'
  }
}
export function searchField(
  registry: FieldRegistry,
  name: string,
): SearchField {
  if (!Object.hasOwn(registry, name))
    throw new SearchValidationError(`Unknown search field: ${name}`)
  return registry[name]
}
export function facetDefinition(
  field: SearchField,
): FacetDefinition | undefined {
  return field.facet === true ? { type: 'exact' } : field.facet
}
export function rangeEpsilon(value: number): number {
  return 8 * Number.EPSILON * Math.max(1, Math.abs(value))
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function scalar(value: unknown, field: SearchField): value is FilterValue {
  return (
    value === null ||
    (typeof value === field.type &&
      (typeof value !== 'number' || Number.isFinite(value)))
  )
}
/** Validate untrusted JSON, including type/operator compatibility and complexity. */
export function validateFilter(
  input: unknown,
  registry: FieldRegistry,
): Filter {
  let nodes = 0
  function visit(value: unknown, depth: number): void {
    if (++nodes > 256 || depth > 16)
      throw new SearchValidationError('Filter is too complex')
    if (!object(value))
      throw new SearchValidationError('Filter must be an object')
    const keys = Object.keys(value)
    if (keys.length === 1 && (keys[0] === 'and' || keys[0] === 'or')) {
      const children = value[keys[0]]
      if (!Array.isArray(children))
        throw new SearchValidationError('Boolean groups require an array')
      children.forEach((child) => visit(child, depth + 1))
      return
    }
    if (keys.length === 1 && keys[0] === 'not') {
      visit(value.not, depth + 1)
      return
    }
    if (keys.length !== 2 || typeof value.field !== 'string')
      throw new SearchValidationError(
        'Expected exactly one field and one operator',
      )
    const field = searchField(registry, value.field)
    const op = keys.find((key) => key !== 'field')
    const operand = op ? value[op] : undefined
    switch (op) {
      case 'eq':
        if (scalar(operand, field)) return
        break
      case 'in':
        if (
          Array.isArray(operand) &&
          operand.length <= 100 &&
          operand.every((item) => scalar(item, field))
        )
          return
        break
      case 'range': {
        if (field.type !== 'number' || !object(operand)) break
        const bounds = Object.keys(operand)
        if (
          !bounds.length ||
          bounds.some((key) => key !== 'min' && key !== 'max')
        )
          break
        if (
          bounds.some(
            (key) =>
              typeof operand[key] !== 'number' ||
              !Number.isFinite(operand[key]),
          )
        )
          break
        if (
          typeof operand.min === 'number' &&
          typeof operand.max === 'number' &&
          operand.min > operand.max
        )
          break
        return
      }
      case 'prefix':
        if (
          field.type === 'string' &&
          facetDefinition(field)?.type === 'hierarchy' &&
          typeof operand === 'string' &&
          operand.length > 0
        )
          return
        break
      case 'text':
        if (field.type === 'string' && typeof operand === 'string') return
        break
      case undefined:
        break
      default:
        break
    }
    throw new SearchValidationError(
      `Invalid ${String(op)} filter on ${value.field}`,
    )
  }
  visit(input, 0)
  // Copy validated JSON to prevent later mutations of an AI/transport payload.
  return JSON.parse(JSON.stringify(input)) as Filter
}
/** Drop predicates on this field; prune empty boolean groups, including NOT. */
export function excludeFacet(
  filter: Filter | undefined,
  field: string,
): Filter | undefined {
  if (!filter) return undefined
  if ('field' in filter) return filter.field === field ? undefined : filter
  if ('not' in filter) {
    const child = excludeFacet(filter.not, field)
    return child ? { not: child } : undefined
  }
  const key = 'and' in filter ? 'and' : 'or'
  const original = 'and' in filter ? filter.and : filter.or
  if (!original.length) return filter
  const children = original
    .map((child) => excludeFacet(child, field))
    .filter((child): child is Filter => !!child)
  return children.length
    ? key === 'and'
      ? { and: children }
      : { or: children }
    : undefined
}
export function fieldValue(doc: unknown, field: string): unknown {
  let value = doc
  for (const segment of field.split('.')) {
    if (!object(value) || !Object.hasOwn(value, segment)) return undefined
    value = value[segment]
  }
  return value
}
export function matchesFilter(
  doc: unknown,
  filter: Filter | undefined,
  registry: FieldRegistry,
): boolean {
  if (!filter) return true
  if ('and' in filter)
    return filter.and.every((child) => matchesFilter(doc, child, registry))
  if ('or' in filter)
    return filter.or.some((child) => matchesFilter(doc, child, registry))
  if ('not' in filter) return !matchesFilter(doc, filter.not, registry)
  const actual = fieldValue(doc, filter.field) ?? null
  if ('eq' in filter) return actual === filter.eq
  if ('in' in filter) return filter.in.some((value) => actual === value)
  if ('range' in filter)
    return (
      typeof actual === 'number' &&
      Number.isFinite(actual) &&
      (filter.range.min === undefined ||
        actual >= filter.range.min - rangeEpsilon(filter.range.min)) &&
      (filter.range.max === undefined ||
        actual <= filter.range.max + rangeEpsilon(filter.range.max))
    )
  if ('text' in filter)
    return (
      typeof actual === 'string' &&
      actual.toLowerCase().includes(filter.text.toLowerCase())
    )
  const definition = facetDefinition(searchField(registry, filter.field))
  const separator =
    definition?.type === 'hierarchy' ? (definition.separator ?? '/') : '/'
  return (
    typeof actual === 'string' &&
    (actual === filter.prefix || actual.startsWith(filter.prefix + separator))
  )
}
