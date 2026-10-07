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
 *   sidebar.label    → sidebarLabel  (text — preserved, not used for nav)
 *   sidebar.order    → sidebarOrder  (number — same)
 *   draft: true      → published:false
 *   body (Markdown)  → blocks: [{ _type:'richText', markdown }]
 *
 * The data half (every docs file, frontmatter + body, MDX flattened) is
 * generated into ./seed-data.ts by scripts/migrate-starlight.mjs.
 */
import { defineCms } from '@tanstack/cms-core'
import type { BlockType, Collection } from '@tanstack/cms-core'
import { seedDocuments } from './seed-data'

// A docs body is Markdown, so the palette needs only the `richText` block (the
// core renderer already handles it). Add more block types (+ a renderer case)
// only if you decompose bodies into something richer than one Markdown blob.
const blockTypes: Array<BlockType> = [
  {
    type: 'richText',
    label: 'Rich text',
    fields: [{ name: 'markdown', label: 'Text (markdown)', type: 'textarea' }],
  },
]

const collections: Record<string, Collection> = {
  // from astro-starlight-before: the `docs` content collection
  page: {
    name: 'page',
    label: 'Docs',
    titleField: 'title',
    fields: [
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'description', label: 'Description', type: 'textarea' },
      { name: 'slug', label: 'Slug', type: 'text' },
      { name: 'sidebarLabel', label: 'Sidebar label', type: 'text' },
      { name: 'sidebarOrder', label: 'Sidebar order', type: 'number' },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  },
}

export const cms = defineCms({
  collections,
  blockTypes,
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
