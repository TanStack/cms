import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

const collections = [
  defineCollection({
    name: 'productCopy',
    label: 'Product copy',
    titleField: 'title',
    summaryField: 'description',
    fields: [
      { name: 'productId', label: 'Product ID', type: 'text' },
      {
        name: 'locale',
        label: 'Locale',
        type: 'select',
        options: ['en', 'fr', 'de'],
      },
      { name: 'title', label: 'Title', type: 'text' },
      { name: 'description', label: 'Description', type: 'textarea' },
    ],
  }),
]

export const definition = defineCmsDefinition({
  collections,
})
