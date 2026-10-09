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
import type { CollectionAccess, FieldAccess } from './lib/access'
import type { StorageAdapter } from './storage/types'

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
  | 'slug'
  | 'email'
  | 'url'
  | 'color'
  | 'richtext'
  | 'group'
  | 'array'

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
  /** Sub-fields for `group` (one nested object) and `array` (a list of nested objects) fields. */
  fields?: Array<Field>
  /** Restrict who can see / change this field in the admin and API. */
  access?: FieldAccess
  /** `slug` fields: the field to generate from when empty (default: the collection's `titleField`). */
  from?: string
  /** Lower bound: the value for `number`, the length for text, the item count for lists. */
  min?: number
  /** Upper bound, with the same meaning as `min`. */
  max?: number
  /** Reject a value that another document in the collection already has. */
  unique?: boolean
  /** Create a database index on this top-level field for fast filtering and sorting. */
  index?: boolean
  /**
   * Extra validation, run on the server before every save: any Standard
   * Schema (zod, valibot, arktype…), or a function returning an error message
   * (or nothing when the value is fine).
   */
  validate?: FieldValidator
}

type MaybePromise<T> = T | Promise<T>

/** The subset of the Standard Schema v1 interface the engine uses. */
export interface StandardSchemaV1Like {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: string
    readonly validate: (value: unknown) => MaybePromise<
      | { readonly value: unknown; readonly issues?: undefined }
      | {
          readonly issues: ReadonlyArray<{
            readonly message: string
            readonly path?: ReadonlyArray<PropertyKey | { key: PropertyKey }>
          }>
        }
    >
  }
}

export type FieldValidatorFn = (
  value: JsonValue | undefined,
  ctx: { doc: Doc; id: string; collection: string },
) => MaybePromise<string | true | null | undefined | void>

export type FieldValidator = StandardSchemaV1Like | FieldValidatorFn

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

/**
 * Collection lifecycle hooks. Every hook may be async; the engine awaits it.
 * Throwing from a `before*` hook aborts the write.
 */
export interface CollectionHooks {
  /** Before field validation; may return a transformed doc. */
  beforeValidate?: (args: {
    doc: Doc
    id: string
    operation: 'create' | 'update'
    actor: string
  }) => MaybePromise<Doc | void>
  beforeChange?: (args: {
    doc: Doc
    id: string
    operation: 'create' | 'update'
    actor: string
  }) => MaybePromise<Doc | void>
  afterChange?: (args: {
    doc: Doc
    id: string
    operation: 'create' | 'update'
    actor: string
  }) => MaybePromise<void>
  afterRead?: (args: { doc: Doc; id: string }) => MaybePromise<Doc | void>
  beforeDelete?: (args: { id: string; actor: string }) => MaybePromise<void>
  afterDelete?: (args: { id: string; actor: string }) => MaybePromise<void>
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
  /**
   * If true, documents in this collection are read-only (cannot be created,
   * updated, staged, or deleted). Automatically true when backed by a
   * read-only storage adapter such as `markdownStorage()`.
   */
  readOnly?: boolean
  /**
   * Optional per-collection storage adapter (e.g. `markdownStorage({ dir })`).
   * Overrides the global `defineCms({ storage })` for this collection.
   */
  storage?: StorageAdapter
  /** Optional lifecycle hooks triggered on document operations. */
  hooks?: CollectionHooks
  /** Narrow read / write / publish / delete for this collection by role. */
  access?: CollectionAccess
  /**
   * Public URL path of a document (e.g. `(doc, id) => \`/post/${id}\``), or
   * null when it has no page. Used by the sitemap; collections without it
   * are left out.
   */
  path?: (doc: Doc, id: string) => string | null
  /** Admin list-view defaults. */
  admin?: CollectionAdmin
  fields: Array<Field>
}

export interface CollectionAdmin {
  /**
   * Field names shown as extra columns in the admin list (after the title).
   * Editors can toggle columns; this is the default set.
   */
  columns?: Array<string>
  /** Initial list sort. Defaults to most recently updated first. */
  defaultSort?: { field: string; dir?: 'asc' | 'desc' }
}

export interface SystemMetadata {
  published?: boolean
  slug?: string
  publishAt?: string
  unpublishAt?: string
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

type InferFields<TFields> =
  TFields extends ReadonlyArray<Field>
    ? { [F in TFields[number] as F['name']]: InferFieldValue<F> }
    : Record<string, JsonValue>

export type InferFieldValue<TField extends Field> = TField['type'] extends
  | 'text'
  | 'textarea'
  | 'markdown'
  | 'richtext'
  | 'slug'
  | 'email'
  | 'url'
  | 'color'
  | 'image'
  | 'date'
  | 'datetime'
  ? string
  : TField['type'] extends 'group'
    ? InferFields<TField['fields']>
    : TField['type'] extends 'array'
      ? Array<InferFields<TField['fields']>>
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

/**
 * Whether a collection is read-only (via `collection.readOnly`, a read-only
 * per-collection `collection.storage`, or a read-only global `defineCms({ storage })`).
 */
export function isCollectionReadOnly(
  collection:
    | {
        name?: string
        readOnly?: boolean
        storage?: { readOnly?: boolean }
      }
    | string
    | undefined,
): boolean {
  let col = typeof collection === 'string' ? undefined : collection
  let globalReadOnly = false
  try {
    const cfg = getCmsConfig()
    if (typeof collection === 'string') {
      col = cfg.collections[collection]
    }
    globalReadOnly = Boolean(cfg.storage?.readOnly)
  } catch {
    // config not registered
  }
  if (!col) return globalReadOnly
  if (col.readOnly === true) return true
  if (col.storage) return Boolean(col.storage.readOnly)
  return globalReadOnly
}

function describeField(base: string, field: Field): string {
  return field.description ? `${base} — ${field.description}` : base
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function isUrl(v: string): boolean {
  if (v.startsWith('/')) return !v.startsWith('//')
  try {
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(new URL(v).protocol)
  } catch {
    return false
  }
}

const FORMATS: Partial<
  Record<
    FieldType,
    { check: (v: string) => boolean; message: string; hint: string }
  >
> = {
  slug: {
    check: (v) => SLUG_RE.test(v),
    message: 'Use lowercase letters, numbers, and single hyphens',
    hint: 'lowercase-kebab-case',
  },
  email: {
    check: (v) => EMAIL_RE.test(v),
    message: 'Enter a valid email address',
    hint: 'email address',
  },
  url: {
    check: isUrl,
    message: 'Enter an http(s) URL or a path starting with /',
    hint: 'URL or /path',
  },
  color: {
    check: (v) => COLOR_RE.test(v),
    message: 'Enter a hex color like #1d4ed8',
    hint: 'hex color',
  },
}

/** Lowercase kebab-case for URLs: `"Héllo, World!"` → `"hello-world"`. */
export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96)
    .replace(/-+$/, '')
}

/**
 * A string schema enforcing `required` (non-empty), `min`/`max` length, and an
 * optional format. Empty optional values are always accepted.
 */
function stringRules(
  field: Field,
  format?: { check: (v: string) => boolean; message: string },
) {
  return z.string().superRefine((v, ctx) => {
    if (v === '') {
      if (field.required === true) {
        ctx.addIssue({ code: 'custom', message: `${field.label} is required` })
      }
      return
    }
    const len = [...v].length
    if (field.min !== undefined && len < field.min) {
      ctx.addIssue({
        code: 'custom',
        message: `Must be at least ${field.min} characters`,
      })
    }
    if (field.max !== undefined && len > field.max) {
      ctx.addIssue({
        code: 'custom',
        message: `Must be at most ${field.max} characters`,
      })
    }
    if (format && !format.check(v)) {
      ctx.addIssue({ code: 'custom', message: format.message })
    }
  })
}

function countRules<T extends z.ZodArray<z.ZodTypeAny>>(
  field: Field,
  schema: T,
): T {
  let out = schema
  if (field.min !== undefined) out = out.min(field.min) as T
  if (field.max !== undefined) out = out.max(field.max) as T
  return out
}

function fieldsShape(fields: ReadonlyArray<Field>) {
  const shape: Record<string, z.ZodTypeAny> = {}
  for (const f of fields) shape[f.name] = fieldZod(f)
  return shape
}

function fieldZod(field: Field): z.ZodTypeAny {
  const isOptionalScalar =
    field.required === false || field.defaultValue !== undefined

  switch (field.type) {
    case 'number': {
      let num = z.number()
      if (field.min !== undefined) num = num.min(field.min)
      if (field.max !== undefined) num = num.max(field.max)
      const schema = isOptionalScalar
        ? num.optional().default(Number(fieldDefault(field)))
        : num
      return schema.describe(describeField(field.label, field))
    }
    case 'slug':
    case 'email':
    case 'url':
    case 'color': {
      const format = FORMATS[field.type]
      const base = stringRules(field, format)
      const schema =
        field.required === true
          ? base
          : base.optional().default(String(fieldDefault(field)))
      return schema.describe(
        describeField(`${field.label} (${format?.hint ?? field.type})`, field),
      )
    }
    case 'group': {
      const obj = z.object(fieldsShape(field.fields ?? []))
      const schema =
        field.required === true
          ? obj
          : obj.optional().default(fieldDefault(field) as never)
      return schema.describe(describeField(field.label, field))
    }
    case 'array': {
      const arr = countRules(
        field,
        z.array(z.object(fieldsShape(field.fields ?? []))),
      )
      return arr
        .optional()
        .default([])
        .describe(describeField(`${field.label} (list)`, field))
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
    case 'markdown':
    case 'richtext': {
      const base = stringRules(field)
      const schema = isOptionalScalar
        ? base.optional().default(String(fieldDefault(field)))
        : base
      return schema.describe(
        describeField(
          field.type === 'richtext' || field.type === 'markdown'
            ? `${field.label} (Markdown)`
            : field.label,
          field,
        ),
      )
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
      return countRules(field, z.array(itemSchema))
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
        return countRules(field, z.array(z.string()))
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
  return z.object({ _type: z.literal(bt.type), ...fieldsShape(bt.fields) })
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
    case 'richtext':
    case 'slug':
    case 'email':
    case 'url':
    case 'color':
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
    case 'group':
    case 'array':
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
  unpublishAt: z
    .string()
    .optional()
    .describe(
      'Optional ISO datetime when this document should auto-unpublish.',
    ),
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
  return z.object({
    ...systemMetadataShape,
    ...fieldsShape(collection.fields),
  })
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
    case 'group':
      return emptyFields(field.fields ?? [])
    case 'array':
      return []
    case 'date':
    case 'datetime':
    case 'image':
    case 'text':
    case 'textarea':
    case 'markdown':
    case 'richtext':
    case 'slug':
    case 'email':
    case 'url':
    case 'color':
      return ''
  }
}

function emptyFields(fields: ReadonlyArray<Field>): Doc {
  const doc: Doc = {}
  for (const field of fields) doc[field.name] = fieldDefault(field)
  return doc
}

/** A new item for an `array` field, with its sub-fields defaulted. */
export function emptyArrayItem(field: Field): Doc {
  return emptyFields(field.fields ?? [])
}

/**
 * Fill values derived from other fields: empty `slug` fields are generated
 * from their `from` field (default: the collection's `titleField`).
 */
export function fillDerivedFields<T extends Record<string, unknown>>(
  collection: Collection,
  doc: T,
): T & Record<string, unknown> {
  let out: T & Record<string, unknown> = doc
  for (const field of collection.fields) {
    if (field.type !== 'slug') continue
    const current = doc[field.name]
    if (typeof current === 'string' && current !== '') continue
    const source = doc[field.from ?? collection.titleField]
    if (typeof source !== 'string' || !source.trim()) continue
    out = { ...out, [field.name]: slugify(source) }
  }
  return out
}

export function emptyDoc(collection: Collection): Doc {
  return emptyFields(collection.fields)
}

/** A new block of the given type, with its fields defaulted. */
export function emptyBlock(type: string): Block {
  const bt = blockTypeMap()[type]
  const block: Block = { _type: type }
  if (bt) for (const field of bt.fields) block[field.name] = fieldDefault(field)
  return block
}
