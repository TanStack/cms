import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'listing',
      label: 'Directory Listings',
      titleField: 'businessName',
      summaryField: 'description',
      fields: [
        {
          name: 'businessName',
          label: 'Business Name',
          type: 'text',
          required: true,
        },
        {
          name: 'category',
          label: 'Category Facet',
          type: 'select',
          options: ['bakery', 'plumber', 'clinic', 'roaster'],
          defaultValue: 'roaster',
        },
        {
          name: 'city',
          label: 'City / Location',
          type: 'text',
          required: true,
        },
        {
          name: 'claimedByEmail',
          label: 'Claimed By Email',
          type: 'email',
        },
        { name: 'description', label: 'Description', type: 'textarea' },
      ],
    }),
  ],
})
