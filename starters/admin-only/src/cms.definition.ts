import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'vendor',
      label: 'Vendors',
      titleField: 'name',
      fields: [
        { name: 'name', label: 'Vendor Name', type: 'text', required: true },
        {
          name: 'tier',
          label: 'Vendor Tier',
          type: 'select',
          options: ['preferred', 'standard'],
          defaultValue: 'standard',
        },
      ],
    }),
    defineCollection({
      name: 'assetRecord',
      label: 'Equipment Records',
      titleField: 'serialNumber',
      fields: [
        {
          name: 'serialNumber',
          label: 'Serial Number',
          type: 'text',
          required: true,
        },
        {
          name: 'vendor',
          label: 'Vendor',
          type: 'relation',
          collection: 'vendor',
        },
        {
          name: 'active',
          label: 'Active',
          type: 'boolean',
          defaultValue: true,
        },
      ],
    }),
  ],
})
