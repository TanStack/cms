import { z } from 'zod'
import { emptyDoc, getCmsConfig } from '@tanstack/cms-core'
import type { Collection, Doc, Field } from '@tanstack/cms-core'
import { baseCollection, collections as templateCollections } from './model'

export const SCHEMA_META_KEY = 'base:schema-registry:v1'
export const fieldTypes = [
  'text',
  'textarea',
  'markdown',
  'number',
  'boolean',
  'date',
  'datetime',
  'email',
  'url',
  'select',
  'multiselect',
  'relation',
  'json',
] as const
const reserved = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  'id',
  'published',
  'slug',
  'locale',
  'publishAt',
  'unpublishAt',
  'translationOf',
  'translations',
])
export const schemaName = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,63}$/)
  .refine((name) => !reserved.has(name), 'This name is reserved.')
export const fieldName = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/)
  .refine((name) => !reserved.has(name), 'This field name is reserved.')
export const definitionInput = z
  .object({
    name: schemaName,
    label: z.string().trim().min(1).max(100),
    titleField: fieldName,
    // Existing templates also contain nested fields. Validation only permits
    // supported descriptors on newly added fields, never executable metadata.
    fields: z
      .array(
        z
          .object({
            name: z.string().min(1).max(64),
            label: z.string().min(1).max(100),
            type: z.string().min(1).max(32),
          })
          .catchall(z.json()),
      )
      .min(1)
      .max(100),
  })
  .strict()
export const draftInput = z
  .object({
    definition: definitionInput,
    expectedVersion: z.number().int().min(0),
    expectedDraftVersion: z.number().int().min(0),
  })
  .strict()
export const draftRef = z
  .object({
    name: schemaName,
    draftVersion: z.number().int().min(1),
  })
  .strict()
export interface MetadataField extends Omit<
  Field,
  'fields' | 'access' | 'validate' | 'input'
> {
  fields?: Array<MetadataField>
  access?: { read?: ReadonlyArray<string>; write?: ReadonlyArray<string> }
}
export interface CollectionDefinition {
  name: string
  label: string
  titleField: string
  fields: Array<MetadataField>
}
export interface SchemaRevision {
  version: number
  definition: CollectionDefinition
  actor: string
  at: string
}
export interface SchemaDraft {
  version: number
  baseVersion: number
  definition: CollectionDefinition
  actor: string
  at: string
}
export interface SchemaEntry {
  name: string
  protected: boolean
  version: number
  draftVersion: number
  definition: CollectionDefinition | null
  history: Array<SchemaRevision>
  draft: SchemaDraft | null
}
export interface SchemaRegistry {
  format: 1
  revision: number
  draftSequence: number
  entries: Array<SchemaEntry>
}
export interface PublishedSchemas {
  revision: number
  entries: Array<{
    name: string
    definition: CollectionDefinition | null
    version: number
    history: Array<Pick<SchemaRevision, 'version' | 'definition'>>
  }>
}
export interface SchemaPreview {
  name: string
  draftVersion: number
  baseVersion: number
  addedFields: Array<string>
  changes: Array<string>
  documents: number
  pending: number
  errors: Array<string>
  canPublish: boolean
}
export const publishedField: MetadataField = {
  name: 'published',
  label: 'Published',
  type: 'boolean',
}
export const cloneDefinition = (c: Collection): CollectionDefinition =>
  JSON.parse(
    JSON.stringify({
      name: c.name,
      label: c.label,
      titleField: c.titleField,
      fields: c.fields,
    }),
  ) as CollectionDefinition

/** Deterministic, additive migrations also upgrade old revisions on restore. */
export function runtimeCollection(
  entry: PublishedSchemas['entries'][number],
): Collection {
  const definition = entry.definition!
  const template = (templateCollections as Record<string, Collection>)[
    entry.name
  ]
  return {
    ...(template ??
      baseCollection(
        definition.name,
        definition.label,
        definition.titleField,
        [],
      )),
    ...definition,
    migrations: entry.history.map((revision, i) => {
      const previous = new Set(
        entry.history[i - 1]?.definition.fields.map((f) => f.name) ?? [],
      )
      const additions = revision.definition.fields.filter(
        (f) => !previous.has(f.name),
      )
      return {
        version: revision.version,
        description: `Base schema v${revision.version}`,
        up: (doc) => applyFieldDefaults(doc, additions),
      }
    }),
  }
}

/** Apply declared defaults or the CMS field type's normal empty value. */
export function applyFieldDefaults(doc: Doc, fields: Array<Field>): Doc {
  const defaults = emptyDoc({
    name: 'defaults',
    label: 'Defaults',
    titleField: '',
    fields,
  })
  const next = { ...doc }
  for (const field of fields)
    if (next[field.name] === undefined) next[field.name] = defaults[field.name]
  return next
}

/** Install published descriptors before browser loaders and forms run. */
export function installPublishedSchemas(schemas: PublishedSchemas) {
  getCmsConfig().collections = Object.fromEntries(
    schemas.entries
      .filter((e) => e.definition)
      .map((entry) => [entry.name, runtimeCollection(entry)]),
  )
}
