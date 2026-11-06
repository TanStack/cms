import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'jobOrder',
      label: 'Job Orders',
      titleField: 'jobCode',
      fields: [
        { name: 'jobCode', label: 'Job Code', type: 'text', required: true },
        {
          name: 'status',
          label: 'Job Status',
          type: 'select',
          options: ['queued', 'in-progress', 'completed'],
          defaultValue: 'queued',
        },
        {
          name: 'technicianNotes',
          label: 'Technician Notes',
          type: 'textarea',
        },
        {
          name: 'unitCostCents',
          label: 'Internal Unit Cost (cents)',
          type: 'number',
          access: {
            read: ['admin'],
            write: ['admin'],
          },
        },
        {
          name: 'managerSignOff',
          label: 'Manager Sign-Off',
          type: 'boolean',
          defaultValue: false,
          access: {
            read: ['admin'],
            write: ['admin'],
          },
        },
      ],
    }),
  ],
})
