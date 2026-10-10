/**
 * Field- and collection-level access applied to documents in flight:
 * hiding fields a session can't read, and keeping fields it can't write.
 *
 * Server-only.
 */
import { getCmsConfig } from '../config'
import { canAccessCollection, canWriteField, checkRule } from '../lib/access'
import type { CollectionAction } from '../lib/access'
import type { CmsSession } from '../lib/auth'
import { CmsError } from '../errors'
import { blockTypeMap } from '../schema'
import type { Doc, Field } from '../schema'
import type { WhereClause } from '../storage/where'
import type {
  StorageOps,
  StorageQuery,
  StorageQueryResult,
} from '../storage/types'

type Rules = 'read' | 'write'

/** Whether any field in `fields`, at any depth (including `blocks`), has a `kind` rule. */
function hasRules(
  fields: ReadonlyArray<Field>,
  kind: Rules,
  seen = new Set<ReadonlyArray<Field>>(),
): boolean {
  if (seen.has(fields)) return false
  seen.add(fields)
  return fields.some((f) => {
    if (f.access?.[kind] !== undefined) return true
    if (f.fields && hasRules(f.fields, kind, seen)) return true
    if (f.type === 'blocks') {
      return getCmsConfig().blockTypes.some((bt) =>
        hasRules(bt.fields, kind, new Set(seen)),
      )
    }
    return false
  })
}

function fieldsOf(collectionName: string): ReadonlyArray<Field> {
  return getCmsConfig().collections[collectionName]?.fields ?? []
}

const isRecord = (v: unknown): v is Doc =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const BLOCK_STRUCTURAL_KEYS = ['_type', '_key', 'id', 'type'] as const

function blockTypeName(item: Doc): string | undefined {
  if (typeof item._type === 'string') return item._type
  if (typeof item.type === 'string') return item.type
  return undefined
}

function structuralBlock(item: Doc): Doc {
  const out: Doc = {}
  for (const key of BLOCK_STRUCTURAL_KEYS) {
    if (key in item) out[key] = item[key]
  }
  return out
}

function pickBlockFields(item: Doc, fields: ReadonlyArray<Field>): Doc {
  const allow = new Set<string>(fields.map((f) => f.name))
  for (const key of BLOCK_STRUCTURAL_KEYS) allow.add(key)
  const out: Doc = {}
  for (const [key, value] of Object.entries(item)) {
    if (allow.has(key)) out[key] = value as Doc[string]
  }
  return out
}

function fieldsAreReadable(
  fields: ReadonlyArray<Field>,
  session: CmsSession,
  doc: Doc,
  seen = new Set<ReadonlyArray<Field>>(),
): boolean {
  if (seen.has(fields)) return true
  seen.add(fields)
  return fields.every((f) => {
    if (denied(f, 'read', session, doc)) return false
    return !f.fields || fieldsAreReadable(f.fields, session, doc, seen)
  })
}

/** True when `session` may read every field of every block type. */
function sessionCanReadAllBlockFields(session: CmsSession, doc: Doc): boolean {
  return getCmsConfig().blockTypes.every((bt) =>
    fieldsAreReadable(bt.fields, session, doc),
  )
}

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
    const v = out[f.name]
    if (f.type === 'blocks' && Array.isArray(v)) {
      const types = blockTypeMap()
      let readableAll: boolean | undefined
      const canReadAll = () => {
        readableAll ??= sessionCanReadAllBlockFields(session, doc)
        return readableAll
      }
      out[f.name] = v.map((item) => {
        if (!isRecord(item)) return item
        const typeName = blockTypeName(item)
        const bt = typeName ? types[typeName] : undefined
        if (!bt) return canReadAll() ? item : structuralBlock(item)
        const redacted = redactValue(bt.fields, item, session, doc)
        return canReadAll() ? redacted : pickBlockFields(redacted, bt.fields)
      })
      continue
    }
    const sub = f.fields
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
 * Remove fields `session` may not read, including `group`, `array`, and
 * `blocks` sub-fields. Rules receive the whole document as `doc`.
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
    if (!(f.name in out)) continue
    const v = out[f.name]
    const prior = existing?.[f.name]
    if (f.type === 'blocks' && Array.isArray(v)) {
      const types = blockTypeMap()
      const before = new Map(
        (Array.isArray(prior) ? prior : []).map((item, i) => [
          itemKey(item, i),
          item,
        ]),
      )
      out[f.name] = v.map((item, i) => {
        if (!isRecord(item)) return item
        const typeName = blockTypeName(item)
        const bt = typeName ? types[typeName] : undefined
        const match = before.get(itemKey(item, i))
        if (!bt) return isRecord(match) ? match : structuralBlock(item)
        const matchType = isRecord(match) ? blockTypeName(match) : undefined
        return pickBlockFields(
          protectValue(
            bt.fields,
            item,
            isRecord(match) && (!matchType || matchType === typeName)
              ? match
              : null,
            session,
            doc,
          ),
          bt.fields,
        )
      })
      continue
    }
    const sub = f.fields
    if (!sub) continue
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
 * read) keep their existing values (or stay absent on create), including `group`, `array`,
 * and `blocks` sub-fields. Array/block items are matched by `_key` or `id`, else by position.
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

/** The field(s) at a dotted `path`, descending through `group`/`array`/`blocks` sub-fields. */
function fieldTrail(fields: ReadonlyArray<Field>, path: string): Array<Field> {
  const trail: Array<Field> = []
  let level: ReadonlyArray<Field> = fields
  for (const segment of path.split('.')) {
    if (/^\d+$/.test(segment)) continue
    const matches = level.filter((x) => x.name === segment)
    if (!matches.length) break
    trail.push(...matches)
    level = matches.flatMap((f) =>
      f.type === 'blocks'
        ? getCmsConfig().blockTypes.flatMap((bt) => bt.fields)
        : (f.fields ?? []),
    )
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
  where: ReadonlyArray<WhereClause> | undefined,
  sortField: string | undefined,
  session: CmsSession,
): void {
  const paths = new Set<string>()
  for (const clause of where ?? []) clauseFields(clause, paths)
  if (sortField) paths.add(sortField)
  if (!paths.size) return
  for (const name of collectionNames) {
    const fields = fieldsOf(name)
    if (!hasRules(fields, 'read')) continue
    for (const path of paths) {
      if (
        fieldTrail(
          fields,
          path === 'title' && sortField === 'title'
            ? (getCmsConfig().collections[name]?.titleField ?? path)
            : path,
        ).some(
          (f) =>
            typeof f.access?.read === 'function' ||
            denied(f, 'read', session, null),
        )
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

export async function queryReadableDocuments(
  storage: StorageOps,
  query: StorageQuery,
  session?: CmsSession,
  publicRead = false,
): Promise<StorageQueryResult> {
  if (!session) return storage.queryDocuments(query)
  const config = getCmsConfig()
  const names = query.collections.filter(
    (name) =>
      publicRead ||
      canAccessCollection(session, config.collections[name], 'read'),
  )
  if (!names.length) return { items: [], total: 0 }
  const filtered = names.some(
    (name) =>
      typeof config.collections[name]?.access?.read === 'function' ||
      (publicRead &&
        !canAccessCollection(session, config.collections[name], 'read')) ||
      (Boolean(query.search) && hasRules(fieldsOf(name), 'read')),
  )
  if (!filtered) return storage.queryDocuments({ ...query, collections: names })
  const items: StorageQueryResult['items'] = []
  let total = 0
  const offset = query.offset ?? 0
  const needle = query.search?.trim().toLowerCase()
  for (let scanned = 0; ; scanned += 500) {
    const page = await storage.queryDocuments({
      ...query,
      collections: names,
      offset: scanned,
      limit: 500,
    })
    for (const row of page.items) {
      if (
        !(publicRead && row.published) &&
        !canAccessCollection(
          session,
          config.collections[row.collection],
          'read',
          row.doc,
        )
      )
        continue
      const visible = redactDoc(row.collection, row.doc, session)
      const title =
        visible[config.collections[row.collection]?.titleField ?? 'title']
      if (
        needle &&
        !`${typeof title === 'string' ? title : ''}\n${JSON.stringify(visible)}`
          .toLowerCase()
          .includes(needle)
      )
        continue
      if (
        total >= offset &&
        (query.limit === undefined || items.length < query.limit)
      )
        items.push(row)
      total++
    }
    if (page.items.length < 500) break
  }
  return { items, total }
}
