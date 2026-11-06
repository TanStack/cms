/**
 * The migrated content model — the schema half of the EmDash → TanStack CMS
 * port. Each collection/field here is the hand-mapped equivalent of an EmDash
 * collection in ../emdash-before/seed/seed.json. See MIGRATION.md for the
 * field-by-field conversion map.
 *
 * EmDash field type → core field type:
 *   string (required) → text, required: true
 *   slug           → slug             (kebab-case, unique)
 *   text           → textarea
 *   image          → image            (media $media.url → URL string)
 *   portableText   → richtext (markdown) for a flat field (e.g. posts.body),
 *                  → richText block (markdown) inside a `blocks` field (pages)
 *   status         → boolean `published` (status === 'published')
 *   taxonomies     → multiselect      (term slugs, labels kept as option labels)
 *   bylines        → `author` collection + `authors` relation (many)
 *
 * The data half (EmDash entries, Portable Text → markdown) is generated into
 * ./seed-data.ts by scripts/migrate-emdash.mjs reading the EmDash seed.json.
 */
import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

const collections = [
  // from emdash-before: the `pages` collection (portableText → blocks)
  defineCollection({
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    path: (_doc, id) => `/p/${id}`,
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'slug', label: 'Slug', type: 'slug', unique: true },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  }),
  // from emdash-before: the `posts` collection (featured_image → hero,
  // portableText body → flat markdown, taxonomies → multiselect, bylines →
  // relations to `author`)
  defineCollection({
    name: 'post',
    label: 'Blog posts',
    titleField: 'title',
    imageField: 'hero',
    summaryField: 'excerpt',
    bylineField: 'author',
    bodyField: 'body',
    schemaType: 'BlogPosting',
    path: (_doc, id) => `/post/${id}`,
    admin: { columns: ['categories', 'published'] },
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'slug', label: 'Slug', type: 'slug', unique: true },
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
      { name: 'body', label: 'Body', type: 'richtext' },
      // The public post page shows this credit line; `authors` is the
      // structured version of the same bylines.
      { name: 'author', label: 'Byline', type: 'text' },
      {
        name: 'authors',
        label: 'Authors',
        type: 'relation',
        collection: 'author',
        many: true,
      },
      {
        name: 'categories',
        label: 'Categories',
        type: 'multiselect',
        options: [
          { value: 'development', label: 'Development' },
          { value: 'design', label: 'Design' },
          { value: 'notes', label: 'Notes' },
        ],
      },
      {
        name: 'tags',
        label: 'Tags',
        type: 'multiselect',
        options: [
          { value: 'webdev', label: 'Web Development' },
          { value: 'opinion', label: 'Opinion' },
          { value: 'tools', label: 'Tools' },
          { value: 'creativity', label: 'Creativity' },
        ],
      },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  }),
  // from emdash-before: the site-level `bylines` (credit records)
  defineCollection({
    name: 'author',
    label: 'Authors',
    titleField: 'name',
    fields: [
      { name: 'name', label: 'Display name', type: 'text', required: true },
      { name: 'slug', label: 'Slug', type: 'slug', unique: true },
      { name: 'guest', label: 'Guest contributor', type: 'boolean' },
    ],
  }),
]

export const definition = defineCmsDefinition({
  collections,
})
