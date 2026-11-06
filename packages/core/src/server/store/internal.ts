/**
 * Shared engine internals: collection lookup, validation and hooks, the
 * commit choke point (`writeDocument`), revision and audit records, and
 * lifecycle events. Not part of the public API.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { cmsLogger, contentLocales, getCmsConfig } from '../../config'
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
import { commitEvents, emitCmsEvent, stayedLive } from '../events'
import { locatorIssues } from '../locators'
import { publishedUrlBefore, redirectWritesForMove } from '../locator-redirects'
import { collectRelations } from './relations'
import type {
  ChangeHookArgs,
  Collection,
  CollectionHooks,
  DeleteHookArgs,
  Doc,
  Field,
  FieldValidator,
  JsonValue,
} from '../../schema'
import type { AccessContext } from '../../lib/access-context'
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

/** The documented per-hook budget; slower hooks warn outside production. */
export const SLOW_HOOK_MS = 50

const warnedSlowHooks = new Set<string>()

/** Test seam: forget which hooks already warned. */
export function resetSlowHookWarnings(): void {
  warnedSlowHooks.clear()
}

/**
 * Await one collection hook. Outside production, a hook slower than
 * {@link SLOW_HOOK_MS} logs a warning once per `collection.stage` per process.
 */
export async function runHook<T>(
  collectionName: string,
  stage: keyof CollectionHooks,
  call: () => T | Promise<T>,
): Promise<T> {
  if (process.env.NODE_ENV === 'production') return call()
  const started = performance.now()
  try {
    return await call()
  } finally {
    const elapsed = performance.now() - started
    const key = `${collectionName}.${stage}`
    if (elapsed > SLOW_HOOK_MS && !warnedSlowHooks.has(key)) {
      warnedSlowHooks.add(key)
      cmsLogger().warn(
        `[tanstack-cms] Hook ${key} took ${Math.round(elapsed)}ms (guideline: ${SLOW_HOOK_MS}ms). ` +
          'Hooks block the request they run in; move slow, networked, or fallible work to an ' +
          'event handler (defineEventHandler). Shown once per hook, outside production.',
      )
    }
  }
}

export async function applyPostRead(
  collectionName: string,
  id: string,
  stored: Doc,
  access: AccessContext,
): Promise<Doc> {
  const doc = await upgradeStoredDoc(collectionName, id, stored)
  const hook = collections()[collectionName]?.hooks?.postRead
  if (!hook) return doc
  const result = await runHook(collectionName, 'postRead', () =>
    hook({ doc, id, access }),
  )
  return result && typeof result === 'object' ? (result as Doc) : doc
}

export function stripUndefined(obj: Record<string, unknown>): Doc {
  const clean: Doc = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) clean[k] = v as Doc[string]
  }
  return clean
}

/** The `preValidate` stage: runs before Zod. Returns the merged input. */
export async function runPreValidate(
  collection: Collection,
  doc: Record<string, unknown>,
  id: string,
  operation: 'create' | 'update',
  actor: string,
): Promise<Record<string, unknown>> {
  const hook = collection.hooks?.preValidate
  if (!hook) return doc
  const result = await runHook(collection.name, 'preValidate', () =>
    hook({ doc: doc as Doc, id, operation, actor }),
  )
  return result && typeof result === 'object' ? { ...doc, ...result } : doc
}

/**
 * The `postValidate` stage: runs after Zod, before the write. Returns the
 * merged doc; callers re-validate it with Zod.
 */
export async function runPostValidate(
  collection: Collection | undefined,
  doc: Doc,
  id: string,
  operation: 'create' | 'update',
  actor: string,
): Promise<Doc> {
  const hook = collection?.hooks?.postValidate
  if (!collection || !hook) return doc
  const result = await runHook(collection.name, 'postValidate', () =>
    hook({ doc, id, operation, actor }),
  )
  return result && typeof result === 'object' ? { ...doc, ...result } : doc
}

/** The `preDelete` stage. Throwing vetoes the delete. */
export async function runPreDelete(
  collection: Collection | undefined,
  id: string,
  actor: string,
): Promise<void> {
  const hook = collection?.hooks?.preDelete
  if (!collection || !hook) return
  await runHook(collection.name, 'preDelete', () => hook({ id, actor }))
}

/** The deprecated post-commit `afterChange` hook. */
export async function runAfterChange(
  collection: Collection | undefined,
  args: ChangeHookArgs,
): Promise<void> {
  const hook = collection?.hooks?.afterChange
  if (!collection || !hook) return
  await runHook(collection.name, 'afterChange', () => hook(args))
}

/** The deprecated post-commit `afterDelete` hook. */
export async function runAfterDelete(
  collection: Collection | undefined,
  args: DeleteHookArgs,
): Promise<void> {
  const hook = collection?.hooks?.afterDelete
  if (!collection || !hook) return
  await runHook(collection.name, 'afterDelete', () => hook(args))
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
        v = primaryLocaleValue(v, contentLocales()?.defaultLocale ?? 'en') as
          | JsonValue
          | undefined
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
  issues.push(...(await locatorIssues(storage, collection, id, doc)))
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

/**
 * Write a document and its index row. When a published document's URL
 * changes, the redirects for its old URL are written with it.
 */
export async function writeDocument(
  tx: StorageOps,
  collection: string,
  id: string,
  doc: Doc,
  now: string,
): Promise<void> {
  const stamped = stampContentVersion(collection, doc)
  const movedFrom = await publishedUrlBefore(tx, collection, id)
  await tx.putDocument(
    { collection, id, doc: stamped, updatedAt: now },
    denormalize(collection, id, stamped),
  )
  if (movedFrom === null) return
  for (const redirect of await redirectWritesForMove(
    tx,
    collection,
    id,
    movedFrom,
    stamped,
    now,
  )) {
    const revision =
      (await tx.maxRevision(redirect.collection, redirect.id)) + 1
    const final: Doc = { ...redirect.doc, _revision: revision, _updatedAt: now }
    await tx.putDocument(
      {
        collection: redirect.collection,
        id: redirect.id,
        doc: final,
        updatedAt: now,
      },
      denormalize(redirect.collection, redirect.id, final),
    )
    await recordRevision(tx, {
      collection: redirect.collection,
      docId: redirect.id,
      revision,
      doc: final,
      actor: 'system:redirects',
      summary: `${collection}/${id} moved from ${movedFrom}`,
      at: now,
    })
  }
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
  const live = stayedLive(before, after)
  for (const event of commitEvents(before, after)) {
    emitCmsEvent(event, {
      collection,
      id,
      actor,
      doc: after,
      previous: before,
      stayedLive: live,
    })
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
