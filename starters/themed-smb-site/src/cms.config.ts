import { defineBlock, defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import type { CmsConfig } from '@tanstack/cms-core'
import { definition } from './cms.definition'

export function registerThemedSmbCms(options: { dataDir?: string } = {}) {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      const role = request.headers.get('x-cms-role') ?? 'admin'
      if (role === 'anonymous') return null
      return { id: `staff-${role}`, name: role, role }
    },
  }

  return defineCms(definition, {
    storage: createPgliteStorage,
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    seo: {
      siteUrl: 'https://oakridge-plumbing.example.com',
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
