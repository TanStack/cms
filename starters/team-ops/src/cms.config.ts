import { defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import type { CmsConfig } from '@tanstack/cms-core'
import type { CreateRoutesSpec } from '@tanstack/cms-ui-react/virtual-routes'
import { definition } from './cms.definition'

/**
 * Class #11 Starter: Team Ops (`team-ops`).
 *
 * Staff-only inventory + job-tracking + approvals app with zero public surface:
 * - Zero public routes (`public: false` in `createRoutes(definition, …)`).
 * - Field-level RBAC (Seam S4): `technician` can read/write job status and
 *   notes, but cannot read or write `unitCostCents` or `managerSignOff`.
 *   Only `ops-manager` (`admin` role) can read/write cost and sign-off fields
 *   and approve staged changes in `/review` (Seam S3).
 */
/** The `createRoutes(definition, …)` spec: the content list, editor, and review queue, plus the API. */
export const TEAM_OPS_ROUTES_CONFIG = {
  public: false,
  admin: ['content', 'edit', 'review'],
} as const satisfies CreateRoutesSpec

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

  return defineCms(definition, {
    storage: createPgliteStorage,
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    blockTypes: [],
    auth,
  })
}
