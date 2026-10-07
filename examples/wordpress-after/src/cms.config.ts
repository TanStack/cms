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
 *
 * The data half (WXR entries, Gutenberg/HTML → markdown) is generated into
 * ./seed-data.ts by scripts/migrate-wordpress.mjs.
 */
import { defineCms } from '@tanstack/cms-core'
import type { BlockType, Collection } from '@tanstack/cms-core'
import { seedDocuments } from './seed-data'

// WordPress bodies become Markdown, so the page palette needs only the
// `richText` block (the core renderer already handles it).
const blockTypes: Array<BlockType> = [
  {
    type: 'richText',
    label: 'Rich text',
    fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'textarea' }],
  },
]

const collections: Record<string, Collection> = {
  // from wordpress-before: `page` post type (Gutenberg → blocks)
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
  // from wordpress-before: `post` post type (Gutenberg/classic HTML → markdown)
  post: {
    name: 'post',
    label: 'Blog posts',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'slug', label: 'Slug', type: 'text' },
      { name: 'hero', label: 'Featured image', type: 'image' },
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
