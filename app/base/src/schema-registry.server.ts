import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  emptyDoc,
  getCmsConfig,
  runWithCmsConfig,
  schemaFor,
  canAccessCollection,
} from '@tanstack/cms-core'
import {
  CmsError,
  getStorage,
  resolveStorageAdapter,
} from '@tanstack/cms-core/server'
import type { CmsOpContext, Field } from '@tanstack/cms-core'
import type { StorageOps, StorageAdapter } from '@tanstack/cms-core/storage'
import { collections as templates } from './model'
import {
  SCHEMA_META_KEY,
  cloneDefinition,
  runtimeCollection,
  fieldTypes,
  fieldName,
  publishedField,
  applyFieldDefaults,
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

const fieldInput = z
  .object({
    name: fieldName,
    label: z.string().trim().min(1).max(100),
    type: z.enum(fieldTypes),
    required: z.boolean().optional(),
    defaultValue: z.json().optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    options: z.array(z.string().min(1).max(100)).min(1).max(100).optional(),
    collection: z.string().optional(),
    many: z.boolean().optional(),
  })
  .strict()

function initialRegistry(): SchemaRegistry {
  return {
    format: 1,
    revision: 1,
    draftSequence: 0,
    entries: Object.values(templates).map((c) => {
      const definition = cloneDefinition(c)
      return {
        name: c.name,
        protected: ['shop', 'reports'].includes(c.name),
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
  const adapter = resolveStorageAdapter()
  await adapter.init()
  if (await adapter.getMeta(SCHEMA_META_KEY)) return registryFrom(adapter)
  const storage = await getStorage()
  return storage.transaction(async (tx) => {
    const registry = await registryFrom(tx)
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
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`
  return JSON.stringify(value)
}
function structural(field: Field) {
  const { label: _label, ...rest } = field
  return canonical(rest)
}
function semanticErrors(
  entry: SchemaEntry,
  registry: SchemaRegistry,
): Array<string> {
  const definition = entry.draft!.definition
  const errors: Array<string> = []
  const names = new Set<string>()
  const oldFields = new Map(entry.definition?.fields.map((f) => [f.name, f]))
  for (const field of definition.fields) {
    if (!field || typeof field !== 'object' || typeof field.name !== 'string') {
      errors.push('Each field needs a name, label, and supported type.')
      continue
    }
    if (names.has(field.name)) errors.push(`Duplicate field: ${field.name}.`)
    names.add(field.name)
    const previous = oldFields.get(field.name)
    if (previous) {
      if (structural(previous) !== structural(field))
        errors.push(
          `Changing the type, constraints, or defaults of ${field.name} needs an explicit migration plan.`,
        )
      if (
        typeof field.label !== 'string' ||
        !field.label.trim() ||
        field.label.length > 100
      )
        errors.push(`Field ${field.name} needs a label of 1–100 characters.`)
      continue
    }
    if (
      field.name === 'published' &&
      canonical(field) === canonical(publishedField)
    )
      continue
    const parsed = fieldInput.safeParse(field)
    if (!parsed.success) {
      errors.push(
        `Field ${field.name}: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      )
      continue
    }
    if (
      field.required &&
      field.name !== definition.titleField &&
      field.defaultValue === undefined
    )
      errors.push(
        `Required field ${field.name} needs a valid default for existing and new records.`,
      )
    if (
      field.min !== undefined &&
      field.max !== undefined &&
      field.min > field.max
    )
      errors.push(`Field ${field.name}: minimum exceeds maximum.`)
    if (field.options && !['select', 'multiselect'].includes(field.type))
      errors.push(
        `Field ${field.name}: choices are only supported for select fields.`,
      )
    if (
      ['select', 'multiselect'].includes(field.type) &&
      (!field.options?.length ||
        new Set(field.options).size !== field.options.length)
    )
      errors.push(`Field ${field.name} needs distinct choices.`)
    if (field.type === 'relation') {
      const target = registry.entries.find(
        (e) => e.name === field.collection && e.definition,
      )
      if (!target && field.collection !== definition.name)
        errors.push(
          `Field ${field.name}: relation target must be a published collection.`,
        )
      if (target?.protected)
        errors.push(
          `Field ${field.name}: internal collections cannot be relation targets.`,
        )
      if (
        field.defaultValue !== undefined &&
        canonical(field.defaultValue) !== canonical(field.many ? [] : '')
      )
        errors.push(`Field ${field.name}: relations must start empty.`)
    } else if (field.collection !== undefined || field.many !== undefined) {
      errors.push(
        `Field ${field.name}: relation options require a relation field.`,
      )
    }
    if (field.defaultValue !== undefined) {
      try {
        const result = schemaFor({ ...definition, fields: [field] }).safeParse({
          [field.name]: field.defaultValue,
        })
        if (
          !result.success ||
          canonical(result.data[field.name]) !== canonical(field.defaultValue)
        )
          errors.push(
            `Field ${field.name}: the default does not match its type or constraints.`,
          )
      } catch {
        errors.push(`Field ${field.name}: invalid default.`)
      }
    }
  }
  for (const name of oldFields.keys())
    if (!names.has(name))
      errors.push(
        `Removing or renaming ${name} needs an explicit migration plan.`,
      )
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
  const oldNames = new Set(old?.fields.map((f) => f.name))
  const added = draft.definition.fields.filter((f) => !oldNames.has(f?.name))
  const errors = semanticErrors(entry, registry)
  const changes = added
    .filter((f) => f.name !== 'published')
    .map((f) => `Add ${f.name} (${f.type})`)
  if (old?.label !== draft.definition.label)
    changes.unshift(`Collection label: ${draft.definition.label}`)
  for (const field of draft.definition.fields) {
    const before = old?.fields.find((f) => f.name === field?.name)
    if (before && before.label !== field.label)
      changes.push(`Label ${field.name}: ${field.label}`)
  }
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
            applyFieldDefaults(row.doc, added),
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
          applyFieldDefaults(p.after, added),
        ).success
      )
        errors.push(`Pending record ${p.docId} would fail the proposed schema.`)
    }
  return {
    name: entry.name,
    draftVersion: draft.version,
    baseVersion: entry.version,
    addedFields: added.map((f) => f.name),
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
    const additions = draft.definition.fields.filter(
      (f) => !entry.definition?.fields.some((old) => old.name === f.name),
    )
    for (let offset = 0; ; offset += 200) {
      const page = await tx.queryDocuments({
        collections: [entry.name],
        limit: 200,
        offset,
        sort: { field: 'id' },
      })
      for (const row of page.items) {
        const doc = {
          ...applyFieldDefaults(row.doc, additions),
          _contentVersion: version,
        }
        await tx.putDocument(
          { collection: entry.name, id: row.id, doc, updatedAt: row.updatedAt },
          row,
        )
      }
      if (page.items.length < 200) break
    }
    for (const p of await tx.listPending()) {
      if (p.collection !== entry.name) continue
      await tx.putPending({
        ...p,
        after: {
          ...applyFieldDefaults(p.after, additions),
          _contentVersion: version,
        },
        before: p.before
          ? {
              ...applyFieldDefaults(p.before, additions),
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
export function publishedSchemas(ctx: CmsOpContext): PublishedSchemas {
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
function snapshotStorage(
  adapter: StorageAdapter,
  revision: number,
): StorageAdapter {
  let versions = snapshots.get(adapter)
  if (!versions) {
    versions = new Map()
    snapshots.set(adapter, versions)
  }
  const existing = versions.get(revision)
  if (existing) return existing
  const snapshot: StorageAdapter = {
    ...adapter,
    transaction: (fn) =>
      adapter.transaction(async (tx) => {
        const current = await registryFrom(tx)
        if (current.revision !== revision)
          throw new CmsError(
            'Collection schemas changed during this request. Reload and retry.',
            'CONFLICT',
          )
        return fn(tx)
      }),
  }
  versions.set(revision, snapshot)
  // In-flight requests retain their own snapshot; only keep recent versions.
  if (versions.size > 2) versions.delete(versions.keys().next().value!)
  return snapshot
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
    const collections = Object.fromEntries(
      registry.entries
        .filter((e) => e.definition)
        .map((e) => [e.name, runtimeCollection(e)]),
    )
    return registryContext.run(registry, () =>
      runWithCmsConfig({ ...config, collections, storage }, fn),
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
