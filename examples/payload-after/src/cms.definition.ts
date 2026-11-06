/**
 * The migrated content model — the schema half of the Payload → TanStack CMS
 * port. Each collection/field here is the hand-mapped equivalent of a Payload
 * collection in ../../payload-before/src/collections. See MIGRATION.md for the
 * field-by-field conversion map.
 *
 * Payload field type → core field type:
 *   text            → text             (`required` / `unique` carry over)
 *   textarea        → textarea
 *   checkbox        → boolean          (`defaultValue` carries over)
 *   upload (media)  → image            (stores a media URL string)
 *   richText (Lexical) → richtext      (markdown) for flat fields,
 *                     → richText block (markdown) inside `blocks`
 *   blocks          → blocks
 *   admin.defaultColumns → admin.columns
 *
 * Payload's `access.read: () => true` is the core default (published content
 * is public; drafts need `content.read`), so no `collection.access` is needed.
 *
 * The data half (Payload documents, Lexical → markdown) is generated into
 * ./seed-data.ts by scripts/migrate-from-payload.mjs.
 */
import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

const collections = [
  // from payload-before/src/collections/Pages.ts
  defineCollection({
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    imageField: 'hero',
    path: (doc, id) => (doc.slug === '/' ? '/' : `/p/${id}`),
    admin: { columns: ['slug', 'published'] },
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      {
        name: 'slug',
        label: 'Slug',
        type: 'text',
        required: true,
        unique: true,
        description: 'URL-safe path, e.g. /about',
      },
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      {
        name: 'published',
        label: 'Published',
        type: 'boolean',
        defaultValue: false,
      },
    ],
  }),
  // from payload-before/src/collections/Posts.ts
  defineCollection({
    name: 'post',
    label: 'Blog posts',
    titleField: 'title',
    summaryField: 'excerpt',
    bylineField: 'author',
    bodyField: 'body',
    schemaType: 'BlogPosting',
    path: (_doc, id) => `/post/${id}`,
    admin: { columns: ['author', 'published'] },
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'author', label: 'Author', type: 'text' },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
      { name: 'body', label: 'Body', type: 'richtext' },
      {
        name: 'published',
        label: 'Published',
        type: 'boolean',
        defaultValue: false,
      },
    ],
  }),
]

export const definition = defineCmsDefinition({
  admin: { basePath: '/admin' },
  collections,
})
