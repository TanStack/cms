import { defineCms } from '@tanstack/cms-core'
import type { CmsConfig } from '@tanstack/cms-core'
import { definition } from './cms.definition'

export function registerStarterCms(options: { dataDir?: string } = {}) {
  const auth: NonNullable<CmsConfig['auth']> = {
    getUser: () => null,
  }

  return defineCms(definition, {
    ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    blockTypes: [],
    auth,
  })
}
