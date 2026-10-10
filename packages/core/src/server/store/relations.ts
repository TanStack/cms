/**
 * Relation values at any depth: top-level fields, `group` and `array`
 * sub-fields, and fields inside `blocks`.
 *
 * Server-only.
 */
import { blockTypeMap, blockTypes } from '../../schema'
import type { Field } from '../../schema'

export interface RelationValue {
  /** Dotted path to the field, with array / block indexes (`sections.2.author`). */
  path: string
  target: string
  id: string
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Every relation id stored in `value`, following the field definitions. */
export function collectRelations(
  fields: ReadonlyArray<Field>,
  value: Record<string, unknown> | undefined,
  prefix: Array<string> = [],
): Array<RelationValue> {
  const out: Array<RelationValue> = []
  if (!value) return out
  for (const f of fields) {
    const v = value[f.name]
    const at = [...prefix, f.name]
    if (f.type === 'relation' && f.collection) {
      const ids = Array.isArray(v) ? v : [v]
      for (const id of ids) {
        if (typeof id === 'string' && id) {
          out.push({ path: at.join('.'), target: f.collection, id })
        }
      }
    } else if (f.type === 'group' && f.fields && isRecord(v)) {
      out.push(...collectRelations(f.fields, v, at))
    } else if (f.type === 'array' && f.fields && Array.isArray(v)) {
      for (const [i, item] of v.entries()) {
        if (isRecord(item)) {
          out.push(...collectRelations(f.fields, item, [...at, String(i)]))
        }
      }
    } else if (f.type === 'blocks' && Array.isArray(v)) {
      const types = blockTypeMap()
      for (const [i, block] of v.entries()) {
        if (!isRecord(block) || typeof block._type !== 'string') continue
        const bt = types[block._type]
        if (bt)
          out.push(...collectRelations(bt.fields, block, [...at, String(i)]))
      }
    }
  }
  return out
}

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
    if (f.type === 'relation' && f.collection && nested) out.add(f.collection)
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
