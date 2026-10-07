/**
 * Schema-as-code. The field system: collections and block types are described
 * as lists of field descriptors, and everything else is derived from them:
 *   - the Zod schema (form validation + the agent's structured output)
 *   - the admin form + block editor (one input per field, by `type`)
 *   - the public renderer (one component per block type)
 *   - the agent/MCP tool schemas
 *
 * This module is the engine's type system; the actual content model (which
 * collections, which block palette) is injected per-app via `defineCms` and
 * read here through `getCmsConfig()`. A page's body is a `blocks` field: an
 * ordered list of typed blocks. A block type is just a named field-group, so
 * the same machinery that renders a collection form renders a block's fields.
 *
 * ponytail: add a field type with one case in `fieldZod` + one branch in the
 * form renderer; add a block type by appending to an app's `blockTypes` + one
 * case in the renderer. No other wiring.
 */
import { z } from 'zod'
import { getCmsConfig } from './config'

export type FieldType =
  | 'text'
  | 'textarea'
  | 'markdown'
  | 'number'
  | 'boolean'
  | 'image'
  | 'blocks'
  | 'select'
  | 'multiselect'
  | 'relation'
  | 'date'
  | 'datetime'
  | 'json'

export type FieldOption = string | { value: string; label: string }

export interface NormalizedFieldOption {
  value: string
  label: string
}

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | { [key: string]: JsonValue }
  | Array<JsonValue>

export interface Field {
  name: string
  label: string
  type: FieldType
  /** Allowed options for `select` and `multiselect` fields. */
  options?: ReadonlyArray<FieldOption>
  /** Target collection name for `relation` fields. */
  collection?: string
  /** If true on a `relation` field, stores an array of target document IDs. */
  many?: boolean
  /** Whether the field is required. When explicitly `false`, scalar fields become optional with a default. */
  required?: boolean
  /** Explicit default value for new documents/blocks. */
  defaultValue?: JsonValue
  /** Optional description appended to the schema description for forms and AI tools. */
  description?: string
}

export type Block = { _type: string } & { [key: string]: JsonValue }

export type Doc = { [key: string]: JsonValue }

export interface BlockType {
  type: string
  label: string
  fields: Array<Field>
  /** Optional custom React block renderer component. */
  component?: (props: {
    block: Block
    onSelectField?: (fieldName: string) => void
  }) => unknown
}

export interface CollectionHooks {
  beforeChange?: (args: {
    doc: Doc
    id: string
    operation: 'create' | 'update'
    actor: string
  }) => Doc | void
  afterChange?: (args: {
    doc: Doc
    id: string
    operation: 'create' | 'update'
    actor: string
  }) => void
  afterRead?: (args: { doc: Doc; id: string }) => Doc | void
  beforeDelete?: (args: { id: string; actor: string }) => void
}

export interface Collection {
  name: string
  label: string
  /** Field used as the row title in lists. */
  titleField: string
  /** Optional field name used for URL slugs (falls back to a field named `slug`). */
  slugField?: string
  /** Optional field name used for the block array body (falls back to the first `blocks` field). */
  blocksField?: string
  /** Optional field name used for the featured image (falls back to the first `image` field). */
  imageField?: string
  /** If true, this collection represents a single global document. */
  isSingleton?: boolean
  /** Optional lifecycle hooks triggered on document operations. */
  hooks?: CollectionHooks
  fields: Array<Field>
}

export interface SystemMetadata {
  published?: boolean
  slug?: string
  publishAt?: string
  locale?: string
  translationOf?: string
  translations?: Record<string, string>
  _revision?: number
  _updatedAt?: string
}

type InferSelectOption<TOpt> = TOpt extends string
  ? TOpt
  : TOpt extends { readonly value: infer V extends string }
    ? V
    : string

export type InferFieldValue<TField extends Field> = TField['type'] extends
  | 'text'
  | 'textarea'
  | 'markdown'
  | 'image'
  | 'date'
  | 'datetime'
  ? string
  : TField['type'] extends 'select'
    ? TField['options'] extends ReadonlyArray<infer TOpt>
      ? [InferSelectOption<TOpt>] extends [never]
        ? string
        : InferSelectOption<TOpt>
      : string
    : TField['type'] extends 'number'
      ? number
      : TField['type'] extends 'boolean'
        ? boolean
        : TField['type'] extends 'multiselect'
          ? Array<string>
          : TField['type'] extends 'relation'
            ? TField['many'] extends true
              ? Array<string>
              : string
            : TField['type'] extends 'blocks'
              ? Array<Block>
              : TField['type'] extends 'json'
                ? JsonValue
                : JsonValue

export type InferDoc<TCollection extends Collection> = {
  [F in TCollection['fields'][number] as F['name']]: InferFieldValue<F>
} & SystemMetadata

export type InferBlock<TBlock extends BlockType> = {
  _type: TBlock['type']
} & {
  [F in TBlock['fields'][number] as F['name']]: InferFieldValue<F>
}

/**
 * Type-safe identity helper for defining a collection with literal field names,
 * types, and options preserved for `InferDoc<typeof myCollection>`.
 */
export function defineCollection<const TCollection extends Collection>(
  collection: TCollection,
): TCollection {
  return collection
}

/**
 * Type-safe identity helper for defining a block type with literal `_type`,
 * field names, and options preserved for `InferBlock<typeof myBlock>`.
 */
export function defineBlock<const TBlock extends BlockType>(
  block: TBlock,
): TBlock {
  return block
}

/** Return the block-array field name for a collection, if one exists. */
export function getBlocksField(collection: Collection): string | undefined {
  return (
    collection.blocksField ??
    collection.fields.find((f) => f.type === 'blocks')?.name
  )
}

/** Return the primary image field name for a collection, if one exists. */
export function getImageField(collection: Collection): string | undefined {
  return (
    collection.imageField ??
    collection.fields.find((f) => f.type === 'image')?.name
  )
}

/** Return the slug field name for a collection, if one exists. */
export function getSlugField(collection: Collection): string | undefined {
  return (
    collection.slugField ??
    collection.fields.find((f) => f.name === 'slug')?.name
  )
}

/** Normalize a field's `options` array into `{ value, label }` pairs. */
export function normalizeFieldOptions(
  options?: ReadonlyArray<FieldOption>,
): Array<NormalizedFieldOption> {
  if (!options) return []
  return options.map((opt) =>
    typeof opt === 'string' ? { value: opt, label: opt } : opt,
  )
}

/** The app's block palette (from `defineCms`). */
export function blockTypes(): Array<BlockType> {
  return getCmsConfig().blockTypes
}

/** The block palette as a `_type` → BlockType lookup. */
export function blockTypeMap(): Record<string, BlockType> {
  return Object.fromEntries(blockTypes().map((b) => [b.type, b]))
}

/** The app's collections (from `defineCms`). */
export function collections(): Record<string, Collection> {
  return getCmsConfig().collections
}

function describeField(base: string, field: Field): string {
  return field.description ? `${base} — ${field.description}` : base
}

function fieldZod(field: Field): z.ZodTypeAny {
  const isOptionalScalar =
    field.required === false || field.defaultValue !== undefined

  switch (field.type) {
    case 'number': {
      const schema = isOptionalScalar
        ? z
            .number()
            .optional()
            .default(Number(fieldDefault(field)))
        : z.number()
      return schema.describe(describeField(field.label, field))
    }
    case 'boolean': {
      const schema = isOptionalScalar
        ? z
            .boolean()
            .optional()
            .default(Boolean(fieldDefault(field)))
        : z.boolean()
      return schema.describe(describeField(field.label, field))
    }
    case 'text':
    case 'textarea':
    case 'markdown': {
      const schema = isOptionalScalar
        ? z
            .string()
            .optional()
            .default(String(fieldDefault(field)))
        : z.string()
      return schema.describe(describeField(field.label, field))
    }
    case 'image': {
      const schema =
        field.required === true
          ? z.string().min(1)
          : z
              .string()
              .optional()
              .default(String(fieldDefault(field)))
      return schema.describe(describeField(`${field.label} (image URL)`, field))
    }
    case 'date': {
      const schema =
        field.required === true
          ? z.string().min(1)
          : z
              .string()
              .optional()
              .default(String(fieldDefault(field)))
      return schema.describe(
        describeField(`${field.label} (ISO date YYYY-MM-DD)`, field),
      )
    }
    case 'datetime': {
      const schema =
        field.required === true
          ? z.string().min(1)
          : z
              .string()
              .optional()
              .default(String(fieldDefault(field)))
      return schema.describe(
        describeField(`${field.label} (ISO datetime)`, field),
      )
    }
    case 'select': {
      const opts = normalizeFieldOptions(field.options).map((o) => o.value)
      const def = String(fieldDefault(field))
      if (opts.length > 0) {
        if (field.required === true) {
          return z
            .enum(opts as [string, ...Array<string>])
            .describe(
              describeField(`${field.label} (${opts.join(' | ')})`, field),
            )
        }
        const allowed = opts.includes('') ? opts : ['', ...opts]
        return z
          .enum(allowed as [string, ...Array<string>])
          .optional()
          .default(def)
          .describe(
            describeField(`${field.label} (${opts.join(' | ')})`, field),
          )
      }
      return (
        field.required === true
          ? z.string().min(1)
          : z.string().optional().default(def)
      ).describe(describeField(field.label, field))
    }
    case 'multiselect': {
      const opts = normalizeFieldOptions(field.options).map((o) => o.value)
      const itemSchema =
        opts.length > 0
          ? z.enum(opts as [string, ...Array<string>])
          : z.string()
      const def = fieldDefault(field)
      return z
        .array(itemSchema)
        .optional()
        .default(Array.isArray(def) ? (def as Array<string>) : [])
        .describe(
          describeField(
            opts.length > 0
              ? `${field.label} (values from: ${opts.join(', ')})`
              : field.label,
            field,
          ),
        )
    }
    case 'relation': {
      const target = field.collection ?? 'document'
      if (field.many) {
        const def = fieldDefault(field)
        return z
          .array(z.string())
          .optional()
          .default(Array.isArray(def) ? (def as Array<string>) : [])
          .describe(
            describeField(
              `${field.label} (IDs of related ${target} documents)`,
              field,
            ),
          )
      }
      const schema =
        field.required === true
          ? z.string().min(1)
          : z
              .string()
              .optional()
              .default(String(fieldDefault(field)))
      return schema.describe(
        describeField(
          `${field.label} (ID of related ${target} document)`,
          field,
        ),
      )
    }
    case 'json': {
      const base = z.union([
        z.record(z.string(), z.unknown()),
        z.array(z.unknown()),
        z.string(),
        z.number(),
        z.boolean(),
        z.null(),
      ])
      const schema =
        field.required === true
          ? base
          : base.optional().default(fieldDefault(field))
      return schema.describe(describeField(field.label, field))
    }
    case 'blocks':
      return blocksSchema().describe(describeField(field.label, field))
  }
}

function blockZod(bt: BlockType) {
  const shape: Record<string, z.ZodTypeAny> = { _type: z.literal(bt.type) }
  for (const field of bt.fields) shape[field.name] = fieldZod(field)
  return z.object(shape)
}

/** `z.array(discriminatedUnion)` over every block type, keyed on `_type`. */
export function blocksSchema() {
  const variants = blockTypes().map(blockZod)
  if (variants.length === 0) {
    return z.array(z.object({ _type: z.string() }).passthrough())
  }
  return z.array(
    z.discriminatedUnion(
      '_type',
      // oxlint-disable-next-line eslint-js/no-restricted-syntax -- Zod v4 discriminatedUnion tuple signature requires cast from dynamic array
      variants as unknown as [
        z.ZodObject<any>,
        z.ZodObject<any>,
        ...Array<z.ZodObject<any>>,
      ],
    ),
  )
}

/**
 * A union-free schema for AI structured output: one flat object with a `_type`
 * enum and every block field made optional. Anthropic's structured output
 * rejects `oneOf` (what a discriminated union emits), so the model fills this
 * flat shape and `normalizeBlocks` reshapes it back into proper typed blocks.
 */
export function aiBlocksSchema() {
  const palette = blockTypes()
  if (palette.length === 0) {
    return z.array(z.object({ _type: z.string() }))
  }
  const types = palette.map((b) => b.type) as [string, ...Array<string>]
  const fieldsByName = new Map<string, Array<Field>>()
  for (const bt of palette) {
    for (const f of bt.fields) {
      const list = fieldsByName.get(f.name) ?? []
      list.push(f)
      fieldsByName.set(f.name, list)
    }
  }
  const shape: Record<string, z.ZodTypeAny> = { _type: z.enum(types) }
  for (const [name, fields] of fieldsByName) {
    const byType = new Map<string, Array<Field>>()
    for (const f of fields) {
      const key =
        f.type === 'relation'
          ? f.many
            ? 'relation:many'
            : 'relation:one'
          : f.type
      const group = byType.get(key) ?? []
      group.push(f)
      byType.set(key, group)
    }

    const typeSchemas: Array<z.ZodTypeAny> = []
    for (const [, groupFields] of byType) {
      const first = groupFields[0]
      if (!first) continue
      if (first.type === 'select' || first.type === 'multiselect') {
        const seen = new Set<string>()
        const mergedOptions: Array<NormalizedFieldOption> = []
        for (const gf of groupFields) {
          for (const opt of normalizeFieldOptions(gf.options)) {
            if (!seen.has(opt.value)) {
              seen.add(opt.value)
              mergedOptions.push(opt)
            }
          }
        }
        typeSchemas.push(
          fieldZod({
            ...first,
            name,
            label: name,
            options: mergedOptions,
          }).optional(),
        )
      } else {
        typeSchemas.push(fieldZod({ ...first, name, label: name }).optional())
      }
    }

    const singleSchema = typeSchemas[0]
    if (typeSchemas.length === 1 && singleSchema) {
      shape[name] = singleSchema
    } else if (typeSchemas.length > 1) {
      shape[name] = z
        .union(
          typeSchemas as [z.ZodTypeAny, z.ZodTypeAny, ...Array<z.ZodTypeAny>],
        )
        .optional()
    }
  }
  return z.array(z.object(shape))
}

function coerceBlockFieldValue(field: Field, rawVal: unknown): JsonValue {
  if (rawVal === undefined || rawVal === null) {
    return fieldDefault(field)
  }
  switch (field.type) {
    case 'select': {
      if (typeof rawVal !== 'string') return fieldDefault(field)
      const opts = normalizeFieldOptions(field.options).map((o) => o.value)
      if (opts.length > 0 && rawVal !== '' && !opts.includes(rawVal)) {
        return fieldDefault(field)
      }
      return rawVal
    }
    case 'multiselect': {
      if (!Array.isArray(rawVal)) return fieldDefault(field)
      const opts = normalizeFieldOptions(field.options).map((o) => o.value)
      const strs = rawVal.map((v) => String(v))
      return opts.length > 0 ? strs.filter((v) => opts.includes(v)) : strs
    }
    case 'number': {
      if (typeof rawVal === 'number' && !Number.isNaN(rawVal)) return rawVal
      if (
        typeof rawVal === 'string' &&
        rawVal.trim() !== '' &&
        !Number.isNaN(Number(rawVal))
      ) {
        return Number(rawVal)
      }
      return fieldDefault(field)
    }
    case 'boolean': {
      if (typeof rawVal === 'boolean') return rawVal
      return fieldDefault(field)
    }
    case 'text':
    case 'textarea':
    case 'markdown':
    case 'image':
    case 'date':
    case 'datetime': {
      if (typeof rawVal === 'string') return rawVal
      if (typeof rawVal === 'number' || typeof rawVal === 'boolean') {
        return String(rawVal)
      }
      return fieldDefault(field)
    }
    case 'relation':
    case 'blocks':
    case 'json':
      return rawVal as JsonValue
  }
}

/** Reshape flat AI output into typed blocks, keeping only each type's fields. */
export function normalizeBlocks(
  raw: Array<Record<string, unknown>>,
): Array<Block> {
  const map = blockTypeMap()
  const out: Array<Block> = []
  for (const r of raw) {
    const bt = map[String(r._type)]
    if (!bt) continue
    const block: Block = { _type: bt.type }
    for (const f of bt.fields) {
      block[f.name] = coerceBlockFieldValue(f, r[f.name])
    }
    out.push(block)
  }
  return out
}

/** System metadata fields supported on every document (publishing, slugs, scheduling, i18n, revisions). */
const systemMetadataShape: Record<string, z.ZodTypeAny> = {
  published: z.boolean().optional(),
  slug: z.string().optional(),
  publishAt: z
    .string()
    .optional()
    .describe('Optional ISO datetime when this document should auto-publish.'),
  locale: z
    .string()
    .optional()
    .describe('BCP-47 locale tag for this document (e.g. "en", "es", "fr").'),
  translationOf: z
    .string()
    .optional()
    .describe('Canonical document ID that this localized document translates.'),
  translations: z
    .record(z.string(), z.string())
    .optional()
    .describe('Map of locale code to translated document ID.'),
  _revision: z.number().optional(),
  _updatedAt: z.string().optional(),
}

/** The Zod schema for a collection, derived from its field list + system metadata. */
export function schemaFor(collection: Collection) {
  const shape: Record<string, z.ZodTypeAny> = { ...systemMetadataShape }
  for (const field of collection.fields) {
    shape[field.name] = fieldZod(field)
  }
  return z.object(shape)
}

/** Schema over only the scalar fields (no blocks) — for AI structured output. */
export function scalarSchemaFor(collection: Collection) {
  const shape: Record<string, z.ZodTypeAny> = {}
  for (const field of collection.fields) {
    if (field.type === 'blocks') continue
    shape[field.name] = fieldZod(field)
  }
  return z.object(shape)
}

function fieldDefault(field: Field): JsonValue {
  if (field.defaultValue !== undefined) {
    return field.defaultValue
  }
  switch (field.type) {
    case 'boolean':
      return false
    case 'number':
      return 0
    case 'blocks':
    case 'multiselect':
      return []
    case 'relation':
      return field.many ? [] : ''
    case 'select': {
      const opts = normalizeFieldOptions(field.options)
      return opts[0]?.value ?? ''
    }
    case 'json':
      return {}
    case 'date':
    case 'datetime':
    case 'image':
    case 'text':
    case 'textarea':
    case 'markdown':
      return ''
  }
}

export function emptyDoc(collection: Collection): Doc {
  const doc: Doc = {}
  for (const field of collection.fields) doc[field.name] = fieldDefault(field)
  return doc
}

/** A new block of the given type, with its fields defaulted. */
export function emptyBlock(type: string): Block {
  const bt = blockTypeMap()[type]
  const block: Block = { _type: type }
  if (bt) for (const field of bt.fields) block[field.name] = fieldDefault(field)
  return block
}
