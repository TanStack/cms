/**
 * Shared engine internals: collection lookup, validation and hooks, the
 * commit choke point (`writeDocument`), revision and audit records, and
 * lifecycle events. Not part of the public API.
 *
 * Server-only.
 */
import { randomUUID } from 'node:crypto'
import { cmsLogger, getCmsConfig } from '../../config'
import { CmsError } from '../../errors'
import {
  fillDerivedFields,
  isCollectionReadOnly,
  schemaFor,
} from '../../schema'
import {
  conditionalRequiredIssue,
  visibleFieldValues,
} from '../../lib/validation'
import { stampContentVersion, upgradeStoredDoc } from '../content-migrations'
import { denormalize } from '../indexing'
import { commitEvents, emitCmsEvent } from '../events'
import { locatorIssues } from '../locators'
import {
  publishedUrlBefore,
  redirectWritesForMove,
  redirectsCollectionFor,
} from '../locator-redirects'
import { collectRelations } from './relations'
import type {
  BeforeCommitHookArgs,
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
import type { RedirectWrite } from '../locator-redirects'
import type {
  AuditRecord,
  PendingRecord,
  RevisionRecord,
  StorageAdapter,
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

/** Run the transaction-scoped guard before live document changes commit. */
export async function runBeforeCommit(
  collection: Collection,
  args: BeforeCommitHookArgs,
): Promise<void> {
  const hook = collection.hooks?.beforeCommit
  if (!hook) return
  await runHook(collection.name, 'beforeCommit', () => hook(args))
}

/** Collections whose transaction-scoped guards can run for this write. */
export function beforeCommitCollectionNamesForWrite(
  collectionName: string,
  includeRedirects = true,
): Array<string> {
  const config = getCmsConfig()
  const names = new Set<string>()
  if (config.collections[collectionName]?.hooks?.beforeCommit)
    names.add(collectionName)
  const redirects = includeRedirects
    ? redirectsCollectionFor(collectionName)
    : null
  if (redirects && config.collections[redirects]?.hooks?.beforeCommit)
    names.add(redirects)
  return [...names].sort()
}

/**
 * Locks every hook-enabled collection before a guarded write takes document
 * locks. Hooks can lock another hook-enabled collection; taking the complete
 * set in one order prevents two such hooks from acquiring those locks in
 * opposite orders.
 */
function beforeCommitLockNamesForWrite(
  collectionsToWrite: Iterable<string>,
  includeRedirects: boolean,
): Array<string> {
  const guarded = new Set(
    [...collectionsToWrite].flatMap((name) =>
      beforeCommitCollectionNamesForWrite(name, includeRedirects),
    ),
  )
  if (guarded.size === 0) return []
  for (const collection of Object.values(getCmsConfig().collections)) {
    if (collection.hooks?.beforeCommit) guarded.add(collection.name)
  }
  return [...guarded].sort()
}

/** Fail before any writes when a batch adapter cannot roll back a veto. */
export function assertBeforeCommitAtomic(
  storage: Pick<StorageAdapter, 'transactionMode'>,
  collectionsToWrite: Iterable<string>,
  includeRedirects = true,
): void {
  const guarded = [
    ...new Set(
      [...collectionsToWrite].flatMap((name) =>
        beforeCommitCollectionNamesForWrite(name, includeRedirects),
      ),
    ),
  ].sort()
  if (guarded.length > 0 && storage.transactionMode === 'batch') {
    throw new CmsError(
      `beforeCommit hooks require atomic storage; batch transactions are unsupported for ${guarded.join(', ')}.`,
      'NOT_CONFIGURED',
    )
  }
}

/** Take collection locks before acquiring document locks for guarded writes. */
export async function lockBeforeCommitCollections(
  tx: StorageOps,
  collectionsToWrite: Iterable<string>,
  includeRedirects = true,
): Promise<void> {
  for (const collection of beforeCommitLockNamesForWrite(
    collectionsToWrite,
    includeRedirects,
  )) {
    await tx.lockCollection?.(collection)
  }
}

export interface DeferredBeforeCommitChange {
  collection: string
  id: string
  before: Doc | null
  after: Doc
  actor: string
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

/**
 * Field rules the Zod schema can't express: `required` on visible conditional
 * fields, custom `validate` functions / Standard Schemas (at any depth), and
 * the server-only relation targets that must exist (at any depth) and
 * top-level `unique`.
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
  for (const visit of visibleFieldValues(collection.fields, doc)) {
    const required = conditionalRequiredIssue(visit)
    if (required) issues.push(required)
    const { field: f, value: v, path: at } = visit
    if (f.validate && options?.validators !== false) {
      const message = await runValidator(f.validate, v, ctx)
      if (message) issues.push({ path: at, message })
    }
  }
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

/** Plan the redirects generated by a document write without writing them. */
export async function planDocumentRedirects(
  tx: StorageOps,
  collection: string,
  id: string,
  doc: Doc,
  now: string,
): Promise<{ movedFrom: string | null; redirects: Array<RedirectWrite> }> {
  const stamped = stampContentVersion(collection, doc)
  const movedFrom = await publishedUrlBefore(tx, collection, id)
  const redirects =
    movedFrom === null
      ? []
      : await redirectWritesForMove(tx, collection, id, movedFrom, stamped, now)
  return { movedFrom, redirects }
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
  options?: {
    deferGeneratedGuards?: Array<DeferredBeforeCommitChange>
    redirectPlan?: Awaited<ReturnType<typeof planDocumentRedirects>>
  },
): Promise<void> {
  const stamped = stampContentVersion(collection, doc)
  const { movedFrom, redirects } =
    options?.redirectPlan ??
    (await planDocumentRedirects(tx, collection, id, doc, now))
  for (const redirect of redirects) {
    const definition = requireWritableCollection(redirect.collection)
    if (!definition.hooks?.beforeCommit) continue
    const current = await tx.getDocument(redirect.collection, redirect.id)
    const before = current
      ? await upgradeStoredDoc(redirect.collection, redirect.id, current.doc)
      : null
    const after = stampContentVersion(redirect.collection, redirect.doc)
    if (options?.deferGeneratedGuards) {
      options.deferGeneratedGuards.push({
        collection: redirect.collection,
        id: redirect.id,
        before,
        after,
        actor: 'system:redirects',
      })
    } else {
      await runBeforeCommit(definition, {
        before,
        after,
        id: redirect.id,
        actor: 'system:redirects',
        tx,
      })
    }
  }
  await tx.putDocument(
    { collection, id, doc: stamped, updatedAt: now },
    denormalize(collection, id, stamped),
  )
  for (const redirect of redirects) {
    const redirectDoc = stampContentVersion(redirect.collection, redirect.doc)
    const revision =
      (await tx.maxRevision(redirect.collection, redirect.id)) + 1
    const final: Doc = { ...redirectDoc, _revision: revision, _updatedAt: now }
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
  for (const event of commitEvents(before, after)) {
    emitCmsEvent(event, {
      collection,
      id,
      actor,
      doc: after,
      previous: before,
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
