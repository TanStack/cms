/**
 * The migrated content model — the schema half of the Astro Starlight →
 * TanStack CMS port. The single Starlight `docs` content collection maps to one
 * core `page` collection (named `page` so the docs layout and on-page agent,
 * both wired to the page-with-blocks convention, work unchanged), served at
 * `/docs/<slug>` by the catch-all `createRoutes` mounts for its `publicPrefix`.
 * See MIGRATION.md for the full conversion map.
 *
 * Starlight frontmatter → core field:
 *   title            → title         (text)
 *   description      → description   (textarea)
 *   (file path)      → slug          (nested slug, e.g. /start/installation)
 *   sidebar.label    → sidebarLabel  (text — the docs sidebar label)
 *   sidebar.order    → sidebarOrder  (number — the docs sidebar order)
 *   draft: true      → published:false
 *   body (Markdown)  → blocks: [{ _type:'richText', markdown }]
 *   (old URL)        → redirect doc  (/start/installation/ → /docs/start/installation)
 *
 * The `docs` theme variant builds the sidebar from slug groups +
 * `sidebarOrder`/`sidebarLabel`, so the Starlight nav survives the move.
 *
 * The data half (every docs file, frontmatter + body, MDX flattened) is
 * generated into ./seed-data.ts by scripts/migrate-starlight.mjs.
 */
import {
  defineCmsDefinition,
  defineCollection,
  redirectsCollection,
} from '@tanstack/cms-core/definition'

const collections = [
  // from astro-starlight-before: the `docs` content collection
  defineCollection({
    name: 'page',
    label: 'Docs',
    titleField: 'title',
    summaryField: 'description',
    publicPrefix: '/docs',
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
        type: 'slug',
        nested: true,
        required: true,
        description:
          'Docs path, e.g. /start/installation ("/" is the docs home)',
      },
      { name: 'sidebarLabel', label: 'Sidebar label', type: 'text' },
      { name: 'sidebarOrder', label: 'Sidebar order', type: 'number' },
      { name: 'blocks', label: 'Content', type: 'blocks' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  }),
  // Starlight URLs (/start/installation/) → /docs/start/installation, so existing links,
  // bookmarks, and the cross-page links inside the Markdown keep working.
  redirectsCollection(),
]

export const definition = defineCmsDefinition({
  collections,
})
