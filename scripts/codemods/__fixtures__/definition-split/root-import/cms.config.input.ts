import { defineCms, defineCollection, slugify } from '@tanstack/cms-core'

export const cms = defineCms({
  collections: [
    defineCollection({
      name: 'post',
      label: 'Posts',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
      hooks: {
        preValidate: ({ doc }) => ({ ...doc, slug: slugify(doc.title) }),
      },
    }),
  ],
  blockTypes: [],
})
