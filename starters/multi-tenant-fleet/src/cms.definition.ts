import {
  defineCmsDefinition,
  defineCollection,
} from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'tenantSite',
      label: 'Tenant Sites',
      titleField: 'domain',
      fields: [
        {
          name: 'tenantId',
          label: 'Tenant ID',
          type: 'text',
          required: true,
        },
        { name: 'domain', label: 'Domain', type: 'text', required: true },
        { name: 'theme', label: 'Theme', type: 'text', required: true },
      ],
    }),
    defineCollection({
      name: 'tenantPage',
      label: 'Tenant Pages',
      titleField: 'title',
      bodyField: 'body',
      fields: [
        {
          name: 'tenantId',
          label: 'Tenant ID',
          type: 'text',
          required: true,
        },
        { name: 'title', label: 'Page Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'text', required: true },
        { name: 'body', label: 'Body', type: 'richtext' },
      ],
    }),
    defineCollection({
      name: 'tenantAsset',
      label: 'Tenant Media Assets',
      titleField: 'filename',
      fields: [
        {
          name: 'tenantId',
          label: 'Tenant ID',
          type: 'text',
          required: true,
        },
        { name: 'filename', label: 'Filename', type: 'text', required: true },
        { name: 'url', label: 'Asset URL', type: 'url', required: true },
      ],
    }),
  ],
})
