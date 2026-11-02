import { defineCms, defineCollection } from '@tanstack/cms-core'
import type { CmsConfig } from '@tanstack/cms-core'

/**
 * Mode #2 Starter: Admin-only CMS (`admin-only`).
 *
 * Mounts only the canned admin (`/content`, `/review`, `/agent`, `/settings`)
 * with `include: { public: false }` over a representative relational schema.
 */
export const ADMIN_ONLY_ROUTES_CONFIG = {
  include: {
    public: false,
    content: true,
    review: true,
    agent: true,
    settings: true,
  },
} as const

export function registerAdminOnlyCms(options: { dataDir?: string } = {}) {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: () => ({ id: 'ops-1', name: 'Ops Editor', role: 'admin' }),
  }

  return defineCms({
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    collections: {
      vendor: defineCollection({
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
      assetRecord: defineCollection({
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
    },
    blockTypes: [],
    auth,
  })
}
