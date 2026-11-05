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
import { defineBlock, defineCms, defineCollection } from '@tanstack/cms-core'
import { seedDocuments } from './seed-data'

// A migrated EmDash blog body is Markdown, so the page palette needs only the
// `richText` block (the UI renderer already handles it). Add more block types
// (+ a renderer) only to decompose bodies into something richer.
const blockTypes = [
  defineBlock({
    type: 'richText',
    label: 'Rich text',
    fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'markdown' }],
  }),
]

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

/**
 * AI models: Claude for text, Gemini ("Nano Banana") for images, each enabled
 * by its API key. Loaded with `import()` on the server only, so the provider
 * SDKs stay out of the browser bundle. Swap in any `@tanstack/ai` adapter.
 */
const ai = {
  textAdapter: async () => {
    if (!process.env.ANTHROPIC_API_KEY) return null
    const { anthropicText } = await import('@tanstack/ai-anthropic')
    return anthropicText('claude-sonnet-4-6')
  },
  imageAdapter: async () => {
    if (!process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY) return null
    const { geminiImage } = await import('@tanstack/ai-gemini')
    return geminiImage('gemini-3.1-flash-image')
  },
}

export const cms = defineCms({
  collections,
  blockTypes,
  ai,
  seed: { documents: seedDocuments },
  // Skin the public site like the EmDash blog it was migrated from: a clean,
  // minimal post index + article, Inter, EmDash's blue brand.
  theme: {
    name: 'My Blog',
    tagline: 'Thoughts on building for the web',
    variant: 'blog',
    footer: '© My Blog — migrated from EmDash to TanStack CMS.',
    fontLinks: [
      'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap',
    ],
    tokens: {
      fg: '#1a1a1a',
      heading: '#1a1a1a',
      muted: '#525252',
      border: '#e5e5e5',
      accent: '#0066cc',
      'accent-soft': '#e6f0fb',
      'font-body': '"Inter", ui-sans-serif, system-ui, sans-serif',
      'page-width': '72rem',
      'content-width': '42rem',
      radius: '0.5rem',
    },
  },
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
