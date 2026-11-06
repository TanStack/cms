import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

const collections = [
  defineCollection({
    name: 'product',
    label: 'Products',
    titleField: 'name',
    fields: [
      { name: 'name', label: 'Name', type: 'text' },
      { name: 'price', label: 'Price (USD)', type: 'number' },
      { name: 'stock', label: 'Stock', type: 'number' },
      { name: 'published', label: 'Published', type: 'boolean' },
    ],
  }),
]

export const definition = defineCmsDefinition({
  collections,
})
