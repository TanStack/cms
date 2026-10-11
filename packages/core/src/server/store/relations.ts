/**
 * Collections a field list can reference from nested positions.
 *
 * Server-only.
 */
import { blockTypes, relationTarget } from '../../schema'
import type { Field } from '../../schema'

export { collectRelations } from '../../lib/relations'

/**
 * Collections that `fields` can reference from a nested position (inside a
 * group, array, or block), where an indexed equality query can't find them.
 */
export function nestedRelationTargets(
  fields: ReadonlyArray<Field>,
  nested = false,
  seen = new Set<ReadonlyArray<Field>>(),
): Set<string> {
  const out = new Set<string>()
  if (seen.has(fields)) return out
  seen.add(fields)
  for (const f of fields) {
    const target = relationTarget(f)
    if (target && nested) out.add(target)
    const children =
      f.type === 'blocks'
        ? blockTypes().map((bt) => bt.fields)
        : (f.type === 'group' || f.type === 'array') && f.fields
          ? [f.fields]
          : []
    for (const sub of children) {
      for (const t of nestedRelationTargets(sub, true, seen)) out.add(t)
    }
  }
  return out
}
