import { defineCms } from '@tanstack/cms-core'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
import type { CmsConfig } from '@tanstack/cms-core'
import type { CreateRoutesSpec } from '@tanstack/cms-ui-react/virtual-routes'
import { definition } from './cms.definition'

/**
 * Mode #2 Starter: Admin-only CMS (`admin-only`).
 *
 * Mounts only the canned admin (`/content`, `/review`, `/agent`, `/settings`)
 * and the API with `createRoutes(definition, { public: false })` over a
 * representative relational schema.
 */
export const ADMIN_ONLY_ROUTES_CONFIG = {
  public: false,
} as const satisfies CreateRoutesSpec

export function registerAdminOnlyCms(options: { dataDir?: string } = {}) {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: () => ({ id: 'ops-1', name: 'Ops Editor', role: 'admin' }),
  }

  return defineCms(definition, {
    storage: createPgliteStorage,
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    blockTypes: [],
    auth,
  })
}
