import {
  defineCmsDefinition,
  defineCollection,
  seoField,
} from '@tanstack/cms-core/definition'

export const definition = defineCmsDefinition({
  collections: [
    defineCollection({
      name: 'page',
      label: 'Brochure Pages',
      titleField: 'title',
      path: (doc, id) => (id === 'home' ? '/' : `/${String(doc.slug ?? id)}`),
      fields: [
        { name: 'title', label: 'Page Title', type: 'text', required: true },
        { name: 'slug', label: 'Slug', type: 'slug', from: 'title' },
        { name: 'blocks', label: 'Page Blocks', type: 'blocks' },
        seoField(),
      ],
    }),
    defineCollection({
      name: 'service',
      label: 'Services',
      titleField: 'title',
      summaryField: 'summary',
      path: (_doc, id) => `/services/${id}`,
      fields: [
        {
          name: 'title',
          label: 'Service Name',
          type: 'text',
          required: true,
        },
        { name: 'summary', label: 'Summary', type: 'textarea' },
        { name: 'priceRange', label: 'Typical Price Range', type: 'text' },
      ],
    }),
    defineCollection({
      name: 'contactInquiry',
      label: 'Contact Inquiries',
      titleField: 'name',
      fields: [
        { name: 'name', label: 'Sender Name', type: 'text', required: true },
        {
          name: 'email',
          label: 'Sender Email',
          type: 'email',
          required: true,
        },
        {
          name: 'message',
          label: 'Message',
          type: 'textarea',
          required: true,
        },
      ],
    }),
    defineCollection({
      name: 'redirect',
      label: 'SEO Redirects',
      titleField: 'from',
      fields: [
        { name: 'from', label: 'From Path', type: 'text', required: true },
        { name: 'to', label: 'To Path', type: 'text', required: true },
        {
          name: 'permanent',
          label: 'Permanent (301)',
          type: 'boolean',
          defaultValue: true,
        },
      ],
    }),
  ],
})
