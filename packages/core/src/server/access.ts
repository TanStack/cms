/**
 * Field- and collection-level access applied to documents in flight:
 * hiding fields a session can't read, and keeping fields it can't write.
 *
 * Server-only.
 */
import { getCmsConfig } from '../config'
import { canAccessCollection, checkRule } from '../lib/access'
import type { CollectionAction } from '../lib/access'
import type { CmsSession } from '../lib/auth'
import type { Doc } from '../schema'

function restrictedFields(collectionName: string, kind: 'read' | 'write') {
  const collection = getCmsConfig().collections[collectionName]
  return (collection?.fields ?? []).filter(
    (f) => f.access?.[kind] !== undefined,
  )
}

/** Remove fields `session` may not read. */
export function redactDoc<T extends Doc | null | undefined>(
  collectionName: string,
  doc: T,
  session: CmsSession,
): T {
  if (!doc) return doc
  const hidden = restrictedFields(collectionName, 'read').filter(
    (f) => checkRule(f.access?.read, session) === false,
  )
  if (!hidden.length) return doc
  const out: Doc = { ...doc }
  for (const f of hidden) delete out[f.name]
  return out as T
}

/**
 * Merge an incoming write so fields `session` may not write keep their
 * existing values (or stay absent on create).
 */
export function protectWrite(
  collectionName: string,
  incoming: Doc,
  existing: Doc | null | undefined,
  session: CmsSession,
): Doc {
  const locked = restrictedFields(collectionName, 'write').filter(
    (f) => checkRule(f.access?.write, session) === false,
  )
  if (!locked.length) return incoming
  const out: Doc = { ...incoming }
  for (const f of locked) {
    if (existing && f.name in existing) {
      const prior = existing[f.name]
      if (prior !== undefined) out[f.name] = prior
    } else {
      delete out[f.name]
    }
  }
  return out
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
