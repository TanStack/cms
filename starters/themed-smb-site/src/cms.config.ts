import {
  defineBlock,
  defineCms,
  defineCollection,
  seoField,
} from '@tanstack/cms-core'
import type { CmsConfig } from '@tanstack/cms-core'

export function registerThemedSmbCms(options: { dataDir?: string } = {}) {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      const role = request.headers.get('x-cms-role') ?? 'admin'
      if (role === 'anonymous') return null
      return { id: `staff-${role}`, name: role, role }
    },
  }

  return defineCms({
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    seo: {
      siteUrl: 'https://oakridge-plumbing.example.com',
    },
    collections: {
      page: defineCollection({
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
      service: defineCollection({
        name: 'service',
        label: 'Services',
        titleField: 'title',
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
      contactInquiry: defineCollection({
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
      redirect: defineCollection({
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
    },
    blockTypes: [
      defineBlock({
        type: 'hero',
        label: 'Hero Banner',
        fields: [
          { name: 'heading', label: 'Heading', type: 'text', required: true },
          { name: 'subheading', label: 'Subheading', type: 'textarea' },
          { name: 'ctaLabel', label: 'CTA Label', type: 'text' },
        ],
      }),
      defineBlock({
        type: 'serviceCallout',
        label: 'Service Callout',
        fields: [
          { name: 'headline', label: 'Headline', type: 'text', required: true },
          { name: 'phone', label: 'Phone Number', type: 'text' },
        ],
      }),
    ],
    auth,
  })
}
