import { defineCms, defineCollection } from '@tanstack/cms-core'
import type { CmsConfig } from '@tanstack/cms-core'

/**
 * Class #11 Starter: Team Ops (`team-ops`).
 *
 * Staff-only inventory + job-tracking + approvals app with zero public surface:
 * - Zero public routes (`public: false`).
 * - Field-level RBAC (Seam S4): `technician` can read/write job status and
 *   notes, but cannot read or write `unitCostCents` or `managerSignOff`.
 *   Only `ops-manager` (`admin` role) can read/write cost and sign-off fields
 *   and approve staged changes in `/review` (Seam S3).
 */
export const TEAM_OPS_ROUTES_CONFIG = {
  include: {
    public: false,
    content: true,
    review: true,
    agent: false,
    settings: false,
  },
} as const

export function registerTeamOpsCms(options: { dataDir?: string } = {}) {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      const role = request.headers.get('x-team-role')
      if (!role || role === 'anonymous') return null
      if (role === 'technician') {
        return { id: 'tech-1', name: 'Field Technician', role: 'author' }
      }
      if (role === 'ops-manager') {
        return { id: 'mgr-1', name: 'Ops Manager', role: 'admin' }
      }
      return null
    },
  }

  return defineCms({
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    collections: {
      jobOrder: defineCollection({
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
    },
    blockTypes: [],
    auth,
  })
}
