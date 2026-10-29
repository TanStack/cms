/**
 * Shared engine internals: collection lookup, validation and hooks, the
 * commit choke point (`writeDocument`), revision and audit records, and
 * lifecycle events. Not part of the public API.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { contentLocales, getCmsConfig } from '../../config'
import { CmsError } from '../../errors'
import {
  blockTypeMap,
  fillDerivedFields,
  isCollectionReadOnly,
  isFieldVisible,
  schemaFor,
} from '../../schema'
import { isLocalizedValue, primaryLocaleValue } from '../../i18n'
import { stampContentVersion, upgradeStoredDoc } from '../content-migrations'
import { denormalize } from '../indexing'
import { emitCmsEvent } from '../events'
import { collectRelations } from './relations'
import type {
  Collection,
  Doc,
  Field,
  FieldValidator,
  JsonValue,
} from '../../schema'
import type {
  AuditRecord,
  PendingRecord,
  RevisionRecord,
  StorageOps,
} from '../../storage/types'

export type Pending = PendingRecord

export type AuditEntry = AuditRecord

export type Revision = RevisionRecord

export function collections(): Record<string, Collection> {
  return getCmsConfig().collections
}

export function requireCollection(name: string): Collection {
  const collection = collections()[name]
  if (!collection)
    throw new CmsError(`Unknown collection: ${name}`, 'NOT_FOUND')
  return collection
}

export function requireWritableCollection(name: string): Collection {
  const collection = requireCollection(name)
  if (isCollectionReadOnly(collection)) {
    throw new CmsError(
      `Collection "${collection.name}" is read-only.`,
      'FORBIDDEN',
    )
  }
  return collection
}

export async function applyAfterRead(
  collectionName: string,
  id: string,
  stored: Doc,
): Promise<Doc> {
  let doc = await upgradeStoredDoc(collectionName, id, stored)
  const hooks = collections()[collectionName]?.hooks
  for (const hook of [hooks?.postRead, hooks?.afterRead]) {
    const result = await hook?.({ doc, id })
    if (result && typeof result === 'object') doc = result as Doc
  }
  return doc
}

export function stripUndefined(obj: Record<string, unknown>): Doc {
  const clean: Doc = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) clean[k] = v as Doc[string]
  }
  return clean
}

export async function runBeforeValidate(
  collection: Collection,
  doc: Record<string, unknown>,
  id: string,
  operation: 'create' | 'update',
  actor: string,
): Promise<Record<string, unknown>> {
  let next = doc
  for (const hook of [
    collection.hooks?.preValidate,
    collection.hooks?.beforeValidate,
  ]) {
    const result = await hook?.({ doc: next as Doc, id, operation, actor })
    if (result && typeof result === 'object') next = { ...next, ...result }
  }
  return next
}

/**
 * The `postValidate` stage (and its `beforeChange` alias): runs after Zod,
 * before the write. Returns the merged doc; callers re-validate it with Zod.
 */
export async function runPostValidate(
  collection: Collection | undefined,
  doc: Doc,
  id: string,
  operation: 'create' | 'update',
  actor: string,
): Promise<Doc> {
  let next = doc
  for (const hook of [
    collection?.hooks?.postValidate,
    collection?.hooks?.beforeChange,
  ]) {
    const result = await hook?.({ doc: next, id, operation, actor })
    if (result && typeof result === 'object') next = { ...next, ...result }
  }
  return next
}

/** The `preDelete` stage (and its `beforeDelete` alias). Throwing vetoes the delete. */
export async function runPreDelete(
  collection: Collection | undefined,
  id: string,
  actor: string,
): Promise<void> {
  await collection?.hooks?.preDelete?.({ id, actor })
  await collection?.hooks?.beforeDelete?.({ id, actor })
}

export function validate(
  collection: Collection,
  doc: Record<string, unknown>,
): Doc {
  const parsed = schemaFor(collection).safeParse(
    fillDerivedFields(collection, doc),
  )
  if (!parsed.success) {
    throw new CmsError(
      `Invalid ${collection.name} document: ${parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`,
      'VALIDATION_FAILED',
      parsed.error.issues.map((i) => ({
        path: i.path.map(String),
        message: i.message,
      })),
    )
  }
  return stripUndefined(parsed.data as Record<string, unknown>)
}

export interface FieldIssue {
  path: Array<string>
  message: string
}

export async function runValidator(
  validator: FieldValidator,
  value: JsonValue | undefined,
  ctx: { doc: Doc; id: string; collection: string },
): Promise<string | null> {
  if (typeof validator === 'function') {
    const result = await validator(value, ctx)
    return typeof result === 'string' && result ? result : null
  }
  const result = await validator['~standard'].validate(value)
  return result.issues?.length
    ? result.issues.map((i) => i.message).join('; ')
    : null
}

export const SCALAR_TYPES = new Set([
  'text',
  'textarea',
  'slug',
  'email',
  'url',
  'color',
  'number',
  'boolean',
  'select',
  'date',
  'datetime',
  'image',
])

/** Whether a field always stores one scalar (so equality can use an index). */
export function isScalarField(field: Field | undefined): boolean {
  if (!field) return false
  if (field.type === 'relation' || field.type === 'asset') return !field.many
  return SCALAR_TYPES.has(field.type)
}

/** Whether a value counts as "empty" for a `required` check. */
function isEmptyFieldValue(v: JsonValue | undefined): boolean {
  if (v === undefined || v === null || v === '') return true
  if (Array.isArray(v)) return v.length === 0
  return false
}

/**
 * Server-side field rules the Zod schema can't express: custom `validate`
 * functions / Standard Schemas (at any depth), relation targets that must
 * exist (at any depth), and top-level `unique`.
 */
export async function checkFieldRules(
  storage: StorageOps,
  collection: Collection,
  id: string,
  doc: Doc,
  options?: { validators?: boolean },
): Promise<void> {
  const issues: Array<FieldIssue> = []
  const ctx = { doc, id, collection: collection.name }
  const walk = async (
    fields: ReadonlyArray<Field>,
    value: Record<string, unknown> | undefined,
    path: Array<string>,
  ): Promise<void> => {
    for (const f of fields) {
      let v = value?.[f.name] as JsonValue | undefined
      const at = [...path, f.name]
      // A hidden conditional field is not validated at all: skip its
      // `required`, `validate`, and any nested sub-field checks.
      if (f.showWhen && !isFieldVisible(f, value as Doc | undefined)) continue
      // A localized field validates against its default (primary) locale: a
      // missing non-default translation is allowed (it falls back on read).
      if (f.localized && isLocalizedValue(v)) {
        v = primaryLocaleValue(
          v,
          contentLocales()?.defaultLocale ?? 'en',
        ) as JsonValue | undefined
      }
      // `required` for conditional fields is enforced here (the base Zod
      // schema relaxed it so a hidden field can never block a save).
      if (f.showWhen && f.required === true && isEmptyFieldValue(v)) {
        issues.push({ path: at, message: `${f.label} is required` })
      }
      if (f.validate && options?.validators !== false) {
        const message = await runValidator(f.validate, v, ctx)
        if (message) issues.push({ path: at, message })
      }
      if (f.type === 'group' && f.fields && v && typeof v === 'object') {
        await walk(f.fields, v as Record<string, unknown>, at)
      }
      if (f.type === 'array' && f.fields && Array.isArray(v)) {
        for (const [i, item] of v.entries()) {
          await walk(f.fields, item as Record<string, unknown>, [
            ...at,
            String(i),
          ])
        }
      }
      if (f.type === 'blocks' && Array.isArray(v)) {
        const types = blockTypeMap()
        for (const [i, block] of v.entries()) {
          if (!block || typeof block !== 'object' || Array.isArray(block))
            continue
          const b = block as Record<string, unknown>
          const typeName =
            typeof b._type === 'string'
              ? b._type
              : typeof b.type === 'string'
                ? b.type
                : undefined
          const bt = typeName ? types[typeName] : undefined
          if (bt) {
            await walk(bt.fields, b, [...at, String(i)])
          }
        }
      }
    }
  }
  await walk(collection.fields, doc, [])
  issues.push(...(await relationIssues(storage, collection, doc)))
  issues.push(...(await uniqueIssues(storage, collection, id, doc)))
  throwIssues(collection, issues)
}

/** Relation values must point at an existing (or pending-create) document. */
async function relationIssues(
  storage: StorageOps,
  collection: Collection,
  doc: Doc,
): Promise<Array<FieldIssue>> {
  const relations = collectRelations(collection.fields, doc).filter(
    (r) => collections()[r.target],
  )
  if (!relations.length) return []
  const byTarget = new Map<string, Set<string>>()
  for (const r of relations) {
    const ids = byTarget.get(r.target) ?? new Set<string>()
    ids.add(r.id)
    byTarget.set(r.target, ids)
  }
  const missing = new Set<string>()
  for (const [target, ids] of byTarget) {
    const found = new Set(
      (await storage.getDocuments(target, [...ids])).map((row) => row.id),
    )
    for (const id of ids) {
      if (found.has(id)) continue
      const pending = await storage.getPendingFor(target, id)
      if (pending && pending.type !== 'delete') continue
      missing.add(`${target}/${id}`)
    }
  }
  return relations
    .filter((r) => missing.has(`${r.target}/${r.id}`))
    .map((r) => ({
      path: r.path.split('.'),
      message: `No ${r.target} document with id "${r.id}".`,
    }))
}

function throwIssues(collection: Collection, issues: Array<FieldIssue>): void {
  if (!issues.length) return
  throw new CmsError(
    `Invalid ${collection.name} document: ${issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ')}`,
    'VALIDATION_FAILED',
    issues,
  )
}

async function uniqueIssues(
  storage: StorageOps,
  collection: Collection,
  id: string,
  doc: Doc,
): Promise<Array<FieldIssue>> {
  const issues: Array<FieldIssue> = []
  for (const f of collection.fields) {
    if (!f.unique) continue
    const v = doc[f.name]
    if (v === '' || v === null || v === undefined) continue
    if (
      typeof v !== 'string' &&
      typeof v !== 'number' &&
      typeof v !== 'boolean'
    )
      continue
    const { items } = await storage.queryDocuments({
      collections: [collection.name],
      where: [{ field: f.name, value: v, scalar: isScalarField(f) }],
      limit: 2,
    })
    if (items.some((i) => i.id !== id)) {
      issues.push({
        path: [f.name],
        message: `${f.label} must be unique; this value is already used.`,
      })
    }
  }
  return issues
}

export async function assertSingletonSlot(
  storage: StorageOps,
  collection: Collection,
  id: string,
): Promise<void> {
  if (!collection.isSingleton) return
  await storage.lockCollection?.(collection.name)
  const { items } = await storage.queryDocuments({
    collections: [collection.name],
    limit: 1,
  })
  const existing = items[0]
  if (existing && existing.id !== id) {
    throw new CmsError(
      `Singleton collection "${collection.name}" only allows a single document (existing id: "${existing.id}").`,
      'CONFLICT',
    )
  }
}

export async function writeDocument(
  tx: StorageOps,
  collection: string,
  id: string,
  doc: Doc,
  now: string,
): Promise<void> {
  const stamped = stampContentVersion(collection, doc)
  await tx.putDocument(
    { collection, id, doc: stamped, updatedAt: now },
    denormalize(collection, id, stamped),
  )
}

export async function recordRevision(
  tx: StorageOps,
  args: {
    collection: string
    docId: string
    revision: number
    doc: Doc
    actor: string
    summary?: string
    at: string
  },
): Promise<void> {
  await tx.insertRevision({
    id: randomUUID(),
    collection: args.collection,
    docId: args.docId,
    revision: args.revision,
    doc: args.doc._deleted
      ? args.doc
      : stampContentVersion(args.collection, args.doc),
    actor: args.actor,
    summary: args.summary,
    createdAt: args.at,
  })
}

export async function recordAudit(
  tx: StorageOps,
  args: Omit<AuditRecord, 'id'> & { id?: string },
): Promise<void> {
  await tx.insertAudit({ ...args, id: args.id ?? randomUUID() })
}

export function emitCommit(
  collection: string,
  id: string,
  actor: string,
  before: Doc | null,
  after: Doc,
): void {
  emitCmsEvent('change', {
    collection,
    id,
    actor,
    doc: after,
    previous: before,
  })
  const wasPublished = Boolean(before?.published)
  const isPublished = Boolean(after.published)
  if (isPublished) {
    emitCmsEvent('publish', { collection, id, actor, doc: after })
  } else if (wasPublished) {
    emitCmsEvent('unpublish', { collection, id, actor, doc: after })
  }
}

export function assertExpectedRevision(
  current: Doc | null,
  expected: number | undefined,
): void {
  if (expected === undefined) return
  const actual = typeof current?._revision === 'number' ? current._revision : 0
  if (actual !== expected) {
    throw new CmsError(
      `This document was changed by someone else (now at revision ${actual}, you edited revision ${expected}). Reload to see the latest version.`,
      'CONFLICT',
      { expectedRevision: expected, actualRevision: actual },
    )
  }
}
