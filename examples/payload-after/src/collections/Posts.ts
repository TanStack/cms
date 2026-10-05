import type { CollectionConfig } from 'payload'

// A flat (non-block) collection → maps directly onto the TanStack CMS `post`
// collection. `body` is Lexical rich text; the migration converts it to the
// markdown string the core's textarea field stores.
export const Posts: CollectionConfig = {
  slug: 'posts',
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', 'author', 'published', 'updatedAt'],
  },
  access: {
    read: () => true,
  },
  fields: [
    { name: 'title', type: 'text', required: true },
    { name: 'author', type: 'text' },
    { name: 'excerpt', type: 'textarea' },
    { name: 'body', type: 'richText' },
    { name: 'published', type: 'checkbox', defaultValue: false },
  ],
}
