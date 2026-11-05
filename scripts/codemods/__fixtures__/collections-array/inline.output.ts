import { defineCms, defineCollection } from '@tanstack/cms-core'

const video = { name: 'clip', label: 'Videos', fields: [] } as const

export const cms = defineCms({
  collections: [
    // Marketing pages.
    defineCollection({
      name: 'page',
      label: 'Pages',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    }),
    {
      name: 'post',
      label: 'Posts',
      fields: [],
    },
    defineCollection({ name: 'author', label: 'Authors', fields: [] }),
    defineCollection({
      name: 'category',
      label: 'Tags',
      fields: [],
    }),
    video,
    video,
  ],
  blockTypes: [],
})
