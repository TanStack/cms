/** Serializable field descriptors and additive migrations for runtime schemas. */
import { z } from 'zod'
import { emptyDoc, schemaFor } from './schema'
import type { Doc, Field, FieldOption, JsonValue } from './schema'

export const dataFieldTypes = [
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
  'group',
  'array',
] as const
export const DATA_FIELD_MAX_DEPTH = 6
export const DATA_FIELD_MAX_COUNT = 200
export interface DataField {
  name: string
  label: string
  type: (typeof dataFieldTypes)[number]
  required?: boolean
  defaultValue?: JsonValue
  description?: string
  min?: number
  max?: number
  options?: ReadonlyArray<FieldOption>
  collection?: string
  many?: boolean
  fields?: Array<DataField>
}
const unsafeNames = new Set(Object.getOwnPropertyNames(Object.prototype))
const name = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
  .refine((value) => !unsafeNames.has(value), 'This field name is reserved.')
const option = z.union([
  z.string().min(1).max(100),
  z
    .object({
      value: z.string().min(1).max(100),
      label: z.string().min(1).max(100),
    })
    .strict(),
])
function bounds(value: unknown, ctx: z.RefinementCtx, depth = 1) {
  const queue = [{ value, depth }]
  let count = 0
  while (queue.length) {
    const node = queue.pop()
    if (!node) break
    if (
      (node.depth > 0 && ++count > DATA_FIELD_MAX_COUNT) ||
      node.depth > DATA_FIELD_MAX_DEPTH
    ) {
      ctx.addIssue({
        code: 'custom',
        message: `Field definitions support up to ${DATA_FIELD_MAX_DEPTH} levels and ${DATA_FIELD_MAX_COUNT} fields.`,
      })
      return
    }
    const children = (node.value as { fields?: unknown } | null)?.fields
    if (Array.isArray(children))
      for (const child of children)
        queue.push({ value: child, depth: node.depth + 1 })
  }
}
const descriptor: z.ZodType<DataField> = z.lazy(() =>
  z
    .object({
      name,
      label: z.string().trim().min(1).max(100),
      type: z.enum(dataFieldTypes),
      required: z.boolean().optional(),
      defaultValue: z.json().optional(),
      description: z.string().max(2000).optional(),
      min: z.number().finite().optional(),
      max: z.number().finite().optional(),
      options: z.array(option).min(1).max(100).optional(),
      collection: name.optional(),
      many: z.boolean().optional(),
      fields: z.array(descriptor).min(1).max(100).optional(),
    })
    .strict()
    .superRefine((field, ctx) => {
      const compound = field.type === 'group' || field.type === 'array'
      if (compound && !field.fields?.length)
        ctx.addIssue({
          code: 'custom',
          path: ['fields'],
          message: 'Objects and arrays need item fields.',
        })
      if (!compound && field.fields)
        ctx.addIssue({
          code: 'custom',
          path: ['fields'],
          message: 'Only objects and arrays have nested fields.',
        })
      const names = field.fields?.map((f) => f.name) ?? []
      if (new Set(names).size !== names.length)
        ctx.addIssue({
          code: 'custom',
          path: ['fields'],
          message: 'Nested field names must be distinct within each object.',
        })
      if (
        field.min !== undefined &&
        field.max !== undefined &&
        field.min > field.max
      )
        ctx.addIssue({ code: 'custom', message: 'Minimum exceeds maximum.' })
      const options =
        field.options?.map((o) => (typeof o === 'string' ? o : o.value)) ?? []
      if (
        ['select', 'multiselect'].includes(field.type) &&
        (!options.length || new Set(options).size !== options.length)
      )
        ctx.addIssue({
          code: 'custom',
          path: ['options'],
          message: 'Select fields need distinct choices.',
        })
      if (!['select', 'multiselect'].includes(field.type) && field.options)
        ctx.addIssue({
          code: 'custom',
          path: ['options'],
          message: 'Choices are only supported for select fields.',
        })
      if (field.type === 'relation' && !field.collection)
        ctx.addIssue({
          code: 'custom',
          path: ['collection'],
          message: 'Relations need a target collection.',
        })
      if (
        field.type !== 'relation' &&
        (field.collection !== undefined || field.many !== undefined)
      )
        ctx.addIssue({
          code: 'custom',
          message: 'Relation options require a relation field.',
        })
      if (
        field.type !== 'number' &&
        (field.min !== undefined || field.max !== undefined)
      ) {
        const sized =
          [
            'text',
            'textarea',
            'markdown',
            'email',
            'url',
            'array',
            'multiselect',
          ].includes(field.type) ||
          (field.type === 'relation' && field.many)
        if (
          !sized ||
          [field.min, field.max].some(
            (n) => n !== undefined && (!Number.isInteger(n) || n < 0),
          )
        )
          ctx.addIssue({
            code: 'custom',
            message:
              'Lengths and item counts must be nonnegative integers on sized fields.',
          })
      }
      if (field.defaultValue !== undefined) {
        const parsed = schemaFor({
          name: 'defaults',
          label: 'Defaults',
          titleField: '',
          fields: [field],
        }).safeParse({ [field.name]: field.defaultValue })
        if (
          !parsed.success ||
          !preservesProvided(field.defaultValue, parsed.data[field.name])
        )
          ctx.addIssue({
            code: 'custom',
            path: ['defaultValue'],
            message:
              'The default does not match its type, fields, or constraints.',
          })
      }
    }),
)
function preservesProvided(value: JsonValue, parsed: unknown): boolean {
  if (Array.isArray(value))
    return (
      Array.isArray(parsed) &&
      value.length === parsed.length &&
      value.every((v, i) => preservesProvided(v, parsed[i]))
    )
  if (value && typeof value === 'object')
    return (
      !!parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      Object.entries(value).every(
        ([k, v]) =>
          Object.hasOwn(parsed, k) && preservesProvided(v, (parsed as Doc)[k]),
      )
    )
  return value === parsed
}
export const dataFieldSchema: z.ZodType<DataField> = z
  .unknown()
  .superRefine(bounds)
  .pipe(descriptor)
export const dataFieldsSchema = z
  .array(z.unknown())
  .min(1)
  .max(100)
  .superRefine((fields, ctx) => {
    bounds({ fields }, ctx, 0)
    const names = fields.map((f) => (f as { name?: string } | null)?.name)
    if (new Set(names).size !== names.length)
      ctx.addIssue({
        code: 'custom',
        message: 'Field names must be distinct within each object.',
      })
  })
  .pipe(z.array(descriptor))

export interface FieldDefinitionChanges {
  additions: Array<{ path: string; field: Field }>
  labels: Array<{ path: string; before: string; after: string }>
  errors: Array<string>
}
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a))
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => equal(v, b[i]))
    )
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(b)
  )
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (k) =>
        Object.hasOwn(b, k) &&
        equal(
          (a as Record<string, unknown>)[k],
          (b as Record<string, unknown>)[k],
        ),
    )
  )
}
/** Validate an additive evolution, recursively through object and array fields. */
export function compareFieldDefinitions(
  before: ReadonlyArray<Field>,
  after: ReadonlyArray<Field>,
): FieldDefinitionChanges {
  const result: FieldDefinitionChanges = {
    additions: [],
    labels: [],
    errors: [],
  }
  function visit(
    old: ReadonlyArray<Field>,
    next: ReadonlyArray<Field>,
    prefix = '',
  ) {
    const names = new Set(next.map((f) => f.name))
    if (names.size !== next.length)
      result.errors.push(`Duplicate field in ${prefix || 'collection'}.`)
    for (const field of old)
      if (!names.has(field.name))
        result.errors.push(
          `Removing or renaming ${prefix}${field.name} needs an explicit migration plan.`,
        )
    for (const field of next) {
      const path = `${prefix}${field.name}`
      const previous = old.find((f) => f.name === field.name)
      if (!previous) {
        result.additions.push({ path, field })
        continue
      }
      const { label: _oldLabel, fields: oldChildren, ...oldShape } = previous
      const { label: _newLabel, fields: nextChildren, ...newShape } = field
      if (!equal(oldShape, newShape))
        result.errors.push(
          `Changing the type, constraints, or defaults of ${path} needs an explicit migration plan.`,
        )
      if (field.label !== previous.label)
        result.labels.push({ path, before: previous.label, after: field.label })
      if (
        (field.type === 'group' || field.type === 'array') &&
        previous.type === field.type
      )
        visit(oldChildren ?? [], nextChildren ?? [], `${path}.`)
    }
  }
  visit(before, after)
  return result
}
const clone = (value: JsonValue): JsonValue =>
  JSON.parse(JSON.stringify(value)) as JsonValue
/** Preserve values/order and fill additive defaults in every existing array item. */
export function applyFieldAdditions(
  doc: Doc,
  before: ReadonlyArray<Field>,
  after: ReadonlyArray<Field>,
): Doc {
  const next = { ...doc }
  for (const field of after) {
    const old = before.find((f) => f.name === field.name)
    if (
      (!old || field.type === 'group' || field.type === 'array') &&
      next[field.name] === undefined
    )
      next[field.name] = clone(
        emptyDoc({
          name: 'defaults',
          label: 'Defaults',
          titleField: '',
          fields: [field],
        })[field.name],
      )
    const value = next[field.name]
    if (
      field.type === 'group' &&
      value &&
      typeof value === 'object' &&
      !Array.isArray(value)
    )
      next[field.name] = applyFieldAdditions(
        value as Doc,
        old?.fields ?? [],
        field.fields ?? [],
      )
    if (field.type === 'array' && Array.isArray(value))
      next[field.name] = value.map((item) =>
        item && typeof item === 'object' && !Array.isArray(item)
          ? applyFieldAdditions(
              item as Doc,
              old?.fields ?? [],
              field.fields ?? [],
            )
          : item,
      )
  }
  return next
}
