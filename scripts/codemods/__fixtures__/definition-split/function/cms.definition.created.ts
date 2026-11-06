import { defineCmsDefinition, defineCollection } from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'item',
      label: 'Items',
      titleField: 'title',
      fields: [{ name: 'title', label: 'Title', type: 'text' }],
    }),
  ],
})
