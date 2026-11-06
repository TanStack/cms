import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'person',
      label: 'People',
      titleField: 'name',
      fields: [
        { name: 'name', label: 'Full Name', type: 'text', required: true },
        {
          name: 'whatTheyDo',
          label: 'What They Do',
          type: 'text',
          required: true,
        },
        {
          name: 'specialty',
          label: 'Specialty Facet',
          type: 'select',
          options: ['compilers', 'systems', 'design', 'product'],
          defaultValue: 'systems',
        },
        { name: 'organization', label: 'Organization', type: 'text' },
      ],
    }),
    defineCollection({
      name: 'relationship',
      label: 'Relationships & Interactions',
      titleField: 'summary',
      summaryField: 'summary',
      fields: [
        { name: 'summary', label: 'Summary', type: 'text', required: true },
        {
          name: 'person',
          label: 'Person',
          type: 'relation',
          collection: 'person',
        },
        {
          name: 'occurredAt',
          label: 'Occurred At',
          type: 'date',
        },
      ],
    }),
  ],
})
