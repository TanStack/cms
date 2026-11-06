import {
  defineCmsDefinition,
  defineCollection,
  redirectsCollection,
  seoField,
} from '@tanstack/cms-core/definition'

const collections = [
  defineCollection({
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    imageField: 'hero',
    path: (doc, id) => (doc.slug === '/' ? '/' : `/p/${id}`),
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'slug', label: 'Slug', type: 'text' },
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean' },
      seoField(),
    ],
  }),
  defineCollection({
    name: 'post',
    label: 'Blog posts',
    titleField: 'title',
    summaryField: 'excerpt',
    bylineField: 'author',
    bodyField: 'body',
    dateField: 'publishedDate',
    schemaType: 'BlogPosting',
    path: (_doc, id) => `/post/${id}`,
    admin: { columns: ['author', 'category'] },
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'author', label: 'Author', type: 'text' },
      {
        name: 'category',
        label: 'Category',
        type: 'select',
        options: ['announcement', 'tutorial', 'architecture', 'release'],
      },
      {
        name: 'tags',
        label: 'Tags',
        type: 'multiselect',
        options: ['tanstack', 'sqlite', 'mcp', 'ai', 'migrations'],
      },
      { name: 'publishedDate', label: 'Published date', type: 'date' },
      {
        name: 'relatedPosts',
        label: 'Related posts',
        type: 'relation',
        collection: 'post',
        many: true,
      },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
      { name: 'body', label: 'Body', type: 'markdown' },
      { name: 'published', label: 'Published', type: 'boolean' },
      {
        name: 'featured',
        label: 'Featured on home',
        type: 'boolean',
        description: 'Only editors and admins can feature a post.',
        access: { write: ['admin', 'editor'] },
      },
      {
        name: 'editorNotes',
        label: 'Editor notes',
        type: 'text',
        access: { read: ['admin', 'editor'] },
      },
      seoField(),
    ],
  }),
  // Served by the catch-all createRoutes mounts at /docs/$: the slug nests
  // (`guides/getting-started`), and a published doc that moves leaves a
  // redirect behind.
  defineCollection({
    name: 'docs',
    label: 'Docs',
    titleField: 'title',
    bodyField: 'body',
    publicPrefix: '/docs',
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      {
        name: 'slug',
        label: 'Slug',
        type: 'slug',
        from: 'title',
        nested: true,
      },
      { name: 'body', label: 'Body', type: 'markdown' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  }),
  redirectsCollection(),
]

export const definition = defineCmsDefinition({
  collections,
})
