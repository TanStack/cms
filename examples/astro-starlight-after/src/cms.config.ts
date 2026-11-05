/**
 * The migrated content model — the schema half of the Astro Starlight →
 * TanStack CMS port. The single Starlight `docs` content collection maps to one
 * core `page` collection (named `page` so the core's public renderer `/p/:id`
 * and on-page agent, both wired to the page-with-blocks convention, work
 * unchanged). See MIGRATION.md for the full conversion map.
 *
 * Starlight frontmatter → core field:
 *   title            → title         (text)
 *   description      → description   (textarea)
 *   (file path)      → slug          (text, e.g. /start/installation)
 *   sidebar.label    → sidebarLabel  (text — the docs sidebar label)
 *   sidebar.order    → sidebarOrder  (number — the docs sidebar order)
 *   draft: true      → published:false
 *   body (Markdown)  → blocks: [{ _type:'richText', markdown }]
 *   (old URL)        → redirect doc  (/start/installation/ → /p/start-installation)
 *
 * The `docs` theme variant builds the sidebar from slug groups +
 * `sidebarOrder`/`sidebarLabel`, so the Starlight nav survives the move.
 *
 * The data half (every docs file, frontmatter + body, MDX flattened) is
 * generated into ./seed-data.ts by scripts/migrate-starlight.mjs.
 */
import {
  defineBlock,
  defineCms,
  defineCollection,
  redirectsCollection,
} from '@tanstack/cms-core'
import { seedDocuments } from './seed-data'

// A docs body is Markdown, so the palette needs only the `richText` block (the
// UI renderer already handles it). Add more block types (+ a renderer) only
// if you decompose bodies into something richer than one Markdown blob.
const blockTypes = [
  defineBlock({
    type: 'richText',
    label: 'Rich text',
    fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'markdown' }],
  }),
]

const collections = [
  // from astro-starlight-before: the `docs` content collection
  defineCollection({
    name: 'page',
    label: 'Docs',
    titleField: 'title',
    summaryField: 'description',
    path: (doc, id) => (doc.slug === '/' ? '/' : `/p/${id}`),
    admin: {
      columns: ['slug', 'sidebarOrder', 'published'],
      defaultSort: { field: 'slug' },
    },
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'description', label: 'Description', type: 'textarea' },
      {
        name: 'slug',
        label: 'Slug',
        type: 'text',
        required: true,
        unique: true,
        description: 'Docs path, e.g. /start/installation',
      },
      { name: 'sidebarLabel', label: 'Sidebar label', type: 'text' },
      { name: 'sidebarOrder', label: 'Sidebar order', type: 'number' },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  }),
  // Starlight URLs (/start/installation/) → /p/<id>, so existing links,
  // bookmarks, and the cross-page links inside the Markdown keep working.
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
  // Skin the public site like the Astro Starlight docs it was migrated from:
  // sidebar nav tree + article, Starlight's blue accent and system font.
  theme: {
    name: 'Acme Docs',
    tagline: 'Documentation for the Acme widget toolkit.',
    variant: 'docs',
    footer: '© Acme — migrated from Astro Starlight to TanStack CMS.',
    tokens: {
      fg: '#353841',
      heading: '#1c2024',
      muted: '#6b7280',
      border: '#e6e8eb',
      accent: '#3b5bff',
      'accent-soft': '#eef2ff',
      'page-width': '78rem',
      'content-width': '45rem',
    },
  },
})

declare module '@tanstack/cms-core' {
  interface Register {
    cms: typeof cms
  }
}
