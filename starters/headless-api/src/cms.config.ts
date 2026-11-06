import { defineCms } from '@tanstack/cms-core'
import type { CmsConfig } from '@tanstack/cms-core'
import { definition } from './cms.definition'

export function registerHeadlessCms(options: { dataDir?: string } = {}) {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: ({ request }) => {
      const role = request.headers.get('x-cms-role')
      if (role) {
        return { id: `actor-${role}`, name: role, role }
      }
      return null
    },
  }

  return defineCms(definition, {
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    blockTypes: [],
    auth,
  })
}
