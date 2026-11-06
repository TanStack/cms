import { defineCms } from '@tanstack/cms-core'
import type { CmsConfig } from '@tanstack/cms-core'
import { definition } from './cms.definition'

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

  return defineCms(definition, {
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    blockTypes: [],
    auth,
  })
}
