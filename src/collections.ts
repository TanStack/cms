/**
 * Schema-as-code. Collections are defined once, in TypeScript, as a list of
 * field descriptors. Everything else is derived from this:
 *   - the Zod schema (form validation + the agent's structured-output schema)
 *   - the admin form renderer (one input per field, by `type`)
 *   - the typed document shape
 *
 * This is the POC's proof of the "schema drives the admin" thesis. The real
 * product adds field adapters (rich text, media, relationships); the shape of
 * the definition stays the same.
 *
 * ponytail: four field types cover the demo. Add 'relationship'/'media'/'richtext'
 * when a collection needs them — each is one case in `zodForField` + one branch
 * in the form renderer.
 */
import { z } from 'zod'

export type FieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'boolean'
  | 'image'

export interface Field {
  name: string
  label: string
  type: FieldType
}

export interface Collection {
  name: string
  label: string
  /** Field used as the row title in lists. */
  titleField: string
  fields: Array<Field>
}

export const collections: Record<string, Collection> = {
  page: {
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'slug', label: 'Slug', type: 'text' },
      { name: 'hero', label: 'Hero image', type: 'image' },
      { name: 'body', label: 'Body', type: 'textarea' },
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

function zodForField(field: Field) {
  switch (field.type) {
    case 'number':
      return z.number().describe(field.label)
    case 'boolean':
      return z.boolean().describe(field.label)
    case 'text':
    case 'textarea':
      return z.string().describe(field.label)
    case 'image':
      // Stored as a URL path. Optional so existing docs without the field (and
      // agents that don't set an image) still validate.
      return z
        .string()
        .optional()
        .default('')
        .describe(`${field.label} (image URL)`)
  }
}

/** The Zod schema for a collection, derived from its field list. */
export function schemaFor(collection: Collection) {
  const shape: Record<string, z.ZodTypeAny> = {}
  for (const field of collection.fields) {
    shape[field.name] = zodForField(field)
  }
  return z.object(shape)
}

export type Doc = Record<string, string | number | boolean>

export function emptyDoc(collection: Collection): Doc {
  const doc: Doc = {}
  for (const field of collection.fields) {
    doc[field.name] = field.type === 'boolean' ? false : field.type === 'number' ? 0 : ''
  }
  return doc
}
