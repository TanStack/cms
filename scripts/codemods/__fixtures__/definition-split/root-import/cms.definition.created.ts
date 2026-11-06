import { defineCmsDefinition, defineCollection } from '@tanstack/cms-core/definition'
import { slugify } from '@tanstack/cms-core'

export const definition = defineCmsDefinition({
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
})
