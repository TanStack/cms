import { rangeEpsilon, SearchValidationError } from './filter'
import type { FacetCount, FacetDefinition, ValueCount } from './types'

/** Fold raw distinct values into exact, ancestor, or non-overlapping bucket counts. */
export function shapeFacet(
  groups: ReadonlyArray<ValueCount>,
  facet: FacetDefinition,
): Array<FacetCount> {
  if (facet.type === 'exact')
    return [...groups].sort((a, b) =>
      String(a.value).localeCompare(String(b.value)),
    )
  if (facet.type === 'hierarchy') {
    const counts = new Map<string, number>()
    const separator = facet.separator ?? '/'
    if (!separator)
      throw new SearchValidationError('Hierarchy separator cannot be empty')
    for (const group of groups) {
      if (typeof group.value !== 'string' || !group.value) continue
      const parts = group.value.split(separator)
      for (let depth = 1; depth <= parts.length; depth++) {
        const value = parts.slice(0, depth).join(separator)
        counts.set(value, (counts.get(value) ?? 0) + group.count)
      }
    }
    return [...counts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([value, count]) => ({ value, count }))
  }
  const quantiles = facet.quantiles ?? 4
  if (!Number.isInteger(quantiles) || quantiles < 2 || quantiles > 100)
    throw new SearchValidationError('Quantiles must be between 2 and 100')
  const values = groups
    .filter(
      (g): g is ValueCount & { value: number } =>
        typeof g.value === 'number' && Number.isFinite(g.value),
    )
    .sort((a, b) => a.value - b.value)
  let boundaries = [...(facet.buckets ?? [])]
  if (!boundaries.length && values.length) {
    const total = values.reduce((sum, group) => sum + group.count, 0)
    for (let index = 1; index < quantiles; index++) {
      let cumulative = 0
      const target = (total * index) / quantiles
      const group = values.find((item) => (cumulative += item.count) >= target)
      if (group) boundaries.push(group.value)
    }
    boundaries = [...new Set(boundaries)]
  }
  if (
    boundaries.some(
      (value, index) =>
        !Number.isFinite(value) ||
        (index > 0 && value <= boundaries[index - 1]),
    )
  )
    throw new SearchValidationError(
      'Bucket boundaries must be finite and strictly increasing',
    )
  if (!values.length && !boundaries.length) return []
  return Array.from({ length: boundaries.length + 1 }, (_, index) => {
    const min = index > 0 ? boundaries[index - 1] : undefined
    const max = boundaries[index]
    return {
      bucket:
        min === undefined
          ? `< ${max}`
          : max === undefined
            ? `≥ ${min}`
            : `${min}–${max}`,
      ...(min === undefined ? {} : { min }),
      ...(max === undefined ? {} : { max }),
      count: values.reduce(
        (sum, group) =>
          sum +
          ((min === undefined || group.value >= min - rangeEpsilon(min)) &&
          (max === undefined || group.value < max - rangeEpsilon(max))
            ? group.count
            : 0),
        0,
      ),
    }
  })
}
