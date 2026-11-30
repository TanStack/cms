import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type { z } from 'zod'
import {
  emptyDoc,
  getCmsConfig,
  runWithCmsConfig,
  schemaFor,
  canAccessCollection,
  dataFieldsSchema,
  compareFieldDefinitions,
  applyFieldAdditions,
} from '@tanstack/cms-core'
import {
  CmsError,
  ensureDefaultAdapter,
  getStorage,
  resolveStorageAdapter,
  shareCmsEventScope,
} from '@tanstack/cms-core/server'
import type { CmsOpContext, Field } from '@tanstack/cms-core'
import type { StorageOps, StorageAdapter } from '@tanstack/cms-core/storage'
import { collections as templates } from './model'
import {
  SCHEMA_META_KEY,
  cloneDefinition,
  runtimeCollection,
  fieldName,
  publishedField,
} from './schema-registry'
import type {
  CollectionDefinition,
  SchemaRegistry,
  SchemaEntry,
  SchemaPreview,
  PublishedSchemas,
  draftInput,
  draftRef,
} from './schema-registry'

function initialRegistry(): SchemaRegistry {
  return {
    format: 1,
    revision: 1,
    draftSequence: 0,
    entries: templates.map((c) => {
      const definition = cloneDefinition(c)
      return {
        name: c.name,
        protected: ['shop', 'reports', 'interfaces'].includes(c.name),
        version: 1,
        draftVersion: 0,
        definition,
        draft: null,
        history: [
          {
            version: 1,
            definition,
            actor: 'base.seed',
            at: new Date().toISOString(),
          },
        ],
      }
    }),
  }
}
async function registryFrom(tx: StorageOps): Promise<SchemaRegistry> {
  const raw = await tx.getMeta(SCHEMA_META_KEY)
  if (!raw) return initialRegistry()
  const value = JSON.parse(raw) as SchemaRegistry
  if (value.format !== 1 || !Array.isArray(value.entries))
    throw new CmsError(
      'The schema registry is invalid. Restore it from backup.',
      'INTERNAL',
    )
  return value
}
export async function readRegistry(): Promise<SchemaRegistry> {
  // Open the registry before getStorage can run scheduled publishing, so
  // scheduled documents use the persisted schema even on a cold process.
  // `resolveStorageAdapter()` is synchronous, so the embedded default engine
  // (when an app configures no `storage`) must be constructed first — otherwise
  // it throws "Default storage is not initialized yet" on a cold process.
  await ensureDefaultAdapter()
  const adapter = resolveStorageAdapter()
  await adapter.init()
  if (await adapter.getMeta(SCHEMA_META_KEY)) {
    const registry = await registryFrom(adapter)
    if (registry.entries.some((e) => e.name === 'interfaces')) return registry
  }
  const storage = await getStorage()
  return storage.transaction(async (tx) => {
    const registry = await registryFrom(tx)
    if (!registry.entries.some((e) => e.name === 'interfaces')) {
      registry.entries.push(
        initialRegistry().entries.find((e) => e.name === 'interfaces')!,
      )
      registry.revision++
    }
    await tx.setMeta(SCHEMA_META_KEY, JSON.stringify(registry))
    return registry
  })
}
function admin(ctx: CmsOpContext) {
  if (
    !ctx.session.isAuthenticated ||
    !ctx.session.isAdmin ||
    ctx.session.scope?.collections
  )
    throw new CmsError(
      'Only an administrator can manage collection schemas.',
      'FORBIDDEN',
    )
}
function entryFor(registry: SchemaRegistry, name: string) {
  const entry = registry.entries.find((e) => e.name === name)
  if (!entry) throw new CmsError('Collection schema not found.', 'NOT_FOUND')
  return entry
}
function checkDraft(entry: SchemaEntry, version: number) {
  if (
    !entry.draft ||
    entry.draft.version !== version ||
    entry.draft.baseVersion !== entry.version
  )
    throw new CmsError(
      'This schema draft has changed. Reload it before continuing.',
      'CONFLICT',
    )
  return entry.draft
}
function semanticErrors(
  entry: SchemaEntry,
  registry: SchemaRegistry,
): Array<string> {
  const definition = entry.draft!.definition
  const errors: Array<string> = []
  const parsed = dataFieldsSchema.safeParse(definition.fields)
  if (!parsed.success)
    return parsed.error.issues.map(
      (issue) => `Field ${issue.path.join('.')}: ${issue.message}`,
    )
  const plan = compareFieldDefinitions(
    entry.definition?.fields ?? [],
    definition.fields,
  )
  errors.push(...plan.errors)
  for (const { path, field } of plan.additions) {
    if (
      !path.includes('.') &&
      field.name !== 'published' &&
      !fieldName.safeParse(field.name).success
    )
      errors.push(`Field ${path}: this field name is reserved.`)
    if (
      field.required &&
      !['group', 'array'].includes(field.type) &&
      path !== definition.titleField &&
      field.defaultValue === undefined
    )
      errors.push(
        `Required field ${path} needs a valid default for existing and new records.`,
      )
    function relationTargets(next: Field, prefix: string) {
      if (next.type === 'relation') {
        const target = registry.entries.find(
          (e) => e.name === next.collection && e.definition,
        )
        if (!target && next.collection !== definition.name)
          errors.push(
            `Field ${prefix}: relation target must be a published collection.`,
          )
        if (target?.protected)
          errors.push(
            `Field ${prefix}: internal collections cannot be relation targets.`,
          )
        if (
          next.defaultValue !== undefined &&
          JSON.stringify(next.defaultValue) !==
            JSON.stringify(next.many ? [] : '')
        )
          errors.push(`Field ${prefix}: relations must start empty.`)
      }
      for (const child of next.fields ?? [])
        relationTargets(child, `${prefix}.${child.name}`)
    }
    relationTargets(field, path)
  }
  if (entry.definition && definition.titleField !== entry.definition.titleField)
    errors.push('Changing the title field needs an explicit migration plan.')
  if (
    definition.fields.find((f) => f?.name === definition.titleField)?.type !==
    'text'
  )
    errors.push('Choose a text field as the record title.')
  if (!errors.length) {
    const example = emptyDoc(definition)
    const title = definition.fields.find(
      (f) => f.name === definition.titleField,
    )!
    example[definition.titleField] = 'x'.repeat(Math.max(1, title.min ?? 1))
    if (!schemaFor(definition).safeParse(example).success)
      errors.push(
        'Defaults must form a valid new record when its title is supplied.',
      )
  }
  return errors
}
async function preview(
  tx: StorageOps,
  registry: SchemaRegistry,
  entry: SchemaEntry,
): Promise<SchemaPreview> {
  const draft = entry.draft!
  const old = entry.definition
  const plan = compareFieldDefinitions(
    old?.fields ?? [],
    draft.definition.fields,
  )
  const errors = semanticErrors(entry, registry)
  const changes = plan.additions
    .filter(({ path }) => path !== 'published')
    .map(({ path, field }) => `Add ${path} (${field.type})`)
  if (old?.label !== draft.definition.label)
    changes.unshift(`Collection label: ${draft.definition.label}`)
  for (const { path, before, after } of plan.labels)
    changes.push(`Label ${path}: ${before} → ${after}`)
  let documents = 0
  for (let offset = 0; ; offset += 200) {
    const rows = await tx.queryDocuments({
      collections: [entry.name],
      limit: 200,
      offset,
      sort: { field: 'id' },
    })
    documents += rows.items.length
    if (!errors.length)
      for (const row of rows.items) {
        if (
          !schemaFor(draft.definition).safeParse(
            applyFieldAdditions(
              row.doc,
              old?.fields ?? [],
              draft.definition.fields,
            ),
          ).success
        )
          errors.push(`Record ${row.id} would fail the proposed schema.`)
      }
    if (rows.items.length < 200) break
  }
  const pending = (await tx.listPending()).filter(
    (p) => p.collection === entry.name,
  )
  if (!errors.length)
    for (const p of pending) {
      if (
        p.type !== 'delete' &&
        !schemaFor(draft.definition).safeParse(
          applyFieldAdditions(
            p.after,
            old?.fields ?? [],
            draft.definition.fields,
          ),
        ).success
      )
        errors.push(`Pending record ${p.docId} would fail the proposed schema.`)
    }
  return {
    name: entry.name,
    draftVersion: draft.version,
    baseVersion: entry.version,
    addedFields: plan.additions.map(({ path }) => path),
    changes,
    documents,
    pending: pending.length,
    errors: errors.slice(0, 20),
    canPublish: !errors.length,
  }
}

export async function listSchemas(ctx: CmsOpContext) {
  admin(ctx)
  return readRegistry()
}
export async function saveSchemaDraft(
  data: z.infer<typeof draftInput>,
  ctx: CmsOpContext,
) {
  admin(ctx)
  const storage = await getStorage()
  return storage.transaction(async (tx) => {
    const registry = await registryFrom(tx)
    let entry = registry.entries.find((e) => e.name === data.definition.name)
    if (entry?.protected)
      throw new CmsError(
        'This internal collection schema is protected.',
        'FORBIDDEN',
      )
    if (!entry) {
      if (registry.entries.length >= 100)
        throw new CmsError(
          'This appliance supports up to 100 collections.',
          'BAD_REQUEST',
        )
      entry = {
        name: data.definition.name,
        version: 0,
        draftVersion: 0,
        protected: false,
        definition: null,
        history: [],
        draft: null,
      }
      registry.entries.push(entry)
    }
    if (
      entry.version !== data.expectedVersion ||
      entry.draftVersion !== data.expectedDraftVersion
    )
      throw new CmsError(
        'This collection or draft has changed. Reload before saving.',
        'CONFLICT',
      )
    const definition = JSON.parse(
      JSON.stringify(data.definition),
    ) as CollectionDefinition
    if (!definition.fields.some((f) => f?.name === 'published'))
      definition.fields.push(publishedField)
    if (definition.fields.length > 100)
      throw new CmsError(
        'A collection supports up to 99 user fields.',
        'BAD_REQUEST',
      )
    registry.draftSequence++
    entry.draftVersion = registry.draftSequence
    entry.draft = {
      definition,
      version: entry.draftVersion,
      baseVersion: entry.version,
      actor: ctx.session.user!.id,
      at: new Date().toISOString(),
    }
    await tx.setMeta(SCHEMA_META_KEY, JSON.stringify(registry))
    await tx.insertAudit({
      id: randomUUID(),
      actor: ctx.session.user!.id,
      at: entry.draft.at,
      action: 'base.schema.draft',
      target: entry.name,
    })
    return entry
  })
}
export async function validateSchemaDraft(
  data: z.infer<typeof draftRef>,
  ctx: CmsOpContext,
) {
  admin(ctx)
  return (await getStorage()).transaction(async (tx) => {
    const registry = await registryFrom(tx)
    const entry = entryFor(registry, data.name)
    checkDraft(entry, data.draftVersion)
    return preview(tx, registry, entry)
  })
}
export async function publishSchemaDraft(
  data: z.infer<typeof draftRef>,
  ctx: CmsOpContext,
) {
  admin(ctx)
  const storage = await getStorage()
  if (storage.transactionMode && storage.transactionMode !== 'atomic')
    throw new CmsError(
      'Schema publication requires an atomic storage adapter.',
      'BAD_REQUEST',
    )
  return storage.transaction(async (tx) => {
    const registry = await registryFrom(tx)
    const entry = entryFor(registry, data.name)
    if (entry.protected)
      throw new CmsError(
        'This internal collection schema is protected.',
        'FORBIDDEN',
      )
    const draft = checkDraft(entry, data.draftVersion)
    const result = await preview(tx, registry, entry)
    if (!result.canPublish)
      throw new CmsError(result.errors.join(' '), 'VALIDATION_FAILED')
    const version = entry.version + 1
    const at = new Date().toISOString()
    const beforeFields = entry.definition?.fields ?? []
    for (let offset = 0; ; offset += 200) {
      const page = await tx.queryDocuments({
        collections: [entry.name],
        limit: 200,
        offset,
        sort: { field: 'id' },
      })
      for (const row of page.items) {
        const doc = {
          ...applyFieldAdditions(
            row.doc,
            beforeFields,
            draft.definition.fields,
          ),
          _contentVersion: version,
        }
        await tx.putDocument(
          { collection: entry.name, id: row.id, doc, updatedAt: row.updatedAt },
          // A DocumentIndex only — NOT the whole `row`. `row` is an
          // IndexedDocumentRecord carrying the stale `doc`, which an adapter
          // would persist into its index columns and read back over the
          // migrated doc. Adding a defaulted field never changes these index
          // values, so the old row's are correct; locators are omitted so the
          // adapter leaves the stored ones untouched.
          {
            published: row.published,
            locale: row.locale,
            slug: row.slug,
            title: row.title,
            publishAt: row.publishAt,
            unpublishAt: row.unpublishAt,
            deletedAt: row.deletedAt,
          },
        )
      }
      if (page.items.length < 200) break
    }
    for (const p of await tx.listPending()) {
      if (p.collection !== entry.name) continue
      await tx.putPending({
        ...p,
        after: {
          ...applyFieldAdditions(
            p.after,
            beforeFields,
            draft.definition.fields,
          ),
          _contentVersion: version,
        },
        before: p.before
          ? {
              ...applyFieldAdditions(
                p.before,
                beforeFields,
                draft.definition.fields,
              ),
              _contentVersion: version,
            }
          : null,
      })
    }
    entry.definition = draft.definition
    entry.version = version
    entry.history.push({
      version,
      definition: draft.definition,
      actor: ctx.session.user!.id,
      at,
    })
    entry.draft = null
    registry.revision++
    await tx.setMeta(SCHEMA_META_KEY, JSON.stringify(registry))
    await tx.insertAudit({
      id: randomUUID(),
      actor: ctx.session.user!.id,
      at,
      action: 'base.schema.published',
      target: `${entry.name}@${version}`,
    })
    return { ...result, version, revision: registry.revision }
  })
}
export async function discardSchemaDraft(
  data: z.infer<typeof draftRef>,
  ctx: CmsOpContext,
) {
  admin(ctx)
  return (await getStorage()).transaction(async (tx) => {
    const registry = await registryFrom(tx)
    const entry = entryFor(registry, data.name)
    checkDraft(entry, data.draftVersion)
    entry.draft = null
    if (entry.version === 0)
      registry.entries = registry.entries.filter((e) => e !== entry)
    await tx.setMeta(SCHEMA_META_KEY, JSON.stringify(registry))
    await tx.insertAudit({
      id: randomUUID(),
      actor: ctx.session.user!.id,
      at: new Date().toISOString(),
      action: 'base.schema.discarded',
      target: entry.name,
    })
    return { ok: true }
  })
}
export function publishedSchemas(
  ctx: Pick<CmsOpContext, 'actor' | 'session'>,
): PublishedSchemas {
  const config = getCmsConfig()
  const registry = registryContext.getStore()!
  return {
    revision: registry.revision,
    entries: registry.entries
      .filter(
        (e) =>
          e.definition &&
          canAccessCollection(ctx.session, config.collections[e.name], 'read'),
      )
      .map(({ name, definition, version, history }) => ({
        name,
        definition,
        version,
        history: history.map((item) => ({
          version: item.version,
          definition: item.definition,
        })),
      })),
  }
}

const snapshots = new WeakMap<StorageAdapter, Map<number, StorageAdapter>>()
const underlyingAdapter = new WeakMap<StorageAdapter, StorageAdapter>()
function snapshotStorage(
  adapter: StorageAdapter,
  revision: number,
): StorageAdapter {
  const rootAdapter = underlyingAdapter.get(adapter) ?? adapter
  let versions = snapshots.get(rootAdapter)
  if (!versions) {
    versions = new Map()
    snapshots.set(rootAdapter, versions)
  }
  const existing = versions.get(revision)
  if (existing) return existing
  const snapshot: StorageAdapter = {
    ...rootAdapter,
    transaction: (fn) =>
      rootAdapter.transaction(async (tx) => {
        const current = await registryFrom(tx)
        if (current.revision !== revision)
          throw new CmsError(
            'Collection schemas changed during this request. Reload and retry.',
            'CONFLICT',
          )
        return fn(tx)
      }),
  }
  underlyingAdapter.set(snapshot, rootAdapter)
  versions.set(revision, snapshot)
  // In-flight requests retain their own snapshot; only keep recent versions.
  if (versions.size > 2) versions.delete(versions.keys().next().value!)
  return snapshot
}

export async function publishCollectionBlueprints(
  blueprints: ReadonlyArray<CollectionDefinition>,
  ctx: CmsOpContext,
): Promise<Array<string>> {
  admin(ctx)
  const publishedNames: Array<string> = []
  for (const blueprint of blueprints) {
    const currentRegistry = await readRegistry()
    const existing = currentRegistry.entries.find(
      (e) => e.name === blueprint.name,
    )
    if (existing?.protected) continue

    const mergedFields = [...(existing?.definition?.fields ?? [])]
    for (const f of blueprint.fields) {
      if (!mergedFields.some((ef) => ef.name === f.name)) {
        mergedFields.push(f)
      }
    }

    const definition: CollectionDefinition = {
      name: blueprint.name,
      label: blueprint.label,
      titleField: existing?.definition?.titleField ?? blueprint.titleField,
      fields: mergedFields,
    }

    const drafted = await saveSchemaDraft(
      {
        definition: JSON.parse(JSON.stringify(definition)) as z.infer<
          typeof draftInput
        >['definition'],
        expectedVersion: existing?.version ?? 0,
        expectedDraftVersion: existing?.draftVersion ?? 0,
      },
      ctx,
    )
    await publishSchemaDraft(
      { name: drafted.name, draftVersion: drafted.draftVersion },
      ctx,
    )
    publishedNames.push(drafted.name)

    // Refresh active request config snapshot so subsequent writes see the new revision
    const updatedRegistry = await readRegistry()
    const cfg = getCmsConfig()
    cfg.collections = Object.fromEntries(
      updatedRegistry.entries
        .filter((e) => e.definition)
        .map((e) => [e.name, runtimeCollection(e)]),
    )
    if (cfg.storage) {
      cfg.storage = snapshotStorage(cfg.storage, updatedRegistry.revision)
    }
    const storeCtx = registryContext.getStore()
    if (storeCtx) {
      storeCtx.revision = updatedRegistry.revision
      storeCtx.draftSequence = updatedRegistry.draftSequence
      storeCtx.entries = updatedRegistry.entries
    }
  }
  return publishedNames
}

const registryContext = new AsyncLocalStorage<SchemaRegistry>()
// Base v1 supports one Node process per data volume. Serialize mutation requests
// so schema publication cannot race a content write using the previous schema.
let mutationTail: Promise<unknown> = Promise.resolve()
export async function withSchemaRegistry<T>(
  mutating: boolean,
  fn: () => T | Promise<T>,
): Promise<T> {
  const run = async () => {
    const registry = await readRegistry()
    const config = getCmsConfig()
    const storage = snapshotStorage(resolveStorageAdapter(), registry.revision)
    const collections = registry.entries
      .filter((e) => e.definition)
      .map((e) => runtimeCollection(e))
    return registryContext.run(registry, () =>
      runWithCmsConfig(
        shareCmsEventScope({ ...config, collections, storage }, config),
        fn,
      ),
    )
  }
  if (!mutating) return run()
  const result = mutationTail.then(run, run)
  mutationTail = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}
