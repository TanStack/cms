/**
 * The migrated content model — the schema half of the EmDash → TanStack CMS
 * port. Each collection/field here is the hand-mapped equivalent of an EmDash
 * collection in ../emdash-before/seed/seed.json. See MIGRATION.md for the
 * field-by-field conversion map.
 *
 * EmDash field type → core field type:
 *   string         → text
 *   text           → textarea
 *   image          → image            (media $media.url → URL string)
 *   portableText   → textarea (markdown) for a flat field (e.g. posts.body),
 *                  → richText block (markdown) inside a `blocks` field (pages)
 *   status         → boolean `published` (status === 'published')
 *
 * The data half (EmDash entries, Portable Text → markdown) is generated into
 * ./seed-data.ts by scripts/migrate-emdash.mjs reading the EmDash seed.json.
 */
import { defineCms } from '@tanstack/cms-core'
import type { BlockType, Collection } from '@tanstack/cms-core'
import { seedDocuments } from './seed-data'

// A migrated EmDash blog body is Markdown, so the page palette needs only the
// `richText` block (the core renderer already handles it). Add more block types
// (+ a renderer case) only to decompose bodies into something richer.
const blockTypes: Array<BlockType> = [
  {
    type: 'richText',
    label: 'Rich text',
    fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'textarea' }],
  },
]

const collections: Record<string, Collection> = {
  // from emdash-before: the `pages` collection (portableText → blocks)
  page: {
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'slug', label: 'Slug', type: 'text' },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  },
  // from emdash-before: the `posts` collection (featured_image → hero,
  // portableText body → flat markdown)
  post: {
    name: 'post',
    label: 'Blog posts',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'slug', label: 'Slug', type: 'text' },
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'excerpt', label: 'Excerpt', type: 'textarea' },
      { name: 'body', label: 'Body', type: 'textarea' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  },
}

export const cms = defineCms({
  collections,
  blockTypes,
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
