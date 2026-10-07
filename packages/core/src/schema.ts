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

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | { [key: string]: JsonValue }
  | Array<JsonValue>

export type Block = { _type: string } & { [key: string]: JsonValue }

export type Doc = { [key: string]: JsonValue }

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
  const variants = blockTypes().map(blockZod)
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
  const types = palette.map((b) => b.type) as [string, ...Array<string>]
  const allFields = new Map<string, FieldType>()
  for (const bt of palette) {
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
  const map = blockTypeMap()
  const out: Array<Block> = []
  for (const r of raw) {
    const bt = map[String(r._type)]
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

function fieldDefault(field: Field): JsonValue {
  switch (field.type) {
    case 'boolean':
      return false
    case 'number':
      return 0
    case 'blocks':
      return []
    case 'image':
    case 'text':
    case 'textarea':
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
