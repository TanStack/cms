/**
 * The migrated content model — the schema half of the Payload → TanStack CMS
 * port. Each collection/field here is the hand-mapped equivalent of a Payload
 * collection in ../../payload-before/src/collections. See MIGRATION.md for the
 * field-by-field conversion map.
 *
 * Payload field type → core field type:
 *   text            → text
 *   textarea        → textarea
 *   checkbox        → boolean
 *   upload (media)  → image            (stores a media URL string)
 *   richText (Lexical) → textarea      (markdown) for flat fields,
 *                     → richText block (markdown) inside `blocks`
 *   blocks          → blocks
 *
 * The data half (Payload documents, Lexical → markdown) is generated into
 * ./seed-data.ts by scripts/migrate-from-payload.mjs.
 */
import { defineCms } from '@tanstack/cms-core'
import type { BlockType, Collection } from '@tanstack/cms-core'
import { seedDocuments } from './seed-data'

// Payload `pages.layout` blocks → the core block palette. Field mapping per
// block: Payload `upload` image → core `image`; the richText block's Lexical
// `content` → a markdown `textarea`.
const blockTypes: Array<BlockType> = [
  {
    type: 'hero',
    label: 'Hero',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'subheading', label: 'Subheading', type: 'text' },
      { name: 'image', label: 'Background image', type: 'image' },
    ],
  },
  {
    type: 'richText',
    label: 'Rich text',
    fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'textarea' }],
  },
  {
    type: 'image',
    label: 'Image',
    fields: [
      { name: 'image', label: 'Image', type: 'image' },
      { name: 'caption', label: 'Caption', type: 'text' },
    ],
  },
  {
    type: 'cta',
    label: 'Call to action',
    fields: [
      { name: 'heading', label: 'Heading', type: 'text' },
      { name: 'label', label: 'Button label', type: 'text' },
      { name: 'href', label: 'Button link', type: 'text' },
    ],
  },
]

const collections: Record<string, Collection> = {
  // from payload-before/src/collections/Pages.ts
  page: {
    name: 'page',
    label: 'Pages',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'slug', label: 'Slug', type: 'text' },
      { name: 'hero', label: 'Featured image', type: 'image' },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  },
  // from payload-before/src/collections/Posts.ts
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

export const cms = defineCms({
  collections,
  blockTypes,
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
