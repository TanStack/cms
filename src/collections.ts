/**
 * Schema-as-code. Collections and block types are defined once, in TypeScript,
 * as lists of field descriptors. Everything else is derived from this:
 *   - the Zod schema (form validation + the agent's structured output)
 *   - the admin form + block editor (one input per field, by `type`)
 *   - the public renderer (one component per block type)
 *   - the agent/MCP tool schemas
 *
 * A page's body is a `blocks` field: an ordered list of typed blocks (hero,
 * rich text, image, CTA). A block type is just a named field-group, so the same
 * machinery that renders a collection form renders a block's fields.
 *
 * ponytail: add a field type with one case in `zodForField` + one branch in the
 * form renderer; add a block type by appending to `blockTypes` + one case in the
 * renderer. No other wiring.
 */
import { z } from 'zod'

export type FieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'boolean'
  | 'image'
  | 'blocks'

export interface Field {
  name: string
  label: string
  type: FieldType
}

export interface BlockType {
  type: string
  label: string
  fields: Array<Field>
}

export interface Collection {
  name: string
  label: string
  /** Field used as the row title in lists. */
  titleField: string
  fields: Array<Field>
}

/** The block palette. Each block is a named group of fields. */
export const blockTypes: Array<BlockType> = [
  {
    type: 'hero',
    label: 'Hero',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'subheading', label: 'Subheading', type: 'text' },
      { name: 'image', label: 'Background image', type: 'image' },
    ],
  },
  {
    type: 'richText',
    label: 'Rich text',
    fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'textarea' }],
  },
  {
    type: 'image',
    label: 'Image',
    fields: [
      { name: 'image', label: 'Image', type: 'image' },
      { name: 'caption', label: 'Caption', type: 'text' },
    ],
  },
  {
    type: 'cta',
    label: 'Call to action',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'label', label: 'Button label', type: 'text' },
      { name: 'href', label: 'Button link', type: 'text' },
    ],
  },
]

export const blockTypeMap: Record<string, BlockType> = Object.fromEntries(
  blockTypes.map((b) => [b.type, b]),
)

export const collections: Record<string, Collection> = {
  page: {
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'slug', label: 'Slug', type: 'text' },
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  },
  post: {
    name: 'post',
    label: 'Blog posts',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'author', label: 'Author', type: 'text' },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
      { name: 'body', label: 'Body', type: 'textarea' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  },
}

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | { [key: string]: JsonValue }
  | Array<JsonValue>

export type Block = { _type: string } & { [key: string]: JsonValue }

function fieldZod(field: Field): z.ZodTypeAny {
  switch (field.type) {
    case 'number':
      return z.number().describe(field.label)
    case 'boolean':
      return z.boolean().describe(field.label)
    case 'text':
    case 'textarea':
      return z.string().describe(field.label)
    case 'image':
      return z
        .string()
        .optional()
        .default('')
        .describe(`${field.label} (image URL)`)
    case 'blocks':
      return blocksSchema().describe(field.label)
  }
}

function blockZod(bt: BlockType) {
  const shape: Record<string, z.ZodTypeAny> = { _type: z.literal(bt.type) }
  for (const field of bt.fields) shape[field.name] = fieldZod(field)
  return z.object(shape)
}

/** `z.array(discriminatedUnion)` over every block type, keyed on `_type`. */
export function blocksSchema() {
  const variants = blockTypes.map(blockZod)
  return z.array(
    z.discriminatedUnion(
      '_type',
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
  const types = blockTypes.map((b) => b.type) as [string, ...Array<string>]
  const allFields = new Map<string, FieldType>()
  for (const bt of blockTypes) {
    for (const f of bt.fields) allFields.set(f.name, f.type)
  }
  const shape: Record<string, z.ZodTypeAny> = { _type: z.enum(types) }
  for (const [name, type] of allFields) {
    shape[name] = fieldZod({ name, label: name, type }).optional()
  }
  return z.array(z.object(shape))
}

/** Reshape flat AI output into typed blocks, keeping only each type's fields. */
export function normalizeBlocks(
  raw: Array<Record<string, unknown>>,
): Array<Block> {
  const out: Array<Block> = []
  for (const r of raw) {
    const bt = blockTypeMap[String(r._type)]
    if (!bt) continue
    const block: Block = { _type: bt.type }
    for (const f of bt.fields) {
      block[f.name] = (r[f.name] ?? fieldDefault(f)) as JsonValue
    }
    out.push(block)
  }
  return out
}

/** The Zod schema for a collection, derived from its field list. */
export function schemaFor(collection: Collection) {
  const shape: Record<string, z.ZodTypeAny> = {}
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

export type Doc = { [key: string]: JsonValue }

function fieldDefault(field: Field): JsonValue {
  switch (field.type) {
    case 'boolean':
      return false
    case 'number':
      return 0
    case 'blocks':
      return []
    default:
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
  const bt = blockTypeMap[type]
  const block: Block = { _type: type }
  if (bt) for (const field of bt.fields) block[field.name] = fieldDefault(field)
  return block
}
