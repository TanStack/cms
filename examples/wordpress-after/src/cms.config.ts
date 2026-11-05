/**
 * The migrated content model — the schema half of the WordPress → TanStack CMS
 * port. Each collection/field here is the hand-mapped equivalent of a WordPress
 * post type in ../wordpress-before/export.wxr.xml. See MIGRATION.md for the
 * field-by-field conversion map.
 *
 * WordPress → core field type:
 *   post_title       → title            (text)
 *   post_name (slug) → slug             (text)
 *   featured image   → hero (image)     (_thumbnail_id → attachment URL)
 *   dc:creator       → author (text)    (login resolved to display name)
 *   excerpt          → excerpt (textarea, markdown)
 *   content (HTML / Gutenberg) → body (textarea markdown) for posts,
 *                    → richText block (markdown) inside `blocks` for pages
 *   status=publish   → published:true   (draft → false)
 *   categories/tags  → multiselect      (term nicenames; labels as option labels)
 *   permalinks       → redirect docs    (old /<slug> URL → /post/<id>, /p/<id>)
 *
 * The data half (WXR entries, Gutenberg/HTML → markdown) is generated into
 * ./seed-data.ts by scripts/migrate-wordpress.mjs.
 */
import {
  defineBlock,
  defineCms,
  defineCollection,
  redirectsCollection,
} from '@tanstack/cms-core'
import { seedDocuments } from './seed-data'

// WordPress bodies become Markdown, so the page palette needs only the
// `richText` block (the UI renderer already handles it).
const blockTypes = [
  defineBlock({
    type: 'richText',
    label: 'Rich text',
    fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'markdown' }],
  }),
]

const collections = [
  // from wordpress-before: `page` post type (Gutenberg → blocks)
  defineCollection({
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    path: (_doc, id) => `/p/${id}`,
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'slug', label: 'Slug', type: 'text', unique: true },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  }),
  // from wordpress-before: `post` post type (Gutenberg/classic HTML → markdown)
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
    admin: { columns: ['author', 'categories', 'published'] },
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'slug', label: 'Slug', type: 'text', unique: true },
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'author', label: 'Author', type: 'text' },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
      { name: 'body', label: 'Body', type: 'richtext' },
      {
        name: 'categories',
        label: 'Categories',
        type: 'multiselect',
        options: [
          { value: 'growing', label: 'Growing' },
          { value: 'soil', label: 'Soil' },
        ],
      },
      {
        name: 'tags',
        label: 'Tags',
        type: 'multiselect',
        options: [
          { value: 'beginner', label: 'Beginner' },
          { value: 'tomatoes', label: 'Tomatoes' },
        ],
      },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  }),
  // Old WordPress permalinks (/<post_name>) → the new public URLs. The
  // catch-all route follows these with a 301.
  redirectsCollection(),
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
  // Skin the public site like a classic WordPress (Twenty Twenty-One) blog:
  // cream background, serif headings, muted-brown links, WP footer line.
  theme: {
    name: 'The Garden Path',
    tagline: 'Notes from a small backyard garden',
    variant: 'blog',
    footer: '© The Garden Path. Proudly powered by WordPress.',
    tokens: {
      bg: '#f8f4ec',
      surface: '#ffffff',
      fg: '#28303d',
      heading: '#1a1a1a',
      muted: '#727272',
      border: '#ddd9cf',
      accent: '#6b4423',
      'accent-fg': '#ffffff',
      'accent-soft': '#efe7da',
      'header-bg': '#f8f4ec',
      'font-heading': 'Georgia, "Times New Roman", serif',
      'page-width': '70rem',
      'content-width': '42rem',
      radius: '0.25rem',
    },
  },
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
