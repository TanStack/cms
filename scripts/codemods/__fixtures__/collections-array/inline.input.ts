import { defineCms, defineCollection } from '@tanstack/cms-core'

const video = { name: 'clip', label: 'Videos', fields: [] } as const

export const cms = defineCms({
  collections: {
    // Marketing pages.
    page: defineCollection({
      name: 'page',
      label: 'Pages',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    }),
    post: {
      label: 'Posts',
      fields: [],
    },
    author: defineCollection({ label: 'Authors', fields: [] }),
    tag: defineCollection({
      name: 'category',
      label: 'Tags',
      fields: [],
    }),
    video,
    media: video,
  },
  blockTypes: [],
})
