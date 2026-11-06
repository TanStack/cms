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
import { defineBlock, defineCms, defineCollection } from '@tanstack/cms-core'
import { seedDocuments } from './seed-data'

// Payload `pages.layout` blocks → the core block palette. Field mapping per
// block: Payload `upload` image → core `image`; the richText block's Lexical
// `content` → a `markdown` field. `required` mirrors the Payload block fields.
const blockTypes = [
  defineBlock({
    type: 'hero',
    label: 'Hero',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text', required: true },
      { name: 'subheading', label: 'Subheading', type: 'text' },
      { name: 'image', label: 'Background image', type: 'image' },
    ],
  }),
  defineBlock({
    type: 'richText',
    label: 'Rich text',
    fields: [
      {
        name: 'markdown',
        label: 'Text (markdown)',
        type: 'markdown',
        required: true,
      },
    ],
  }),
  defineBlock({
    type: 'image',
    label: 'Image',
    fields: [
      { name: 'image', label: 'Image', type: 'image', required: true },
      { name: 'caption', label: 'Caption', type: 'text' },
    ],
  }),
  defineBlock({
    type: 'cta',
    label: 'Call to action',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'label', label: 'Button label', type: 'text' },
      { name: 'href', label: 'Button link', type: 'text' },
    ],
  }),
]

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
  admin: { basePath: '/admin' },
  collections,
  blockTypes,
  ai,
  seed: { documents: seedDocuments },
  // Payload ships only an admin panel (no public frontend), so give the public
  // site a clean, minimal, Payload-brand look: near-black on white.
  theme: {
    name: 'Payload Showcase',
    tagline: 'A minimal headless CMS for content creators',
    variant: 'blog',
    footer: '© Payload Showcase — migrated from Payload to TanStack CMS.',
    tokens: {
      fg: '#1a1a1a',
      heading: '#000000',
      muted: '#666666',
      border: '#e5e5e5',
      accent: '#111111',
      'accent-fg': '#ffffff',
      'accent-soft': '#f4f4f5',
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
