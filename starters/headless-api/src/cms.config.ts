import { defineCms } from '@tanstack/cms-core'
import { aiRuntime } from '@tanstack/cms-core/ai'
import { createPgliteStorage } from '@tanstack/cms-store-postgres/pglite'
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
    storage: createPgliteStorage,
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    blockTypes: [],
    auth,
    // The MCP server exposes CMS ops as agent tools, which need the AI runtime.
    ai: { runtime: aiRuntime() },
  })
}
