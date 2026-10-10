/**
 * Field- and collection-level access applied to documents in flight:
 * hiding fields a session can't read, and keeping fields it can't write.
 *
 * Server-only.
 */
import { getCmsConfig } from '../config'
import {
  canAccessCollection,
  canWriteField,
  checkRule,
} from '../lib/access'
import type { CollectionAction } from '../lib/access'
import type { CmsSession } from '../lib/auth'
import { CmsError } from '../errors'
import type { Doc, Field } from '../schema'
import type { WhereClause } from '../storage/where'

type Rules = 'read' | 'write'

const restricted = new WeakMap<ReadonlyArray<Field>, Record<Rules, boolean>>()

/** Whether any field in `fields`, at any depth, has a `kind` rule. */
function hasRules(fields: ReadonlyArray<Field>, kind: Rules): boolean {
  let cached = restricted.get(fields)
  if (!cached) {
    const scan = (k: Rules): boolean =>
      fields.some(
        (f) =>
          f.access?.[k] !== undefined ||
          (f.fields ? hasRules(f.fields, k) : false),
      )
    cached = { read: scan('read'), write: scan('write') }
    restricted.set(fields, cached)
  }
  return cached[kind]
}

function fieldsOf(collectionName: string): ReadonlyArray<Field> {
  return getCmsConfig().collections[collectionName]?.fields ?? []
}

const isRecord = (v: unknown): v is Doc =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function denied(
  field: Field,
  kind: Rules,
  session: CmsSession,
  doc: Doc | null | undefined,
): boolean {
  return checkRule(field.access?.[kind], session, doc) === false
}

function redactValue(
  fields: ReadonlyArray<Field>,
  value: Doc,
  session: CmsSession,
  doc: Doc,
): Doc {
  if (!hasRules(fields, 'read')) return value
  const out: Doc = { ...value }
  for (const f of fields) {
    if (!(f.name in out)) continue
    if (denied(f, 'read', session, doc)) {
      delete out[f.name]
      continue
    }
    const sub = f.fields
    const v = out[f.name]
    if (!sub) continue
    if (isRecord(v)) out[f.name] = redactValue(sub, v, session, doc)
    else if (Array.isArray(v)) {
      out[f.name] = v.map((item) =>
        isRecord(item) ? redactValue(sub, item, session, doc) : item,
      )
    }
  }
  return out
}

/**
 * Remove fields `session` may not read, including `group` and `array`
 * sub-fields. Rules receive the whole document as `doc`.
 */
export function redactDoc<T extends Doc | null | undefined>(
  collectionName: string,
  doc: T,
  session: CmsSession,
): T {
  if (!doc) return doc
  return redactValue(fieldsOf(collectionName), doc, session, doc) as T
}

function itemKey(item: unknown, index: number): string {
  if (isRecord(item)) {
    if (typeof item._key === 'string') return `k:${item._key}`
    if (typeof item.id === 'string') return `i:${item.id}`
  }
  return `#${index}`
}

function protectValue(
  fields: ReadonlyArray<Field>,
  incoming: Doc,
  existing: Doc | null | undefined,
  session: CmsSession,
  doc: Doc,
): Doc {
  if (!hasRules(fields, 'write') && !hasRules(fields, 'read')) return incoming
  const out: Doc = { ...incoming }
  for (const f of fields) {
    if (!canWriteField(f, session, doc)) {
      const prior = existing?.[f.name]
      if (prior !== undefined) out[f.name] = prior
      else delete out[f.name]
      continue
    }
    const sub = f.fields
    const v = out[f.name]
    if (!sub || !(f.name in out)) continue
    const prior = existing?.[f.name]
    if (isRecord(v)) {
      out[f.name] = protectValue(
        sub,
        v,
        isRecord(prior) ? prior : null,
        session,
        doc,
      )
    } else if (Array.isArray(v)) {
      const before = new Map(
        (Array.isArray(prior) ? prior : []).map((item, i) => [
          itemKey(item, i),
          item,
        ]),
      )
      out[f.name] = v.map((item, i) => {
        if (!isRecord(item)) return item
        const match = before.get(itemKey(item, i))
        return protectValue(
          sub,
          item,
          isRecord(match) ? match : null,
          session,
          doc,
        )
      })
    }
  }
  return out
}

/**
 * Merge an incoming write so fields `session` may not write (or may not
 * read) keep their existing values (or stay absent on create), including `group` and `array`
 * sub-fields. Array items are matched by `_key` or `id`, else by position.
 * Rules receive the stored document as `doc` (the incoming one on create),
 * so a write can't satisfy a rule by changing the values it checks.
 */
export function protectWrite(
  collectionName: string,
  incoming: Doc,
  existing: Doc | null | undefined,
  session: CmsSession,
): Doc {
  return protectValue(
    fieldsOf(collectionName),
    incoming,
    existing,
    session,
    existing ?? incoming,
  )
}

/** The field at a dotted `path`, descending through `group`/`array` sub-fields. */
function fieldTrail(fields: ReadonlyArray<Field>, path: string): Array<Field> {
  const trail: Array<Field> = []
  let level: ReadonlyArray<Field> | undefined = fields
  for (const segment of path.split('.')) {
    const f: Field | undefined = level?.find((x) => x.name === segment)
    if (!f) break
    trail.push(f)
    level = f.fields
  }
  return trail
}

function clauseFields(clause: WhereClause, out: Set<string>): Set<string> {
  if ('and' in clause) for (const c of clause.and) clauseFields(c, out)
  else if ('or' in clause) for (const c of clause.or) clauseFields(c, out)
  else if ('not' in clause) clauseFields(clause.not, out)
  else out.add(clause.field)
  return out
}

/**
 * Reject filters and sorts on fields `session` may not read in any of
 * `collectionNames`, so a query can't be used to probe hidden values.
 */
export function assertQueryableFields(
  collectionNames: ReadonlyArray<string>,
  where: ReadonlyArray<WhereClause>,
  sortField: string | undefined,
  session: CmsSession,
): void {
  const paths = new Set<string>()
  for (const clause of where) clauseFields(clause, paths)
  if (sortField) paths.add(sortField)
  if (!paths.size) return
  for (const name of collectionNames) {
    const fields = fieldsOf(name)
    if (!hasRules(fields, 'read')) continue
    for (const path of paths) {
      if (
        fieldTrail(fields, path).some((f) => denied(f, 'read', session, null))
      ) {
        throw new CmsError(
          `Cannot filter or sort on "${path}": field is not readable.`,
          'FORBIDDEN',
        )
      }
    }
  }
}

/** Collection names `session` may perform `action` on. */
export function accessibleCollections(
  session: CmsSession,
  action: CollectionAction = 'read',
): Array<string> {
  return Object.values(getCmsConfig().collections)
    .filter((c) => canAccessCollection(session, c, action))
    .map((c) => c.name)
}
